#!/usr/bin/env node
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { STATES, Light } = require("../src/controller");
const { readState, watch } = require("../src/watch");

const DRIVERS = { shortcuts: require("../src/drivers/shortcuts") };
const CONFIG = path.join(os.homedir(), ".vibeaudio", "light.json");
const HELP = `vibeaudio-light: show what your AI agents are doing on a smart bulb.

  vibeaudio-light init [--driver shortcuts]   choose a driver and check it works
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
  return DRIVERS[cfg.driver] ? DRIVERS[cfg.driver].create() : die(`unknown driver "${cfg.driver}". Run: vibeaudio-light init`);
}

async function init(args) {
  const i = args.indexOf("--driver");
  const id = i >= 0 ? args[i + 1] : "shortcuts";
  const mod = DRIVERS[id];
  if (!mod) die(`unknown driver "${id}" (have: ${Object.keys(DRIVERS).join(", ")})`);
  if (!mod.platforms.includes(process.platform)) die(`the ${id} driver runs on ${mod.platforms.join(", ")} only`);
  const missing = await mod.create().missing().catch((e) => die(`could not list shortcuts: ${e.message}`));
  if (missing.length) {
    die(`create these shortcuts in the Shortcuts app (Control Home action, one colour each), then run init again:\n  ${missing.join("\n  ")}`);
  }
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  fs.writeFileSync(CONFIG, JSON.stringify({ driver: id }, null, 2) + "\n");
  console.log(`Saved driver "${id}". Try: vibeaudio-light test`);
}

async function test() {
  const driver = loadDriver();
  for (const s of STATES) {
    const t = Date.now();
    process.stdout.write(`${s} ... `);
    await driver.setState(s);
    console.log(`${((Date.now() - t) / 1000).toFixed(1)}s`);
  }
  await driver.setState("idle");
  await driver.close();
}

async function start() {
  const driver = loadDriver();
  const first = await readState().catch((e) => die(e.message));
  const light = new Light(driver, { log: (m) => console.error(`vibeaudio-light: ${m}`) });
  light.event(first.status);
  const stop = watch(light, { log: (m) => console.error(`vibeaudio-light: ${m}`) });
  const quit = async () => {
    stop();
    await light.close();
    process.exit(0);
  };
  process.on("SIGINT", quit);
  process.on("SIGTERM", quit);
}

const [cmd, ...rest] = process.argv.slice(2);
const cmds = { init, test, start };
if (!cmds[cmd]) {
  console.log(HELP);
  process.exit(cmd && cmd !== "--help" ? 1 : 0);
}
cmds[cmd](rest).catch((e) => die(e.message));
