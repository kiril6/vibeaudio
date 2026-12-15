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

  // the install guard
  {
    const { ephemeralReason } = require("../src/guard");
    const sep = require("path").sep;
    assert.strictEqual(ephemeralReason(["", "home", ".npm", "_npx", "ab", "node_modules", "x.js"].join(sep)), "npx");
    assert.strictEqual(ephemeralReason(["", "usr", "lib", "node_modules", "x.js"].join(sep)), null);
    for (const d of [shortcuts, matter]) assert.ok(d.reach, "every driver says what reach it needs");
  }

  console.log("vibeaudio-light: all passed");
})().catch((e) => { console.error(e); process.exit(1); });
