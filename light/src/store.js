"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const DIR = path.join(os.homedir(), ".vibeaudio");
const CONFIG = path.join(DIR, "light.json");
// What the running `start` shows, for `status`: gone when it stops, stale if it died.
const STATUS = path.join(DIR, "light-status.json");
const STALE_MS = 30000;

/** Private, and never half-written: light.json holds a pairing that cannot be repeated. */
function write(file, value) {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`; // two panel clicks can overlap
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** The saved setup. Throws when there is none or it cannot be read: a caller must never write over that. */
function readConfig() {
  let text;
  try { text = fs.readFileSync(CONFIG, "utf8"); } catch (e) { throw new Error("no driver chosen yet. Run: vibeaudio-light init"); }
  let cfg = null;
  try { cfg = JSON.parse(text); } catch (e) { /* reported below */ }
  if (!cfg || typeof cfg.driver !== "string") throw new Error(`${CONFIG} is damaged; it was left as it is`);
  return cfg;
}

const exists = () => fs.existsSync(CONFIG);

const isLevel = (n) => Number.isInteger(n) && n >= 1 && n <= 100;

/** The settings that may change while `start` runs. `brightness` is null for a driver that has none. */
const settings = (cfg) => ({ brightness: cfg.options && isLevel(cfg.options.brightness) ? cfg.options.brightness : null, on: cfg.off !== true, test: cfg.test || 0 });

function update(change) {
  const cfg = readConfig();
  change(cfg);
  write(CONFIG, cfg);
}

/** The running `start`'s last report, or null when none runs. */
function running() {
  try {
    const s = JSON.parse(fs.readFileSync(STATUS, "utf8"));
    if (!Number.isInteger(s.pid) || Math.abs(Date.now() - s.at) > STALE_MS) return null;
    process.kill(s.pid, 0);
    return s;
  } catch (e) {
    return null;
  }
}

/** `vibe --dashboard` reads this file too, so nothing secret goes in it. */
function report({ shown, error, brightness = null, on }) {
  try { write(STATUS, { pid: process.pid, at: Date.now(), shown, error, brightness, on }); } catch (e) { /* the light matters more */ }
}

function clearReport() {
  try {
    if (JSON.parse(fs.readFileSync(STATUS, "utf8")).pid === process.pid) fs.unlinkSync(STATUS);
  } catch (e) { /* none, or another's */ }
}

/** Calls `onChange` with the settings each time light.json is rewritten. A damaged file keeps the last good ones. */
function follow(onChange, everyMs = 250) {
  const stamp = () => { try { const s = fs.statSync(CONFIG); return `${s.ino} ${s.mtimeMs}`; } catch (e) { return null; } };
  let seen = stamp();
  const timer = setInterval(() => {
    const now = stamp();
    if (now === seen) return;
    seen = now;
    try { onChange(settings(readConfig())); } catch (e) { /* keep what we have */ }
  }, everyMs);
  return () => clearInterval(timer);
}

/** Resolves once the running `start` has reported after `since`, or after two seconds. */
async function heard(since) {
  for (const end = Date.now() + 2000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
    const s = running();
    if (!s || s.at > since) return;
  }
}

/** The setup and what the bulb shows, in one line. Never the driver's options: they hold tokens. */
function describe() {
  const cfg = readConfig();
  const set = settings(cfg);
  const run = running();
  return [cfg.driver, set.brightness === null ? null : `${set.brightness}%`, set.on ? "on" : "off",
    !run ? "not running" : run.error ? `running, cannot reach the bulb: ${run.error}` : `running, showing ${run.shown || "nothing yet"}`].filter(Boolean).join(", ");
}

module.exports = { CONFIG, exists, write, readConfig, isLevel, settings, update, running, report, clearReport, follow, heard, describe };
