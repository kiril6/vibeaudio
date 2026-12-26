"use strict";
const assert = require("assert");
const { EventEmitter } = require("events");
const { PassThrough } = require("stream");
const { mapEvent, flashFor, Light } = require("../src/controller");
const { watch } = require("../src/watch");
const shortcuts = require("../src/drivers/shortcuts");
const matter = require("../src/drivers/matter");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 2000) => {
  for (const end = Date.now() + ms; !f(); await sleep(5)) assert.ok(Date.now() < end, "timed out: " + f);
};
// A driver whose changes take `ms` each, recording every state it was asked for.
const slowDriver = (ms) => {
  const d = { calls: [], setState: async (s) => { d.calls.push(s); await sleep(ms); }, close: async () => {} };
  return d;
};

(async () => {
  // The site's "Release notes" shows npm's version and links to the changelog, so every version needs its entry.
  const changelog = require("fs").readFileSync(require("path").join(__dirname, "../CHANGELOG.md"), "utf8");
  assert.ok(changelog.includes(`\n## ${require("../package.json").version} (`), "CHANGELOG.md has no entry for this version");

  // mapEvent
  assert.strictEqual(mapEvent({ event: "state", status: "waiting" }), "waiting");
  assert.strictEqual(mapEvent({ event: "announced", status: "idle" }), null);
  assert.strictEqual(mapEvent({ event: "finished", status: "idle", outcome: "success" }), "done");
  assert.strictEqual(mapEvent({ event: "finished", status: "idle", outcome: "failure" }), "failed");
  assert.strictEqual(mapEvent({ event: "finished", status: "working", outcome: "success" }), "working", "another session still works");
  assert.strictEqual(mapEvent({ event: "started", status: "bogus" }), null);

  // latest wins: states superseded during a slow change are dropped, not replayed
  {
    const d = slowDriver(40);
    const l = new Light(d);
    for (const s of ["working", "waiting", "working", "stuck", "waiting"]) l.event(s);
    await until(() => l.shown === "waiting");
    assert.deepStrictEqual(d.calls, ["working", "waiting"], "first in flight, then only the latest");
  }

  // done is held against idle, a new turn replaces it, and the hold ends in idle
  {
    const d = slowDriver(1);
    const l = new Light(d, { holdMs: 80 });
    l.event("working"); l.event("done");
    await until(() => l.shown === "done");
    l.event("idle"); l.check("idle");
    await sleep(20);
    assert.strictEqual(l.shown, "done", "idle must not clear done early");
    await until(() => l.shown === "idle");
    l.event("done");
    await until(() => l.shown === "done");
    l.event("working");
    await until(() => l.shown === "working");
  }

  // the --state check clears a crashed agent's working, nothing else
  {
    const l = new Light(slowDriver(1));
    l.event("waiting");
    await until(() => l.shown === "waiting");
    l.check("working");
    assert.strictEqual(l.want, "waiting", "a non-idle poll changes nothing");
    l.check("idle");
    await until(() => l.shown === "idle");
  }

  // an unreachable bulb is retried, and a later state still lands
  {
    let fail = true;
    const d = { setState: async () => { if (fail) throw new Error("no bulb"); }, close: async () => {} };
    const logs = [];
    const l = new Light(d, { retryMs: 20, log: (m) => logs.push(m) });
    l.event("working");
    await sleep(60);
    assert.ok(logs.length >= 1 && l.shown === null);
    fail = false;
    await until(() => l.shown === "working");
  }

  // close settles on idle
  {
    const d = slowDriver(1);
    const l = new Light(d);
    l.event("working");
    await until(() => l.shown === "working");
    await l.close();
    assert.strictEqual(d.calls[d.calls.length - 1], "idle");
  }

  // flashFor: what gets a short flash on a fast bulb
  assert.strictEqual(flashFor({ event: "finished", status: "working", outcome: "success" }), "done", "one of several finished");
  assert.strictEqual(flashFor({ event: "finished", status: "working", outcome: "failure" }), "failed");
  assert.strictEqual(flashFor({ event: "finished", status: "idle", outcome: "success" }), null, "the last one is held, not flashed");
  assert.strictEqual(flashFor({ event: "finished", status: "waiting", outcome: "success" }), null, "a wait keeps its colour");
  assert.deepStrictEqual(["success", "failure", "attention"].map((outcome) => flashFor({ event: "announced", outcome, status: "idle" })), ["done", "failed", "waiting"]);
  assert.strictEqual(flashFor({ event: "announced", outcome: "constructor" }), null);
  assert.strictEqual(flashFor(null), null);

  // A fast bulb, recording [state, level] of every change.
  const fastDriver = (ms = 1) => {
    const d = { fast: true, calls: [], fail: false, close: async () => {} };
    d.setState = async (s, level) => { d.calls.push([s, level]); await sleep(ms); if (d.fail) throw new Error("no reply"); };
    return d;
  };
  const last = (d) => d.calls[d.calls.length - 1];

  // levels: working and done are half of the set brightness, the urgent ones all of it; a change applies at once
  {
    const d = fastDriver();
    const l = new Light(d, { brightness: 60 });
    for (const [state, level] of [["working", 30], ["waiting", 60], ["stuck", 60], ["done", 30], ["failed", 60]]) {
      l.event(state);
      await until(() => l.shown === state);
      assert.deepStrictEqual(last(d), [state, level]);
    }
    l.configure({ brightness: 1 });
    await until(() => last(d)[1] === 1);
    l.event("working");
    await until(() => l.shown === "working");
    assert.deepStrictEqual(last(d), ["working", 1], "never 0: that is off");
    const n = d.calls.length;
    l.configure({ brightness: 1, on: true });
    await sleep(20);
    assert.strictEqual(d.calls.length, n, "an unchanged setting sends nothing");
    await l.close();
  }

  // a flash comes back to what was showing; anything new cuts it short; a slow bulb never flashes
  {
    const d = fastDriver();
    const l = new Light(d, { brightness: 100, flashMs: 60 });
    l.event("working");
    await until(() => l.shown === "working");
    l.event("working", "done");
    await until(() => l.shown === "done");
    assert.deepStrictEqual(last(d), ["done", 100], "a flash is full brightness");
    await until(() => l.shown === "working");
    l.event(null, "failed");
    await until(() => l.shown === "failed");
    l.event("waiting");
    await until(() => l.shown === "waiting", 40);
    l.event(null, "done"); // vibe --announce while waiting: flash, then red again
    await until(() => l.shown === "done");
    await until(() => l.shown === "waiting");
    l.event(null, "waiting"); // the same colour: nothing to send, and it must still end
    await until(() => l.flash === null);
    await l.close();

    const s = slowDriver(1);
    const slow = new Light(s, { flashMs: 10 });
    slow.event("working", "done");
    await sleep(30);
    assert.deepStrictEqual(s.calls, ["working"]);
    await slow.close();
  }

  // waiting pulses after a while, and stops when the wait ends
  {
    const d = fastDriver();
    const l = new Light(d, { brightness: 80, pulseAfterMs: 40, pulseMs: 15 });
    l.event("waiting");
    await until(() => l.shown === "waiting");
    assert.strictEqual(d.calls.length, 1);
    await until(() => d.calls.length >= 4);
    assert.deepStrictEqual(d.calls.slice(0, 4), [["waiting", 80], ["waiting", 20], ["waiting", 80], ["waiting", 20]]);
    l.event("working");
    await until(() => l.shown === "working");
    const n = d.calls.length;
    await sleep(60);
    assert.strictEqual(d.calls.length, n, "no pulse after the wait");
    l.event("waiting");
    await until(() => l.shown === "waiting");
    assert.deepStrictEqual(last(d), ["waiting", 80], "a new wait starts bright");
    await l.close();

    // while the bulb does not answer the pulse must not hammer it
    const b = fastDriver();
    b.fail = true;
    const down = new Light(b, { pulseAfterMs: 5, pulseMs: 5, retryMs: 1000 });
    down.event("waiting");
    await sleep(60);
    assert.strictEqual(b.calls.length, 1);
    await down.close();
  }

  // off stays dark through events and flashes; on shows what is going on now
  {
    const d = fastDriver();
    const l = new Light(d);
    l.event("working");
    await until(() => l.shown === "working");
    l.configure({ on: false });
    await until(() => l.shown === "idle");
    const n = d.calls.length;
    l.event("waiting");
    l.event(null, "done");
    await sleep(30);
    assert.strictEqual(d.calls.length, n);
    l.configure({ on: true });
    assert.strictEqual(l.shown, null, "not idle while the bulb is being reached");
    await until(() => l.shown === "waiting");
    assert.ok(!d.calls.some(([s]) => s === "done"), "a flash missed while off is not replayed");
    l.event(null, "failed");
    l.configure({ on: false });
    assert.strictEqual(l.flash, null, "nor one that switching off cut short");
    await l.close();
  }

  // the demo shows every colour, even when off, then returns
  {
    const d = fastDriver();
    const l = new Light(d, { demoMs: 5 });
    l.event("working");
    l.configure({ on: false });
    await until(() => l.shown === "idle");
    d.calls.length = 0;
    await l.demo();
    await until(() => l.shown === "idle");
    assert.deepStrictEqual(d.calls.map(([s]) => s), ["working", "waiting", "stuck", "done", "failed", "idle"]);
    d.fail = true;
    d.calls.length = 0;
    await l.demo();
    assert.strictEqual(d.calls.length, 2, "gives up at the first failure (the second call is the way back)");
    d.fail = false;
    await l.close();
  }

  // a change that failed may still have landed: the next state is always sent again
  {
    const d = fastDriver();
    const l = new Light(d, { brightness: 100, retryMs: 20 });
    l.event("working");
    await until(() => l.shown === "working");
    d.fail = true;
    l.event(null, "done");
    await until(() => l.shown === null);
    d.fail = false;
    await until(() => l.shown === "working");
    assert.deepStrictEqual(last(d), ["working", 50]);
    assert.strictEqual(l.flash, null, "an old flash is not replayed after an outage");
    await l.close();
  }

  // closing while a change is on its way still ends dark
  {
    const d = fastDriver(30);
    const l = new Light(d);
    l.event("idle");
    await until(() => l.shown === "idle");
    l.event("working");
    await l.close();
    assert.strictEqual(last(d)[0], "idle");
  }

  // watch: lines drive the light, a dead child is restarted, a torn line is skipped
  {
    const d = slowDriver(1);
    const l = new Light(d);
    const kids = [];
    const spawnFn = () => {
      const k = new EventEmitter();
      k.stdout = new PassThrough();
      k.kill = () => k.emit("close");
      kids.push(k);
      return k;
    };
    const stop = watch(l, { spawnFn, stateFn: async () => ({ status: "idle" }), restartMs: 10, checkMs: 30 });
    kids[0].stdout.write('{"event":"started","status":"working"}\nnot json\n');
    await until(() => l.shown === "working");
    await until(() => l.shown === "idle"); // the poll: the agent crashed
    kids[0].emit("close");
    await until(() => kids.length === 2);
    kids[1].stdout.write('{"event":"finished","status":"idle","outcome":"success"}\n');
    await until(() => l.shown === "done");
    stop();
  }

  // shortcuts driver: runs one named shortcut, lists the missing ones
  {
    const seen = [];
    const d = shortcuts.create({ exec: async (a) => (seen.push(a), a[0] === "list" ? "vibe-idle\nvibe-done\nother\n" : "") });
    await d.setState("waiting");
    assert.deepStrictEqual(seen[0], ["run", "vibe-waiting"]);
    assert.deepStrictEqual(await d.missing(), ["vibe-working", "vibe-waiting", "vibe-stuck", "vibe-failed"]);
  }

  // blue is busy, orange is your turn, red is trouble, green is done, violet is failed
  {
    const { COLORS, hs } = require("../src/colors");
    assert.deepStrictEqual(["working", "waiting", "stuck", "done", "failed"].map((s) => Math.round(hs(COLORS[s]).h)), [205, 29, 0, 138, 271]);
  }

  // matter: colours, commands, the wire protocol, init
  {
    assert.deepStrictEqual(matter.hueSat("#00C83C"), { hue: 97, saturation: 254 }, "green: 138 degrees of 360");
    assert.deepStrictEqual(matter.hueSat("#DC2626").hue, 0, "red");
    assert.strictEqual(matter.level(100), 254);
    assert.strictEqual(matter.level(0), 1, "never below 1: level 0 is not a brightness");
    const sent = [];
    const fake = async () => ({ command: async (c, a) => (sent.push([c, a]), c === "commission_with_code" ? 7 : []), close: () => sent.push("closed") });
    const d = matter.create({ node: 7, brightness: 50 }, fake);
    await d.setState("waiting");
    assert.deepStrictEqual(sent.map((x) => [x[1]?.cluster_id, x[1]?.command_name]), [[8, "moveToLevelWithOnOff"], [768, "moveToHueAndSaturation"], [undefined, undefined]]);
    assert.strictEqual(sent[0][1].payload.level, 127);
    assert.strictEqual(sent[0][1].node_id, 7);
    sent.length = 0;
    await d.setState("idle");
    assert.deepStrictEqual([sent[0][1].cluster_id, sent[0][1].command_name, sent[1]], [6, "off", "closed"], "idle is off, and the socket is closed");
    await assert.rejects(matter.create({}, fake).setState("working"), /no Matter node/);
    sent.length = 0;
    assert.deepStrictEqual(await matter.init(["--code", " 1234 "], fake), { url: "ws://127.0.0.1:5580/ws", node: 7, endpoint: 1, brightness: 100 });
    assert.strictEqual(sent[0][1].code, "1234");
    await assert.rejects(matter.init([], async () => ({ command: async () => [{ node_id: 3 }], close() {} })), /--code.*Nodes: 3/);

    // the wire: ready on server_info, replies matched by id, an error reply rejects
    class FakeWS {
      constructor() { setTimeout(() => this.onmessage({ data: JSON.stringify({ fabric_id: 1 }) }), 1); }
      send(m) {
        const { message_id, command } = JSON.parse(m);
        const reply = command === "bad" ? { message_id, error_code: 9, details: "nope" } : { message_id, result: command };
        setTimeout(() => this.onmessage({ data: JSON.stringify(reply) }), 1);
      }
      close() {}
    }
    const c = await matter.connect("ws://x", FakeWS);
    assert.strictEqual(await c.command("get_nodes"), "get_nodes");
    await assert.rejects(c.command("bad"), /nope/);
    c.close();
    await assert.rejects(matter.connect("ws://x", null), /Node 22/);
  }

  // nanoleaf, hue: HTTP bodies, tokens, errors
  {
    const calls = [];
    const fetchFn = (reply = { ok: true, status: 200, json: async () => ({}) }) => async (url, init) => (calls.push([init.method, url, init.body && JSON.parse(init.body)]), reply);
    const nano = require("../src/drivers/nanoleaf");
    await nano.create({ host: "1.2.3.4", token: "T", brightness: 40 }, fetchFn()).setState("stuck");
    assert.deepStrictEqual(calls[0], ["PUT", "http://1.2.3.4:16021/api/v1/T/state", { on: { value: true }, brightness: { value: 40 }, hue: { value: 0 }, sat: { value: 83 } }]);
    await nano.create({ host: "h", token: "T" }, fetchFn()).setState("idle");
    assert.deepStrictEqual(calls[1][2], { on: { value: false } });
    await assert.rejects(nano.create({ host: "h", token: "SECRET" }, fetchFn({ ok: false, status: 401 })).setState("done"), (e) => /401/.test(e.message) && !/SECRET/.test(e.message));
    assert.deepStrictEqual(await nano.init(["--host", "h"], fetchFn({ ok: true, status: 200, json: async () => ({ auth_token: "NEW" }) })), { host: "h", token: "NEW", brightness: 100 });
    await assert.rejects(nano.init(["--host", "h"], fetchFn({ ok: false, status: 403 })), /Hold the power button/);

    calls.length = 0;
    const hue = require("../src/drivers/hue");
    await hue.create({ bridge: "b", user: "U", light: "3" }, fetchFn({ ok: true, json: async () => [{ success: {} }] })).setState("done");
    assert.strictEqual(calls[0][1], "http://b/api/U/lights/3/state");
    assert.deepStrictEqual([calls[0][2].on, calls[0][2].hue, calls[0][2].bri], [true, 25122, 254]);
    await hue.create({ bridge: "b", user: "U" }, fetchFn({ ok: true, json: async () => [{ success: {} }] })).setState("idle");
    assert.strictEqual(calls[1][1], "http://b/api/U/groups/0/action", "no light id = every light");
    await assert.rejects(hue.create({ bridge: "b", user: "U" }, fetchFn({ ok: true, json: async () => [{ error: { description: "unauthorized user" } }] })).setState("done"), /unauthorized/);
    await assert.rejects(hue.init(["--bridge", "b"], fetchFn({ ok: true, json: async () => [{ error: { type: 101 } }] })), /link button/);
    assert.strictEqual((await hue.init(["--bridge", "b"], fetchFn({ ok: true, json: async () => [{ success: { username: "NEWU" } }] }))).user, "NEWU");
  }

  // govee: real UDP to a local socket standing in for the light
  {
    const dgram = require("dgram");
    const govee = require("../src/drivers/govee");
    const sock = dgram.createSocket("udp4");
    const got = [];
    sock.on("message", (m) => got.push(JSON.parse(m).msg));
    await new Promise((r) => sock.bind(0, "127.0.0.1", r));
    const d = govee.create({ ip: "127.0.0.1", port: sock.address().port, brightness: 30 });
    await d.setState("stuck");
    await until(() => got.length === 3);
    assert.deepStrictEqual(got.map((m) => m.cmd), ["turn", "brightness", "colorwc"]);
    assert.deepStrictEqual(got[2].data.color, { r: 220, g: 38, b: 38 });
    assert.strictEqual(got[1].data.value, 30, "its own brightness when none is asked for");
    got.length = 0;
    await d.setState("stuck", 12);
    await until(() => got.length === 3);
    assert.strictEqual(got[1].data.value, 12);
    got.length = 0;
    await d.setState("idle");
    await until(() => got.length === 1);
    assert.deepStrictEqual(got[0], { cmd: "turn", data: { value: 0 } });
    sock.close();
    assert.deepStrictEqual(await govee.init(["--ip", "9.9.9.9"]), { ip: "9.9.9.9", brightness: 100 });
    assert.strictEqual((await govee.init([], async () => [{ ip: "1.1.1.1", sku: "H6001" }])).ip, "1.1.1.1");
    await assert.rejects(govee.init([], async () => [{ ip: "a" }, { ip: "b" }]), /pick one with --ip/);
    await assert.rejects(govee.init([], async () => []), /LAN control/);
  }

  // ble: bytes written through a fake noble
  {
    const ble = require("../src/drivers/ble");
    const writes = [];
    const ch = { uuid: "fff3", writeAsync: async (b) => writes.push([...b]) };
    const p = { id: "abc", connectAsync: async () => {}, disconnectAsync: async () => writes.push("bye"), discoverSomeServicesAndCharacteristicsAsync: async () => ({ characteristics: [ch] }) };
    const noble = new EventEmitter();
    noble.state = "poweredOn";
    noble.startScanningAsync = async () => setTimeout(() => noble.emit("discover", p), 5);
    noble.stopScanningAsync = async () => {};
    const d = ble.create({ kind: "elk", id: "abc", brightness: 50 }, () => noble);
    await d.setState("stuck");
    assert.deepStrictEqual(writes, [[0x7e, 0, 4, 0xf0, 0, 1, 0xff, 0, 0xef], [0x7e, 0, 5, 3, 110, 19, 19, 0, 0xef], "bye"]);
    writes.length = 0;
    await d.setState("idle");
    assert.deepStrictEqual(writes[0], [0x7e, 0, 4, 0, 0, 0, 0xff, 0, 0xef]);
    await assert.rejects(ble.create({ kind: "nope", id: "abc" }, () => noble).setState("done"), /unknown ble kind/);
    assert.deepStrictEqual(await ble.init(["--id", "abc", "--kind", "triones"]), { kind: "triones", id: "abc", brightness: 100 });
    await assert.rejects(ble.create({ id: "abc" }, () => { throw new Error("needs noble"); }).setState("done"), /needs noble/);
  }

  // homekit-switch: one switch per state, exactly one on, unpublished on close
  {
    const hk = require("../src/drivers/homekit-switch");
    const on = {};
    const events = [];
    const hap = {
      HAPStorage: { setCustomStoragePath: (d) => events.push(["storage", d]) },
      uuid: { generate: (x) => x },
      Categories: { SWITCH: 8 },
      Service: { Switch: "Switch" },
      Characteristic: { On: "On" },
      Accessory: class {
        addService(_t, _n, sub) {
          return { getCharacteristic: () => ({ onSet() {} }), updateCharacteristic: (_c, v) => (on[sub] = v) };
        }
        publish(o) { events.push(["publish", o.pincode]); }
        async unpublish() { events.push(["unpublish"]); }
      }
    };
    const d = hk.create({ dir: "/x" }, () => hap);
    await d.setState("waiting");
    await d.setState("done");
    assert.deepStrictEqual(Object.keys(on).filter((k) => on[k]), ["done"]);
    assert.strictEqual(events.filter((e) => e[0] === "publish").length, 1, "published once");
    await d.close();
    assert.strictEqual(events[events.length - 1][0], "unpublish");
  }

  // nanoleaf-ble: vectors from ha-nanoleaf-ble's Python (made-up keys), then whole exchanges with a fake bulb
  {
    const crypto = require("crypto");
    const nb = require("../src/drivers/nanoleaf-ble");
    const hex = (b) => b.toString("hex");
    const shared = Buffer.from([...Array(32).keys()]);
    const token = Buffer.from("a0a1a2a3a4a5a6a7", "hex");
    const id = Buffer.from("12345656", "hex");
    const set = [["lb/0/hu", nb.u16(219)], ["lb/0/sa", nb.u16(100)], ["lb/0/pb", nb.u16(40)], ["lb/0/oo", Buffer.from([1])]];
    for (const [matter, plain, get, login, getEnc] of [
      [false, "420312345656b76e6c6c74706475ff000100076c622f302f68750002000200db000100076c622f302f7361000200020064000100076c622f302f7062000200020028000100076c622f302f6f6f0002000101",
        "420112345656b76e6c6c74706475ff000100026469", "41cffe6d3744c381b2fd", "42d5d708912037e37f15c63f34f0fbeee58b52b590"],
      [true, "000100076c622f302f687500040001010002000200db000100076c622f302f73610004000101000200020064000100076c622f302f70620004000101000200020028000100076c622f302f6f6f00040001010002000101",
        "0001000264690004000100", "33f8c36089f2d2a51119", "e76a534ffa6fa821e05bef"]
    ]) {
      assert.strictEqual(hex(nb.message(true, set, matter, id)), plain);
      assert.strictEqual(hex(nb.message(false, [["di"]], matter, id)), get);
      const xor = nb.keystream(shared, matter);
      assert.strictEqual(hex(xor(Buffer.concat([Buffer.from([2, 8]), token]))), login);
      assert.strictEqual(hex(xor(Buffer.from(get, "hex"))), getEnc, "one keystream, carried on");
    }

    const advert = (model, fw, dev) => Buffer.concat([Buffer.from([0x0b, 0x08]), Buffer.from(model), Buffer.from([...fw, 2, 3, 5, 0]), Buffer.from(dev, "hex")]);
    const DEV = "00000000000000a1";
    assert.deepStrictEqual(nb.parseAdvert(advert("NL45", [3, 0, 2], DEV)), { model: "NL45", firmware: [3, 0, 2], device: DEV });
    assert.strictEqual(nb.parseAdvert(Buffer.from([0x4c, 0, ...Array(30).fill(0)])), null, "another company");
    assert.strictEqual(nb.parseAdvert(undefined), null);

    // The other side of the handshake. `on` is what the lamp shows, `sets` every write it took.
    const fakeBulb = ({ model = "NL45", fw = [3, 0, 2], dev = DEV, code = "12345678", full = false } = {}) => {
      const matter = model !== "NL45";
      const b = { sets: [], tokens: new Set(), connects: 0, on: null, slow: 0, hang: false, status: 0 };
      let xor, out, pub;
      const boom = () => { throw new Error("The connection has timed out unexpectedly."); };
      const link = async () => { if (b.p.state !== "connected") boom(); if (b.hang) await new Promise(() => {}); await sleep(b.slow); };
      const setup = async (data) => {
        if (!xor) {
          const k = crypto.generateKeyPairSync("x25519");
          pub = Buffer.from(k.publicKey.export({ format: "jwk" }).x, "base64url");
          const peer = crypto.createPublicKey({ key: { kty: "OKP", crv: "X25519", x: data.toString("base64url") }, format: "jwk" });
          xor = nb.keystream(crypto.diffieHellman({ privateKey: k.privateKey, publicKey: peer }), matter);
          return pub;
        }
        const m = xor(data);
        const secret = m.subarray(2, 2 + m[1]);
        if (m[0] === 3) {
          if (secret.toString() !== code) throw new Error("Unknown ATT error.");
          if (full) return xor(Buffer.from([0x86]));
          const t = crypto.randomBytes(8);
          b.tokens.add(hex(t));
          return xor(t);
        }
        if (!b.tokens.has(hex(secret))) throw new Error("Unknown ATT error.");
        return undefined; // a login is answered with nothing
      };
      const command = (data) => {
        let m = xor(data);
        let head = Buffer.alloc(0);
        if (!matter) {
          assert.strictEqual(m.subarray(6, 15).toString("latin1"), "\xb7nlltpdu\xff");
          head = Buffer.concat([Buffer.from([0x62, 0x44]), m.subarray(2, 6), Buffer.from([0xff])]);
          m = m.subarray(15);
        }
        const reply = [];
        for (let o = 0, ep; o < m.length;) {
          const type = m.readUInt16BE(o), v = m.subarray(o + 4, o + 4 + m.readUInt16BE(o + 2));
          o += 4 + v.length;
          if (type === 1) {
            ep = v.toString();
            reply.push(Buffer.from([0, 1, 0, v.length]), v, Buffer.from([0, 3, 0, 1, b.status]));
          } else if (type === 2) {
            const n = v.readUIntBE(0, v.length);
            b.sets.push([ep, n]);
            if (ep === "lb/0/oo") b.on = n;
          }
        }
        return xor(Buffer.concat([head, ...reply]));
      };
      const ch = (uuid, handle) => ({
        uuid,
        writeAsync: async (d, withoutResponse) => { assert.strictEqual(withoutResponse, false); await link(); out = await handle(d); },
        readAsync: async () => { await link(); return out; }
      });
      const chars = [ch("6d2adfda9aea11eabb370242ac130002", setup), ch("6d2adda09aea11eabb370242ac130002", async (d) => command(d))];
      b.p = Object.assign(new EventEmitter(), {
        id: "p" + dev, rssi: -55, state: "disconnected", advertisement: { localName: "Nanoleaf A19", manufacturerData: advert(model, fw, dev) },
        connectAsync: async () => { b.connects++; b.p.state = "connected"; xor = null; },
        disconnectAsync: async () => { b.p.state = "disconnected"; },
        discoverSomeServicesAndCharacteristicsAsync: async () => ({ characteristics: chars })
      });
      return b;
    };
    const air = (...bulbs) => {
      const n = Object.assign(new EventEmitter(), { state: "poweredOn", stopped: 0, scans: 0, stop: () => n.stopped++, stopScanningAsync: async () => {} });
      // a first advertisement without Nanoleaf's data, as a real bulb sends
      n.startScanningAsync = async (_s, dup) => (n.scans++, setTimeout(() => {
        n.emit("discover", { id: "bare", rssi: -50, advertisement: { localName: "Nanoleaf A19" } });
        if (dup) for (const b of bulbs) n.emit("discover", b.p);
      }, 2));
      return () => n;
    };
    const quick = { scanMs: 20, stepMs: 60, log: () => {} };
    const init = (args, nobleFn) => nb.init(args, nobleFn, quick);

    for (const [model, code] of [["NL45", "123-45-678"], ["NL67", "1234-567-8901"]]) {
      const b = fakeBulb({ model, code: code.replace(/-/g, "") });
      const nobleFn = air(b);
      const options = await init(["--code", code, "--brightness", "40"], nobleFn);
      assert.deepStrictEqual(options, { device: DEV, token: [...b.tokens][0], brightness: 40 });
      assert.deepStrictEqual([b.p.state, nobleFn().stopped], ["disconnected", 1]);

      const d = nb.create(options, nobleFn, quick);
      b.connects = 0;
      await d.setState("done");
      assert.deepStrictEqual(b.sets, [["lb/0/hu", 138], ["lb/0/sa", 100], ["lb/0/pb", 40], ["lb/0/oo", 1]]);
      await d.setState("stuck", 9);
      assert.deepStrictEqual([b.sets[4], b.sets[6], b.connects], [["lb/0/hu", 0], ["lb/0/pb", 9], 1], "the connection is kept between states");

      // a link that dropped while idle on a colour is reopened at once, not in 30 s
      const before = nobleFn().scans;
      b.p.state = "disconnected";
      await d.setState("stuck");
      assert.deepStrictEqual([b.connects, b.sets[b.sets.length - 1], nobleFn().scans - before], [2, ["lb/0/oo", 1], 0], "and without a search");

      // Light.close() asks for idle while a change is still in flight
      b.slow = 5;
      await Promise.all([d.setState("working"), d.setState("idle")]);
      assert.deepStrictEqual([b.on, b.p.state, b.connects], [0, "disconnected", 2]);
      b.slow = 0;

      // the next turn goes straight to the bulb: hearing it advertise can take 10 s
      const scans = nobleFn().scans;
      await d.setState("working");
      assert.deepStrictEqual([b.on, b.connects, nobleFn().scans - scans], [1, 3, 0]);
      await d.setState("idle");
      // ... and looks again when that fails
      const connect = b.p.connectAsync;
      b.p.connectAsync = async () => { b.p.connectAsync = connect; throw new Error("unknown peripheral"); };
      await d.setState("working");
      assert.deepStrictEqual([b.on, nobleFn().scans - scans], [1, 1]);
      await d.setState("idle");

      // a bulb that stops answering fails within the step limit, and works again after
      b.hang = true;
      await assert.rejects(d.setState("working"), (e) => /no answer/.test(e.message) && !e.message.includes(options.token));
      assert.strictEqual(b.p.state, "disconnected");
      b.hang = false;
      await d.setState("working");
      assert.strictEqual(b.on, 1);
      await d.close();
      assert.strictEqual(b.p.state, "disconnected");

      b.status = 3;
      const refused = nb.create(options, nobleFn, quick);
      await assert.rejects(refused.setState("done"), /status 3/);
      b.status = 0;

      // a reset bulb no longer knows the token
      b.tokens.clear();
      await assert.rejects(d.setState("working"), (e) => /did not accept/.test(e.message) && !e.message.includes(options.token));
    }

    const one = fakeBulb();
    await assert.rejects(init(["--code", "87654321"], air(one)), /refused the setup code/);
    await assert.rejects(init(["--code", "1234"], air(one)), /8 digits/);
    await assert.rejects(init(["--code", "12345678", "--brightness", "500"], air(one)), /--brightness/);
    await assert.rejects(init([], air(one)), /--code/);
    await assert.rejects(init(["--code", "12345678"], air()), /not found/);
    await assert.rejects(init(["--code", "12345678"], air(fakeBulb({ full: true }))), /factory reset/);
    assert.strictEqual(one.tokens.size, 0);
    const v5 = fakeBulb({ model: "NL67", fw: [5, 0, 0], code: "12345678901" });
    await assert.rejects(init(["--code", "12345678901"], air(v5)), /firmware 5\.0\.0/);
    await assert.rejects(nb.create({ device: DEV, token: "00" }, air(v5), quick).setState("done"), /firmware 5\.0\.0/, "the app can update a paired bulb");
    await assert.rejects(init(["--code", "12345678"], air(fakeBulb({ model: "NL55" }))), /not found/, "strips are not covered");

    const two = [one, fakeBulb({ dev: "00000000000000b2" })];
    await assert.rejects(init(["--scan"], air(...two)), (e) => /00a1 .*NL45.*3\.0\.2/.test(e.message) && /00b2/.test(e.message) && !e.message.includes(DEV));
    await assert.rejects(init(["--code", "12345678"], air(...two)), /--id/);
    assert.strictEqual((await init(["--code", "12345678", "--id", "00b2"], air(...two))).device, "00000000000000b2");
    await assert.rejects(nb.create({}, air(one), quick).setState("done"), /init --driver nanoleaf-ble/);

    // asked instead of flagged: pick, then a code of the right length, then one pairing
    {
      const answers = (...list) => ({ say: () => {}, choose: async (_q, items) => { const a = list.shift(); return items.findIndex((t) => t.startsWith(a)); },
        ask: async (_q, { check }) => { for (;;) { const c = list.shift(); assert.ok(c, "asked once too often"); if (!check(c)) return c; } } });
      const fresh = [fakeBulb(), fakeBulb({ dev: "00000000000000b2", model: "NL67", code: "12345678901" })];
      const got = await nb.init(["--brightness", "40"], air(...fresh), { ...quick, ui: answers("00b2", "1234-5678", "1234-567-8901") });
      assert.deepStrictEqual([got.device, got.brightness, fresh[0].connects, fresh[1].connects], ["00000000000000b2", 40, 0, 1], "a short code never reaches the bulb");
      // A stopped Bluetooth module cannot scan again, so a failed try leaves it up for the next one.
      const bulb = fakeBulb(), nobleFn = air(bulb), noble = nobleFn();
      const scan = noble.startScanningAsync;
      noble.startScanningAsync = async (...a) => { assert.ok(!noble.stopped, "BLEManager has already been cleaned up"); return scan(...a); };
      await assert.rejects(nb.init([], nobleFn, { ...quick, ui: answers("87654321") }), /refused the setup code/);
      assert.strictEqual(noble.stopped, 0);
      assert.ok((await nb.init([], nobleFn, { ...quick, ui: answers("12345678") })).token);
      assert.strictEqual(noble.stopped, 1);
    }
  }

  // start at login: a pretend launchd, and a plist in a temp folder. Never the real one.
  {
    const fs = require("fs"), os = require("os"), path = require("path");
    const { login, nodePath, plist, LABEL } = require("../src/login");
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-login-"));
    const file = path.join(tmp, "LaunchAgents", "x.plist"), log = path.join(tmp, "light.log");
    const calls = [];
    let loaded = false, pid = null, refuse = null;
    const fake = async (cmd) => {
      if (cmd !== "print") calls.push(cmd);
      if (cmd === "print") return loaded ? null : "not found";
      if (cmd === "bootstrap") { if (refuse) return refuse; loaded = true; pid = 7; return null; }
      setTimeout(() => { loaded = false; pid = null; }, 20); // bootout can return before the job is gone
      return "36: Operation now in progress";
    };
    const make = (over = {}) => login({ script: "/a & b/light.js", running: () => (pid ? { pid } : null), platform: "darwin", run: fake, file, log, PATH: "/x:/usr/bin", waitMs: 1000, ...over });
    const l = make();
    assert.strictEqual(await l.off(), false);
    assert.deepStrictEqual(calls, [], "off with nothing installed asks launchd nothing");
    pid = 99;
    await assert.rejects(l.on(), /already running \(pid 99\)/);
    assert.ok(!fs.existsSync(file), "one in a terminal is left alone, and nothing is installed");
    pid = null;
    refuse = "5: Input/output error";
    await assert.rejects(l.on(), /launchd refused it: 5/);
    assert.ok(!l.isOn(), "a refused job does not come back at the next login");
    refuse = null;
    calls.length = 0;
    assert.strictEqual(await l.on(), true);
    assert.strictEqual(await l.on(), true, "again replaces it");
    assert.deepStrictEqual(calls, ["bootstrap", "bootout", "bootstrap"]);
    const text = fs.readFileSync(file, "utf8");
    assert.ok(text.includes("<string>/a &amp; b/light.js</string><string>start</string>") && text.includes("<string>/x:/usr/bin</string>") && text.includes(LABEL));
    assert.ok(!/KeepAlive/.test(text), "an uninstalled package must not be started for ever");
    if (process.platform === "darwin") require("child_process").execFileSync("/usr/bin/plutil", ["-lint", file]);
    assert.strictEqual(await l.off(), true);
    assert.deepStrictEqual([l.isOn(), loaded], [false, false]);
    await assert.rejects(make({ platform: "linux" }).on(), /macOS only/);
    if (process.platform !== "win32") {
      fs.symlinkSync(process.execPath, path.join(tmp, "node"));
      assert.strictEqual(nodePath(`/nowhere:${tmp}`), path.join(tmp, "node"), "the link, which an upgrade keeps");
    }
    assert.strictEqual(nodePath("/nowhere"), process.execPath);
    assert.ok(plist({ node: "n", script: "s", PATH: "<" }).includes("&lt;"));
    fs.rmSync(tmp, { recursive: true });
  }

  // the guided setup and the menu: scripted answers, no terminal. A script that runs out fails the test.
  {
    const { guide, menu, terminal } = require("../src/guide");
    const colors = require("../src/colors");
    const DRIVERS = Object.fromEntries(["shortcuts", "matter", "nanoleaf", "hue", "govee", "ble", "nanoleaf-ble", "homekit-switch"].map((n) => [n, require("../src/drivers/" + n)]));
    const script = (...answers) => {
      const ui = { said: [], asked: [] };
      const next = (q) => { ui.asked.push(q); assert.ok(answers.length, `unexpected question: ${q}`); const a = answers.shift(); if (a instanceof Error) throw a; return a; };
      ui.say = (t) => { ui.said.push(t); };
      ui.enter = async (t) => next(t);
      ui.yes = async (q) => next(q);
      ui.ask = async (q, { fallback = "", check = () => null } = {}) => { for (;;) { const a = next(q) || fallback; if (!check(a)) return a; } };
      ui.choose = async (q, items) => { const a = next(q); const i = typeof a === "number" ? a : items.findIndex((t) => t.includes(a)); assert.ok(items[i], `${q}: no "${a}" in ${items}`); return i; };
      ui.left = () => answers.length;
      return ui;
    };
    const stop = () => Object.assign(new Error("stopped"), { stopped: true });
    // store.js on a pretend file
    const real = require("../src/store");
    const fakeStore = (cfg = null, run = null) => ({
      ...real, CONFIG: "light.json", cfg, writes: 0, exists() { return this.cfg !== null; }, running: () => run,
      readConfig() { if (this.cfg === "damaged") throw new Error("light.json is damaged; it was left as it is"); return this.cfg; },
      write(_f, v) { this.cfg = v; this.writes++; }, describe: () => "a light"
    });
    const run = (ui, store, over = {}) => guide({ ui, store, drivers: DRIVERS, platform: "darwin", test: async () => true, ...over });

    for (const [id, d] of Object.entries(DRIVERS)) assert.ok(d.label, `${id} has a name for people`);
    for (const state of [...Object.keys(colors.COLORS), "idle"]) assert.ok(colors.legend().includes(colors.MEANING[state][1]), state);

    // An existing setup, or a damaged file, is kept unless the answer is yes, and never while the light runs.
    const old = { driver: "nanoleaf-ble", options: { token: "SECRET", brightness: 70 } };
    for (const cfg of [old, "damaged"]) {
      const store = fakeStore(cfg), ui = script(false);
      await run(ui, store);
      assert.deepStrictEqual([store.cfg, store.writes, ui.left()], [cfg, 0, 0]);
      assert.ok(/pairing/.test(ui.said.join()) && !/SECRET/.test(ui.said.join()));
    }
    await assert.rejects(run(script(true), fakeStore(old, { pid: 1 })), /Stop it first/);
    // Stopping halfway, or giving up after an error, leaves the old one too.
    for (const answers of [[true, "Hue", "50", stop()], [true, "Hue", "50", "192.168.1.2", stop()]]) {
      const store = fakeStore(old);
      await assert.rejects(run(script(...answers), store), /stopped/);
      assert.strictEqual(store.writes, 0);
    }

    // Asked: which light (this platform's only), brightness, the driver's own questions; saved before the test.
    {
      const order = [], store = fakeStore();
      const scans = [[], [{ ip: "1.1.1.1", sku: "H1" }, { ip: "2.2.2.2", sku: "H2" }]];
      const govee = { ...DRIVERS.govee, init: (a, _d, o) => DRIVERS.govee.init(a, async () => scans.shift(), o) };
      const ui = script("Govee", "0", "500", "40", "", true, "", "H2", true);
      await run(ui, store, { drivers: { ...DRIVERS, govee }, platform: "linux", test: async () => { order.push(store.writes); return false; } });
      assert.deepStrictEqual(store.cfg, { driver: "govee", options: { ip: "2.2.2.2", brightness: 40 } }, "nothing found, try again, two found, one picked");
      assert.deepStrictEqual([order, ui.left()], [[1], 0], "saved before the colours are shown");
      assert.match(ui.said.join("\n"), /The setup is saved; try again with: vibeaudio-light test/);
      await assert.rejects(run(script("Shortcuts"), fakeStore(), { platform: "linux" }), /no "Shortcuts"/, "macOS only");
    }
    // no brightness for the two that have none; homekit-switch shows no colours before it is added in Home
    {
      const store = fakeStore(), log = console.log;
      console.log = () => {};
      try {
        const hk = { ...DRIVERS["homekit-switch"], init: (a, _d, o) => DRIVERS["homekit-switch"].init(a, () => ({}), o) };
        await run(script("virtual switches"), store, { drivers: { "homekit-switch": hk }, test: () => assert.fail("nothing to show yet") });
      } finally { console.log = log; }
      assert.strictEqual(store.cfg.driver, "homekit-switch");
      await assert.rejects(DRIVERS["homekit-switch"].init([], () => { throw new Error("needs hap-nodejs"); }, { ui: script() }), /hap-nodejs/);
      const names = ["vibe-idle", "vibe-working"].join("\n");
      const all = "idle working waiting stuck done failed".split(" ").map((s) => "vibe-" + s).join("\n");
      const lists = [names, all];
      const sc = { ...shortcuts, init: (a) => shortcuts.init(a, async () => lists.shift()) };
      const ui = script("Shortcuts", true, false);
      store.cfg = null;
      await run(ui, store, { drivers: { shortcuts: sc } });
      assert.ok(ui.said.some((t) => /vibe-waiting/.test(t)), "names the ones to make");
      assert.strictEqual(store.cfg.driver, "shortcuts");
    }
    // hue, nanoleaf, matter: the press comes before the request
    {
      const calls = [];
      const ok = (body) => async (url) => (calls.push(url), { ok: true, status: 200, json: async () => body });
      assert.strictEqual((await DRIVERS.hue.init([], ok([{ success: { username: "U" } }]), { ui: script("not an ip!", "10.0.0.2", "") })).bridge, "10.0.0.2");
      assert.strictEqual((await DRIVERS.nanoleaf.init([], ok({ auth_token: "T" }), { ui: script("10.0.0.3", "") })).token, "T");
      await assert.rejects(DRIVERS.hue.init([], () => assert.fail("asked too early"), { ui: script("10.0.0.2", stop()) }), /stopped/);
      const sent = [];
      const open = async () => ({ command: async (c, a) => (sent.push([c, a.code]), 9), close() {} });
      assert.strictEqual((await matter.init([], open, { ui: script("", "", "1234") })).node, 9);
      assert.deepStrictEqual(sent, [["commission_with_code", "1234"]]);
    }
    // ble: strongest first, nameless ones left out, stopped only once it is over
    {
      const seen = [["far", -90], ["near", -40], [null, -30]].map(([localName, rssi], i) => ({ id: "id" + i, rssi, advertisement: { localName } }));
      const noble = Object.assign(new EventEmitter(), { state: "poweredOn", stopped: 0, stop() { this.stopped++; }, stopScanningAsync: async () => {} });
      noble.startScanningAsync = async () => setTimeout(() => seen.forEach((p) => noble.emit("discover", p)), 1);
      const got = await DRIVERS.ble.init(["--brightness", "30"], () => noble, { ui: script(0, "Triones"), scanMs: 20 });
      assert.deepStrictEqual([got, noble.stopped], [{ kind: "triones", id: "id1", brightness: 30 }, 1]);
    }

    // the menu: sets up first, offers Start only while nothing runs, and never opens the bulb itself
    {
      const ran = [], store = fakeStore();
      const again = async (c) => { ran.push(c); if (c === "init") store.cfg = old; return true; };
      const change = async (what, v) => { ran.push([what, v]); };
      const ui = script("Show every", "Brightness: 70%", "35", "Switch it off", "colours mean", "another", "Start");
      assert.strictEqual(await menu({ ui, store, run: again, change }), true);
      assert.deepStrictEqual(ran, ["init", "test", ["brightness", "35"], ["off", undefined], "init"]);
      await assert.rejects(menu({ ui: script(), store: fakeStore(), run: async () => false, change }), /stopped/, "a setup that was given up ends it");
      await assert.rejects(menu({ ui: script("Start"), store: fakeStore(old, { pid: 1 }), run: again, change }), /no "Start"/, "already running");
      assert.strictEqual(await menu({ ui: script("Done"), store: fakeStore({ driver: "shortcuts", options: {}, off: true }), run: again, change }), false);
    }

    // start at login: offered where it is built, once the setup is saved, and only a yes turns it on
    {
      const hk = { "homekit-switch": { label: "x", reach: "", platforms: ["darwin"], brightness: false, pairLater: true, init: async () => ({}) } };
      for (const [answer, ons] of [[true, 1], [false, 0], [stop(), 0]]) {
        const store = fakeStore();
        let on = 0;
        const ui = script(0, answer);
        await run(ui, store, { drivers: hk, login: { on: async () => { on += store.writes; } } });
        assert.deepStrictEqual([on, store.writes, ui.left()], [ons, 1, 0]);
      }
      const sets = [], login = { supported: true, isOn: () => sets[sets.length - 1] === true, set: async (v) => { if (!sets.length) { sets.push(null); throw new Error("refused"); } sets.push(v); } };
      const ui = script("Start it now, and at every login", "Start it now, and at every login", "Stop it, and no longer", "Done");
      await menu({ ui, store: fakeStore(old), login });
      assert.deepStrictEqual([sets, ui.said], [[null, true, false], ["refused\n"]], "a refusal is said, and the menu goes on");
      await assert.rejects(menu({ ui: script("at every login"), store: fakeStore(old, { pid: 1 }), login }), /no "at every/, "runs in a terminal already");
    }

    // the terminal itself: arrows, numbers, Enter, defaults, and an ending instead of silence
    {
      const input = Object.assign(new PassThrough(), { raw: false, setRawMode(on) { this.raw = on; } });
      const output = new PassThrough();
      let screen = "";
      output.on("data", (d) => { screen += d; });
      const ui = terminal({ input, output });
      const type = async (promise, ...keys) => { for (const k of keys) { await sleep(10); input.write(k); } return promise; };
      assert.strictEqual(await type(ui.choose("Pick", ["a", "b", "c"]), "\x1b[A", "\r"), 2, "up wraps");
      assert.strictEqual(await type(ui.choose("Pick", ["a", "b", "c"]), "9", "x", "2"), 1, "a number picks at once, others do nothing");
      assert.deepStrictEqual([input.raw, input.listenerCount("data")], [false, 0], "the terminal is given back");
      assert.strictEqual(await type(ui.ask("Level", { fallback: "100", check: (a) => (a > 100 ? "too much" : null) }), "500\n", "\n"), "100");
      assert.match(screen, /too much/);
      assert.strictEqual(await type(ui.yes("Sure?", false), "maybe\n", "\n"), false);
      assert.strictEqual(await type(ui.yes("Sure?", false), "Yes\n"), true);
      await assert.rejects(type(ui.choose("Pick", ["a"]), "\x03"), (e) => e.stopped);
      const asked = ui.ask("Last");
      await sleep(10);
      input.end();
      await assert.rejects(asked, (e) => e.stopped && /nothing was changed/.test(e.message));
    }
  }

  // light.json holds tokens: private, also when an older version left it readable
  if (process.platform !== "win32") {
    const fs = require("fs"), path = require("path");
    const home = fs.mkdtempSync(path.join(require("os").tmpdir(), "vibe-light-"));
    const file = path.join(home, ".vibeaudio", "light.json");
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, "{}", { mode: 0o644 });
    const r = require("child_process").spawnSync(process.execPath, [path.join(__dirname, "../bin/vibeaudio-light.js"), "init", "--driver", "govee", "--ip", "9.9.9.9"],
      { env: { ...process.env, HOME: home }, encoding: "utf8", timeout: 20000, killSignal: "SIGKILL" });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual([fs.statSync(file).mode & 0o777, JSON.parse(fs.readFileSync(file)).options.ip, fs.readdirSync(path.dirname(file))], [0o600, "9.9.9.9", ["light.json"]]);
    fs.rmSync(home, { recursive: true });
  }

  // the settings commands against a running `start`: a real process, a fake `vibe`, a fake Govee light
  if (process.platform !== "win32") {
    const fs = require("fs"), path = require("path"), cp = require("child_process");
    const home = fs.mkdtempSync(path.join(require("os").tmpdir(), "vibe-light-"));
    const dir = path.join(home, ".vibeaudio");
    const file = path.join(dir, "light.json");
    const events = path.join(home, "events");
    const vibe = path.join(home, "vibe");
    fs.mkdirSync(dir);
    fs.writeFileSync(events, "");
    fs.writeFileSync(vibe, `#!/bin/sh\n[ "$1" = --state ] && echo '{"status":"working"}' && exit\nexec tail -f '${events}'\n`, { mode: 0o755 });
    const sock = require("dgram").createSocket("udp4");
    const got = [];
    sock.on("message", (m) => got.push(JSON.parse(m).msg));
    await new Promise((r) => sock.bind(0, "127.0.0.1", r));
    const level = () => got.filter((m) => m.cmd === "brightness").map((m) => m.data.value).pop();
    const lit = () => got.filter((m) => m.cmd === "turn").map((m) => m.data.value).pop();
    const bin = path.join(__dirname, "../bin/vibeaudio-light.js");
    const env = { ...process.env, HOME: home, VIBE_LIGHT_VIBE: vibe };
    const cli = (...args) => cp.spawnSync(process.execPath, [bin, ...args], { env, encoding: "utf8", timeout: 20000, killSignal: "SIGKILL" });
    const status = () => JSON.parse(cli("status", "--json").stdout);

    // without a terminal nothing asks, or a script would wait forever
    assert.deepStrictEqual([cli().status, cli("help").status, cli("--help").status, cli("nope").status], [0, 0, 0, 1]);
    assert.match(cli().stdout, /all but shortcuts and homekit-switch take \[--brightness[^]*orange  an agent needs you/);
    if (process.platform !== "darwin") assert.match(cli("init").stderr, /shortcuts driver runs on darwin only/);

    // nothing set up, and a damaged file: say so, write nothing
    assert.match(cli("brightness", "50").stderr, /init/);
    assert.ok(!fs.existsSync(file));
    fs.writeFileSync(file, '{"driver":"govee","options":{"to');
    assert.strictEqual(cli("off").status, 1);
    assert.strictEqual(fs.readFileSync(file, "utf8"), '{"driver":"govee","options":{"to', "a damaged file may still hold a pairing");

    const saved = { driver: "govee", options: { ip: "127.0.0.1", port: sock.address().port, brightness: 80, token: "SECRET" }, test: 5 };
    fs.writeFileSync(file, JSON.stringify(saved));
    assert.deepStrictEqual(status(), { v: 1, driver: "govee", brightness: 80, on: true, login: false, running: false, shown: null, error: null });
    for (const bad of [[], ["0"], ["101"], ["1.5"], ["--stop"], ["1e1"]]) assert.strictEqual(cli("brightness", ...bad).status, 1, String(bad));
    assert.strictEqual(cli("constructor").status, 1);
    const asked = cli("test", "--running");
    assert.deepStrictEqual([asked.status, got.length], [1, 0], "never opens the bulb itself");
    assert.match(asked.stderr, /vibeaudio-light start/);

    const child = cp.spawn(process.execPath, [bin, "start"], { env, stdio: "ignore" });
    try {
      await until(() => level() === 40, 10000); // working: half of 80
      await sleep(1200);
      assert.strictEqual(got.length, 3, "an old test request is not run at start");
      assert.deepStrictEqual(status(), { v: 1, driver: "govee", brightness: 80, on: true, login: false, running: true, shown: "working", error: null });
      const { brightness, on, shown } = JSON.parse(fs.readFileSync(path.join(dir, "light-status.json"), "utf8"));
      assert.deepStrictEqual([brightness, on, shown], [80, true, "working"], "what vibe --dashboard reads");
      assert.ok(!/SECRET/.test(fs.readFileSync(path.join(dir, "light-status.json"), "utf8")));
      assert.ok(!/SECRET/.test(cli("status").stdout + cli("status", "--json").stdout));
      assert.match(cli("start").stderr, /already running/);
      assert.strictEqual(cli("brightness", "20").status, 0);
      await until(() => level() === 10, 5000);
      fs.appendFileSync(events, '{"event":"waiting","status":"waiting"}\n');
      await until(() => level() === 20, 5000);
      cli("off");
      await until(() => lit() === 0, 5000);
      assert.strictEqual(status().on, false);
      cli("on");
      assert.strictEqual(status().on, true);
      await until(() => lit() === 1, 5000);
      got.length = 0;
      assert.strictEqual(cli("test", "--running").status, 0);
      await until(() => new Set(got.filter((m) => m.cmd === "colorwc").map((m) => JSON.stringify(m.data.color))).size === 5, 20000);
      const cfg = JSON.parse(fs.readFileSync(file, "utf8"));
      assert.deepStrictEqual([cfg.options, "off" in cfg], [{ ...saved.options, brightness: 20 }, false], "the pairing survives every change");
      assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    } finally {
      child.kill("SIGINT");
    }
    await until(() => child.exitCode !== null, 10000);
    assert.strictEqual(lit(), 0);
    assert.strictEqual(status().running, false);
    assert.deepStrictEqual(fs.readdirSync(dir), ["light.json"], "no status or temp file left");

    fs.writeFileSync(file, JSON.stringify({ driver: "shortcuts", options: {} }));
    assert.strictEqual(status().brightness, null);
    assert.match(cli("brightness", "50").stderr, /no brightness setting/);
    sock.close();
    fs.rmSync(home, { recursive: true });
  }

  // the install guard
  {
    const { ephemeralReason } = require("../src/guard");
    const sep = require("path").sep;
    assert.strictEqual(ephemeralReason(["", "home", ".npm", "_npx", "ab", "node_modules", "x.js"].join(sep)), "npx");
    assert.strictEqual(ephemeralReason(["", "usr", "lib", "node_modules", "x.js"].join(sep)), null);
    for (const d of [shortcuts, matter, ...["nanoleaf", "hue", "govee", "ble", "nanoleaf-ble", "homekit-switch"].map((n) => require("../src/drivers/" + n))]) assert.ok(d.reach, "every driver says what reach it needs");
  }

  console.log("vibeaudio-light: all passed");
})().catch((e) => { console.error(e); process.exit(1); });
