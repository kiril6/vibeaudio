const { os, assert, CLI } = require("../helpers");

(async () => {
  // 97. Copilot CLI and Codex fire no Stop when a turn dies (quota); only their
  //     session logs say so, and the music used to play on.
  const fs = require("fs");
  const path = require("path");
  const { spawnSync } = require("child_process");
  const { isDeadTurnEntry } = require("../../src/hooks");

  console.log("\n\x1b[1m[97] A turn that dies stops the music and chimes failure\x1b[0m");

  const entry = (type, data, at = Date.now()) => JSON.stringify({ type, data, timestamp: new Date(at).toISOString() });
  const quota = () => entry("session.error", { errorType: "quota", statusCode: 402 });
  const fallback = () => entry("session.error", { errorType: "query", message: "Model is not available" });
  assert.ok(isDeadTurnEntry(quota()));
  assert.ok(isDeadTurnEntry(entry("session.error", { errorType: "authentication" })));
  assert.ok(!isDeadTurnEntry(fallback()), "a model fallback goes on");
  assert.ok(!isDeadTurnEntry(entry("user.message", { content: quota() })), "quoting it is not failing");
  assert.ok(!isDeadTurnEntry(quota(), Date.now() + 60000), "an earlier turn's error, flushed late");

  const codex = (type, error) => JSON.stringify({ timestamp: new Date().toISOString(), type: "event_msg", payload: { type, error } });
  assert.ok(isDeadTurnEntry(codex("task_complete", { message: "429" })), "Codex's failed turn");
  assert.ok(!isDeadTurnEntry(codex("task_complete")), "a Codex turn that completed");

  if (process.platform === "win32") {
    console.log("   ✓ Matcher checked; daemon flow skipped on Windows (needs a POSIX executable bit).");
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-copilot-"));
  const played = path.join(dir, "played.log");
  fs.writeFileSync(path.join(dir, "afplay"), `#!/bin/sh\necho "$@" >> '${played}'\nexit 0\n`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${dir}:/bin:/usr/bin`, HOME: dir, USERPROFILE: dir, VIBE_DISABLE: "" };
  const cli = (args, payload = "") => spawnSync(process.execPath, [CLI, ...args], { input: payload, env, timeout: 20000 });
  const session = path.join(dir, ".copilot", "session-state", "c1");
  fs.mkdirSync(session, { recursive: true }); // No events.jsonl yet, as on a first prompt.
  const pidFile = path.join(dir, ".vibeaudio", "daemon.pid");
  try {
    cli(["--hook-start", "--genre", "zen", "--volume", "5"], JSON.stringify({ session_id: "c1" }));
    assert.ok(fs.existsSync(pidFile), "the turn's music must start");
    const log = path.join(session, "events.jsonl");
    const old = entry("session.error", { errorType: "quota", statusCode: 402 }, Date.now() - 60000);
    fs.appendFileSync(log, `${fallback()}\n${old}\n`);
    await new Promise((r) => setTimeout(r, 1200));
    assert.ok(fs.existsSync(pidFile), "neither a fallback nor an earlier turn's error stops the music");
    fs.appendFileSync(log, quota() + "\n");
    const deadline = Date.now() + 20000;
    while (fs.existsSync(pidFile) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    assert.ok(!fs.existsSync(pidFile), "a quota error must stop the music");
    const chimed = () => fs.existsSync(played) && /chime_failure/.test(fs.readFileSync(played, "utf8"));
    while (!chimed() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    assert.ok(chimed(), "and play the failure chime");

    // Codex names its log in the prompt payload.
    const rollout = path.join(dir, "rollout.jsonl");
    fs.writeFileSync(rollout, "");
    fs.rmSync(played, { force: true });
    cli(["--hook-start", "--genre", "zen", "--volume", "5"], JSON.stringify({ session_id: "x1", transcript_path: rollout }));
    assert.ok(fs.existsSync(pidFile), "the Codex turn's music must start");
    fs.appendFileSync(rollout, codex("task_complete", { message: "429" }) + "\n");
    const until = Date.now() + 20000;
    while (!chimed() && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    assert.ok(chimed() && !fs.existsSync(pidFile), "a failed Codex turn stops the music and chimes");
  } finally {
    cli(["--stop"]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log("   ✓ A dead turn ends the music with the failure chime; a recoverable error does not.");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
