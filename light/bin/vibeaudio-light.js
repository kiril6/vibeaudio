#!/usr/bin/env node
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { STATES, Light } = require("../src/controller");
const { readState, watch } = require("../src/watch");
const { ephemeralReason } = require("../src/guard");

const DRIVERS = { shortcuts: require("../src/drivers/shortcuts"), matter: require("../src/drivers/matter"),
  nanoleaf: require("../src/drivers/nanoleaf"),
  hue: require("../src/drivers/hue"),
  govee: require("../src/drivers/govee"),
  ble: require("../src/drivers/ble"),
  "nanoleaf-ble": require("../src/drivers/nanoleaf-ble"),
  "homekit-switch": require("../src/drivers/homekit-switch")
};
const CONFIG = path.join(os.homedir(), ".vibeaudio", "light.json");
const HELP = `vibeaudio-light: show what your AI agents are doing on a smart bulb.

  vibeaudio-light init [--driver <name>]   choose a driver and check it works
      shortcuts                    (default) macOS Shortcuts, anything in Apple Home
      matter    --code <sharing code> | --node <id> [--url ws://...] [--endpoint 1]
      nanoleaf  --host <ip> [--token <t>]        hold power 5-7 s first for a token
      hue       --bridge <ip> [--user <u>] [--light <id>]   press the link button first
      govee     [--ip <ip>]                      scans the LAN without --ip
      ble       --scan | --id <id> [--kind elk|triones]
      nanoleaf-ble  --code <setup code> [--id <id>] | --scan   Essentials bulbs, no hub
      homekit-switch                             virtual switches per state
      all take [--brightness 1-100]
  vibeaudio-light test                        cycle the bulb through every state
  vibeaudio-light start                       follow \`vibe --events\` (needs vibe --install-hooks)

Drivers: ${Object.keys(DRIVERS).join(", ")}. Config: ${CONFIG}`;

const die = (msg) => {
  console.error(`vibeaudio-light: ${msg}`);
  process.exit(1);
};

function loadDriver() {
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(CONFIG, "utf8")); } catch (e) { die("no driver chosen yet. Run: vibeaudio-light init"); }
  return DRIVERS[cfg.driver] ? DRIVERS[cfg.driver].create(cfg.options) : die(`unknown driver "${cfg.driver}". Run: vibeaudio-light init`);
}

// A cache copy is evicted eventually, and a login service would then point at nothing.
const requireInstalled = () => {
  const why = ephemeralReason();
  if (why) die(`running from the ${why}. Install it first: npm i -g vibeaudio-light`);
};

async function init(args) {
  requireInstalled();
  const i = args.indexOf("--driver");
  const id = i >= 0 ? args[i + 1] : "shortcuts";
  const mod = DRIVERS[id];
  if (!mod) die(`unknown driver "${id}" (have: ${Object.keys(DRIVERS).join(", ")})`);
  if (!mod.platforms.includes(process.platform)) die(`the ${id} driver runs on ${mod.platforms.join(", ")} only`);
  const options = await mod.init(args).catch((e) => die(e.message));
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  // Options hold tokens: private, and never half-written over a pairing that cannot be repeated.
  fs.writeFileSync(CONFIG + ".tmp", JSON.stringify({ driver: id, options }, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(CONFIG + ".tmp", CONFIG);
  console.log(`Saved driver "${id}"${mod.experimental ? " (experimental)" : ""}. Try: vibeaudio-light test\nReach: ${mod.reach}`);
}

async function test() {
  const driver = loadDriver();
  for (const s of STATES) {
    const t = Date.now();
    process.stdout.write(`${s} ... `);
    await driver.setState(s);
    console.log(`${((Date.now() - t) / 1000).toFixed(1)}s`);
    await new Promise((r) => setTimeout(r, 1500)); // long enough to see it on a fast bulb
  }
  await driver.setState("idle");
  await driver.close();
}

async function start() {
  requireInstalled();
  const driver = loadDriver();
  const first = await readState().catch((e) => die(e.message));
  const light = new Light(driver, { log: (m) => console.error(`vibeaudio-light: ${m}`) });
  light.event(first.status);
  const stop = watch(light, { log: (m) => console.error(`vibeaudio-light: ${m}`) });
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
const cmds = { init, test, start };
if (!cmds[cmd]) {
  console.log(HELP);
  process.exit(cmd && cmd !== "--help" ? 1 : 0);
}
cmds[cmd](rest).catch((e) => die(e.message));
