"use strict";
const { execFile } = require("child_process");
const { STATES } = require("../controller");

const name = (state) => `vibe-${state}`;
// A Bluetooth bulb can take 5-10 s per change; leave room before giving up.
const RUN_TIMEOUT_MS = 60000;

const run = (args) =>
  new Promise((resolve, reject) =>
    execFile("shortcuts", args, { timeout: RUN_TIMEOUT_MS }, (err, out, errOut) =>
      err ? reject(new Error((errOut || err.message).trim())) : resolve(out)
    )
  );

/**
 * macOS Shortcuts: one shortcut per state, named vibe-<state>, each made with
 * the Control Home action. Reaches anything in Apple Home. `exec` is injectable.
 */
function create({ exec = run } = {}) {
  return {
    setState: (state) => exec(["run", name(state)]),
    close: async () => {},
    /** The state shortcuts that do not exist yet. */
    async missing() {
      const have = new Set((await exec(["list"])).split("\n").map((l) => l.trim()));
      return STATES.map(name).filter((n) => !have.has(n));
    }
  };
}

/** `init`: the six shortcuts must exist. */
async function init(args, exec = run) {
  const missing = await create({ exec }).missing().catch((e) => { throw new Error(`could not list shortcuts: ${e.message}`); });
  if (missing.length) throw new Error(`create these shortcuts in the Shortcuts app (Control Home action, one colour each), then run init again:\n  ${missing.join("\n  ")}`);
  return {};
}

module.exports = {
  create, init, name, platforms: ["darwin"], brightness: false,
  label: "Anything in Apple Home, through macOS Shortcuts",
  reach: "macOS only; the Mac must be in Bluetooth range of the bulb, or a home hub must relay."
};
