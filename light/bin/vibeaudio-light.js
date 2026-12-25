#!/usr/bin/env node
"use strict";
const { spawn } = require("child_process");
const { STATES, Light } = require("../src/controller");
const { readState, watch } = require("../src/watch");
const { ephemeralReason } = require("../src/guard");
const store = require("../src/store");
const { legend } = require("../src/colors");
const { guide, menu, terminal } = require("../src/guide");
const { login: loginItem } = require("../src/login");

// In the order the guided setup lists them.
const DRIVERS = Object.fromEntries(["nanoleaf-ble", "shortcuts", "hue", "govee", "nanoleaf", "matter", "ble", "homekit-switch"]
  .map((id) => [id, require(`../src/drivers/${id}`)]));
const HELP = `vibeaudio-light: show what your AI agents are doing on a smart bulb.

  vibeaudio-light                             a menu for everything below
  vibeaudio-light init                        asks which light you have and sets it up
  vibeaudio-light init --driver <name>        the same without questions:
      shortcuts                    macOS Shortcuts, anything in Apple Home
      matter    --code <sharing code> | --node <id> [--url ws://...] [--endpoint 1]
      nanoleaf  --host <ip> [--token <t>]        hold power 5-7 s first for a token
      hue       --bridge <ip> [--user <u>] [--light <id>]   press the link button first
      govee     [--ip <ip>]                      scans the LAN without --ip
      ble       --scan | --id <id> [--kind elk|triones]
      nanoleaf-ble  --code <setup code> [--id <id>] | --scan   Essentials bulbs, no hub
      homekit-switch                             virtual switches per state
      all but shortcuts and homekit-switch take [--brightness 1-100]
  vibeaudio-light start                       follow \`vibe --events\` (needs vibe --install-hooks)
  vibeaudio-light login on | off              start it now and at every login (macOS), or stop that
  vibeaudio-light brightness <1-100>          working and done show at half of it
  vibeaudio-light off | on                    keep the bulb dark, or follow the agents again
  vibeaudio-light test [--running]            show every colour (--running: only through a running start)
  vibeaudio-light status [--json]             what is set and what is showing
  brightness, off, on and test reach a running \`start\` at once.

${legend()}

Drivers: ${Object.keys(DRIVERS).join(", ")}. Config: ${store.CONFIG}`;

const die = (msg) => {
  console.error(`vibeaudio-light: ${msg}`);
  process.exit(1);
};

const START = "vibeaudio-light start";
const atLogin = loginItem({ script: __filename, running: store.running });

function loadConfig() {
  try { return store.readConfig(); } catch (e) { return die(e.message); }
}

function loadDriver(cfg = loadConfig()) {
  return DRIVERS[cfg.driver] ? DRIVERS[cfg.driver].create(cfg.options) : die(`unknown driver "${cfg.driver}". Run: vibeaudio-light init`);
}

// A cache copy is evicted eventually, and a login service would then point at nothing.
const requireInstalled = () => {
  const why = ephemeralReason();
  if (why) die(`running from the ${why}. Install it first: npm i -g vibeaudio-light`);
};

const onTerminal = () => process.stdin.isTTY && process.stdout.isTTY;

/** This program again, on the same terminal. Resolves to whether it went well; Ctrl+C is the child's. */
function again(cmd) {
  const wait = () => {};
  process.on("SIGINT", wait);
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [__filename, cmd], { stdio: "inherit" });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  }).finally(() => process.removeListener("SIGINT", wait));
}

async function openMenu() {
  if (!onTerminal()) return console.log(HELP);
  console.log("\n\x1b[1m\x1b[35m💡 VibeAudio Light\x1b[0m\n");
  const change = (what, value) => ({ brightness, on, off })[what]([value]);
  if (!(await menu({ ui: terminal(), store, run: again, change, login: { ...atLogin, set: setLogin } }))) return;
  console.log("Following your agents. Ctrl+C stops it and switches the bulb off.");
  return start();
}

async function init(args) {
  requireInstalled();
  if (!args.length && onTerminal()) {
    await guide({ ui: terminal(), drivers: DRIVERS, store, test: () => again("test"), login: atLogin.supported && { on: () => setLogin(true) } });
    process.exit(0); // a Bluetooth module would keep it alive
  }
  const i = args.indexOf("--driver");
  const id = i >= 0 ? args[i + 1] : "shortcuts";
  const mod = DRIVERS[id];
  if (!mod) die(`unknown driver "${id}" (have: ${Object.keys(DRIVERS).join(", ")})`);
  if (!mod.platforms.includes(process.platform)) die(`the ${id} driver runs on ${mod.platforms.join(", ")} only`);
  const options = await mod.init(args).catch((e) => die(e.message));
  store.write(store.CONFIG, { driver: id, options });
  console.log(`Saved driver "${id}"${mod.experimental ? " (experimental)" : ""}. Try: vibeaudio-light test\nReach: ${mod.reach}`);
}

async function test(args) {
  const cfg = loadConfig();
  // The running process holds the bulb's only connection, so it has to be the one to show them.
  if (store.running()) {
    store.update((c) => { c.test = Date.now(); });
    return console.log("The running light is showing every colour now.");
  }
  if (args.includes("--running")) die(`the light is not running. Start it in a terminal: ${START}`);
  const driver = loadDriver(cfg);
  for (const s of STATES) {
    const t = Date.now();
    process.stdout.write(`${s} ... `);
    await driver.setState(s);
    console.log(`${((Date.now() - t) / 1000).toFixed(1)}s`);
    await new Promise((r) => setTimeout(r, 1500)); // long enough to see it on a fast bulb
  }
  await driver.setState("idle");
  await driver.close();
  process.exit(0); // the ble driver's module would keep it alive
}

async function change(what, fn) {
  const since = Date.now();
  try { store.update(fn); } catch (e) { die(e.message); }
  await store.heard(since); // so a `status` right after this one tells the truth
  console.log(store.running() ? what : `${what} (saved; the light is not running: ${START})`);
}

async function brightness([arg]) {
  const n = Number(arg);
  if (!/^\d+$/.test(arg || "") || !store.isLevel(n)) die("brightness is a whole number from 1 to 100");
  const cfg = loadConfig();
  if (store.settings(cfg).brightness === null) die(`the ${cfg.driver} driver has no brightness setting`);
  return change(`Brightness: ${n}%`, (c) => { c.options.brightness = n; });
}

const on = async () => change("Light: on", (c) => { delete c.off; });
const off = async () => change("Light: off until you switch it on", (c) => { c.off = true; });

async function setLogin(want) {
  if (!want) return console.log((await atLogin.off()) ? "Stopped, and it no longer starts at login." : "It does not start at login.");
  requireInstalled();
  if ((DRIVERS[loadConfig().driver] || {}).bluetooth) {
    console.log("macOS may ask once whether node may use Bluetooth. Allowing it lets any script that this node runs in the background use Bluetooth.");
  }
  console.log((await atLogin.on())
    ? `Running, and it starts at every login. Stop that with: vibeaudio-light login off\nIts messages go to ${atLogin.log}.`
    : `It starts at login, but it is not running yet. See ${atLogin.log}`);
}

async function login([arg]) {
  if (arg !== "on" && arg !== "off") die("use: vibeaudio-light login on, or login off");
  return setLogin(arg === "on");
}

/** Reads two files; never touches the bulb, and never prints the driver's options (tokens). */
async function status(args) {
  const cfg = loadConfig();
  const set = store.settings(cfg);
  const run = store.running();
  const out = { v: 1, driver: cfg.driver, brightness: set.brightness, on: set.on, login: atLogin.isOn(), running: !!run, shown: run ? run.shown : null, error: run ? run.error : null };
  if (args.includes("--json")) return console.log(JSON.stringify(out));
  console.log(store.describe() + (atLogin.isOn() ? ", starts at login" : "") + (run ? "" : ` (${START})`));
}

async function start() {
  requireInstalled();
  const already = store.running();
  if (already) die(`already running (pid ${already.pid})${atLogin.isOn() ? "; it starts at login: vibeaudio-light login off stops it" : ""}`);
  const cfg = loadConfig();
  const driver = loadDriver(cfg);
  const first = await readState().catch((e) => die(e.message));
  // Once per problem: a bulb without power is retried every 30 s, for days when this started at login.
  let said = null;
  const log = (m) => { if (m !== said) console.error(`vibeaudio-light: ${m}`); said = m; };
  const set = store.settings(cfg);
  const light = new Light(driver, { brightness: set.brightness || undefined, on: set.on, log, onChange: (l) => { if (!l.error) said = null; store.report(l); } });
  process.on("exit", store.clearReport);
  store.report(light);
  setInterval(() => store.report(light), 10000);
  if (!set.on) log("switched off; vibeaudio-light on brings it back");
  let tested = set.test; // an old request is not a new one
  store.follow((s) => {
    light.configure({ brightness: s.brightness || undefined, on: s.on });
    store.report(light);
    if (s.test !== tested) light.demo();
    tested = s.test;
  });
  light.event(first.status);
  const stop = watch(light, { log });
  let quitting = false;
  const quit = async () => {
    if (quitting) process.exit(1);
    quitting = true;
    stop();
    console.error("vibeaudio-light: switching the bulb off (Ctrl+C again to quit now)");
    // An unreachable bulb must not hold the terminal; a slow one (Apple Home, 5-10 s) gets its time.
    const off = await Promise.race([light.close().then(() => true), new Promise((r) => setTimeout(r, 15000))]);
    if (!off) console.error("vibeaudio-light: the bulb did not answer; it may still be lit");
    process.exit(0);
  };
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, quit);
}

const [cmd, ...rest] = process.argv.slice(2);
const cmds = { init, test, start, login, brightness, on, off, status };
if (cmd && !Object.hasOwn(cmds, cmd)) {
  console.log(HELP);
  process.exit(["help", "--help", "-h"].includes(cmd) ? 0 : 1);
}
(cmd ? cmds[cmd](rest) : openMenu()).catch((e) => die(e.message));
