"use strict";
const os = require("os");
const path = require("path");
const { STATES } = require("../controller");
const { flag } = require("../colors");

const DEFAULTS = {
  pin: "031-45-154",
  username: "CC:22:3D:E3:CE:F6",
  port: 47129,
  dir: path.join(os.homedir(), ".vibeaudio", "homekit")
};

function loadHap() {
  try { return require("hap-nodejs"); } catch (_) {
    throw new Error("the homekit-switch driver needs hap-nodejs: npm i -g hap-nodejs");
  }
}

/**
 * One virtual HomeKit switch per state; exactly one is on. The user adds a Home
 * automation per switch ("when VibeAudio waiting turns on, set the bulb orange"),
 * which is how a bulb only a hub can reach takes part. The accessory is
 * published while the process runs, so it must be the one that stays up (`start`).
 */
function create(options = {}, hapFn = loadHap) {
  const o = { ...DEFAULTS, ...options };
  let accessory = null;
  let switches = null;

  function publish() {
    const hap = hapFn();
    hap.HAPStorage.setCustomStoragePath(o.dir);
    accessory = new hap.Accessory("VibeAudio Light", hap.uuid.generate("vibeaudio-light"));
    switches = {};
    for (const state of STATES) {
      const svc = accessory.addService(hap.Service.Switch, `VibeAudio ${state}`, state);
      svc.getCharacteristic(hap.Characteristic.On).onSet(() => {}); // state is ours; a tap in Home is ignored
      switches[state] = { svc, On: hap.Characteristic.On };
    }
    accessory.publish({ username: o.username, pincode: o.pin, port: o.port, category: hap.Categories.SWITCH });
  }

  return {
    async setState(state) {
      if (!accessory) publish();
      for (const s of STATES) switches[s].svc.updateCharacteristic(switches[s].On, s === state);
    },
    async close() {
      if (accessory) await accessory.unpublish();
      accessory = null;
    }
  };
}

/** `init --driver homekit-switch`: nothing to probe; says how to pair. */
async function init(args, hapFn = loadHap, { ui } = {}) {
  if (ui) hapFn(); // say now what is missing, not at the first `start`
  const o = { ...DEFAULTS };
  if (flag(args, "--port")) o.port = Number(flag(args, "--port"));
  console.log(`Run \`vibeaudio-light start\` (or \`test\`), then in the Home app: Add Accessory > More options > "VibeAudio Light", PIN ${o.pin}.`);
  console.log("Then add one automation per switch (VibeAudio waiting turns on -> set the bulb orange, and so on).");
  return { port: o.port };
}

module.exports = {
  create, init, platforms: ["darwin", "linux", "win32"], experimental: true, brightness: false, pairLater: true,
  label: "Anything a home hub reaches, through virtual switches in Apple Home",
  reach: "the Mac and your Home hub on the same network; the process must keep running (start), and you build the colour automations in Home."
};
