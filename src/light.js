"use strict";

/**
 * What the optional vibeaudio-light package is doing, for --status, --doctor and --dashboard.
 * Only the status file its running `start` writes is read. light.json is checked for and
 * never opened: it holds the bulb's token.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

// What each state looks like on the bulb: a copy of light/src/colors.js (test [74] compares them).
const LIGHTS = { working: "#0096FF", waiting: "#FF7A00", stuck: "#DC2626", done: "#00C83C", failed: "#9333EA" };
const STALE_MS = 30000; // its `start` reports every 10 s

/** null when it is not installed: it is optional, so nothing mentions it then. */
function lightState(dir = path.join(os.homedir(), ".vibeaudio")) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dir, "light-status.json"), "utf8"));
    if (Math.abs(Date.now() - s.at) <= STALE_MS) {
      return {
        running: true, reachable: !s.error, on: s.on !== false,
        shown: s.shown === "idle" || Object.hasOwn(LIGHTS, s.shown) ? s.shown : null,
        brightness: Number.isInteger(s.brightness) ? s.brightness : null
      };
    }
  } catch (e) { /* not running */ }
  if (!require("./interactive").isInstalled("vibeaudio-light")) return null;
  return { running: false, setUp: fs.existsSync(path.join(dir, "light.json")) };
}

/** The same words everywhere: { text, more }, `more` being the brightness or the command to run next. */
function describeLight(l) {
  if (!l.running) return l.setUp ? { text: "not running", more: "vibeaudio-light start" } : { text: "installed, not set up", more: "vibeaudio-light init" };
  const text = !l.on ? "switched off" : !l.reachable ? "cannot reach the bulb" : !l.shown ? "connecting" : l.shown === "idle" ? "off, nothing to show" : l.shown;
  return { text, more: l.brightness ? `${l.brightness}%` : "" };
}

module.exports = { lightState, describeLight, LIGHTS };
