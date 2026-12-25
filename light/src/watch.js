"use strict";
const { spawn, execFile } = require("child_process");
const readline = require("readline");
const { mapEvent, flashFor } = require("./controller");

// The npm shim is vibe.cmd on Windows, which spawn() only finds through a shell.
const VIBE = process.env.VIBE_LIGHT_VIBE || "vibe";
const shell = process.platform === "win32";

const spawnVibe = (args) => spawn(VIBE, args, { stdio: ["ignore", "pipe", "inherit"], shell });

/** `vibe --state` once. Rejects with a message that says what to fix. */
function readState(timeout = 10000) {
  return new Promise((resolve, reject) => {
    execFile(VIBE, ["--state"], { timeout, shell }, (err, out) => {
      if (err && err.code === "ENOENT") return reject(new Error("`vibe` not found. Install it: npm i -g vibeaudio"));
      try {
        const s = JSON.parse(out);
        if (typeof s.status !== "string") throw 0;
        resolve(s);
      } catch (e) {
        reject(new Error("`vibe --state` gave no state: update vibeaudio (npm i -g vibeaudio) and run `vibe --install-hooks`"));
      }
    });
  });
}

/**
 * Feed `vibe --events` into the light until stop(). The child is restarted when
 * it exits; `--state` is polled because a crashed agent sends no event.
 * `spawnFn` and `stateFn` are injectable for the tests.
 */
function watch(light, { spawnFn = spawnVibe, stateFn = readState, restartMs = 2000, checkMs = 60000, log = () => {} } = {}) {
  let child = null;
  let stopped = false;
  let restart = null;

  const run = () => {
    child = spawnFn(["--events"]);
    readline.createInterface({ input: child.stdout }).on("line", (line) => {
      let e;
      try { e = JSON.parse(line); } catch (err) { return; } // a torn line is not worth the stream
      light.event(mapEvent(e), flashFor(e));
    });
    child.on("error", (e) => log(`vibe --events: ${e.message}`));
    child.on("close", () => {
      if (stopped) return;
      log(`vibe --events ended; restarting in ${restartMs / 1000}s`);
      restart = setTimeout(run, restartMs);
    });
  };
  run();

  const poll = setInterval(() => stateFn().then((s) => light.check(s.status), (e) => log(e.message)), checkMs);
  return () => {
    stopped = true;
    clearInterval(poll);
    clearTimeout(restart);
    if (child) child.kill();
  };
}

module.exports = { spawnVibe, readState, watch };
