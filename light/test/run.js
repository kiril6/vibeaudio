"use strict";
const assert = require("assert");
const { EventEmitter } = require("events");
const { PassThrough } = require("stream");
const { mapEvent, Light } = require("../src/controller");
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
    await nano.create({ host: "1.2.3.4", token: "T", brightness: 40 }, fetchFn()).setState("waiting");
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
    assert.deepStrictEqual([calls[0][2].on, calls[0][2].hue, calls[0][2].bri], [true, 39835, 254]);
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
    await d.setState("waiting");
    await until(() => got.length === 3);
    assert.deepStrictEqual(got.map((m) => m.cmd), ["turn", "brightness", "colorwc"]);
    assert.deepStrictEqual(got[2].data.color, { r: 220, g: 38, b: 38 });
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
    await d.setState("waiting");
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
      assert.deepStrictEqual(b.sets, [["lb/0/hu", 219], ["lb/0/sa", 100], ["lb/0/pb", 40], ["lb/0/oo", 1]]);
      await d.setState("waiting");
      assert.deepStrictEqual([b.sets[4], b.connects], [["lb/0/hu", 0], 1], "the connection is kept between states");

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
