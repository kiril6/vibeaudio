"use strict";
const assert = require("assert");
const { EventEmitter } = require("events");
const { PassThrough } = require("stream");
const { mapEvent, Light } = require("../src/controller");
const { watch } = require("../src/watch");
const shortcuts = require("../src/drivers/shortcuts");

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

  console.log("vibeaudio-light: all passed");
})().catch((e) => { console.error(e); process.exit(1); });
