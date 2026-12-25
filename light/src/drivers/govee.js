"use strict";
const dgram = require("dgram");
const { COLORS, rgb, flag } = require("../colors");

const CONTROL_PORT = 4003; // device
const SCAN = { group: "239.255.255.250", port: 4001, reply: 4002 };

const send = (ip, port, msg) =>
  new Promise((resolve, reject) => {
    const sock = dgram.createSocket("udp4");
    sock.send(JSON.stringify({ msg }), port, ip, (e) => { sock.close(); e ? reject(e) : resolve(); });
  });

/** Govee's LAN API: UDP JSON, no reply to control commands. LAN control must be on in the Govee app. */
function create({ ip, port = CONTROL_PORT, brightness = 100 } = {}) {
  return {
    async setState(state, level = brightness) {
      if (!ip) throw new Error("no Govee device saved: run vibeaudio-light init --driver govee");
      if (state === "idle") return send(ip, port, { cmd: "turn", data: { value: 0 } });
      const [r, g, b] = rgb(COLORS[state]);
      await send(ip, port, { cmd: "turn", data: { value: 1 } });
      await send(ip, port, { cmd: "brightness", data: { value: level } });
      await send(ip, port, { cmd: "colorwc", data: { color: { r, g, b }, colorTemInKelvin: 0 } });
    },
    close: async () => {}
  };
}

/** Devices that answer a multicast scan within `ms`: [{ip, sku}]. */
function scan(ms = 3000, target = SCAN) {
  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
    const found = new Map();
    sock.on("error", (e) => { sock.close(); reject(e); });
    sock.on("message", (m) => {
      try {
        const d = JSON.parse(m).msg.data;
        if (d.ip) found.set(d.ip, { ip: d.ip, sku: d.sku });
      } catch (_) { /* not ours */ }
    });
    sock.bind(target.reply, () => {
      sock.send(JSON.stringify({ msg: { cmd: "scan", data: { account_topic: "reserve" } } }), target.port, target.group);
      setTimeout(() => { sock.close(); resolve([...found.values()]); }, ms);
    });
  });
}

/** `init --driver govee [--ip <ip>]`: without an ip, scan the LAN. */
async function init(args, scanFn = scan, { ui } = {}) {
  let ip = flag(args, "--ip");
  if (!ip) {
    if (ui) await ui.enter("Switch LAN control on for the light in the Govee app.");
    let devices = await scanFn();
    if (ui && devices.length > 1) devices = [devices[await ui.choose("Which light?", devices.map((d) => `${d.sku} at ${d.ip}`))]];
    if (devices.length !== 1) {
      throw new Error(devices.length
        ? `found ${devices.map((d) => `${d.ip} (${d.sku})`).join(", ")}: pick one with --ip`
        : "no Govee device answered. Switch LAN control on for it in the Govee app, or give --ip");
    }
    ip = devices[0].ip;
  }
  return { ip, brightness: Number(flag(args, "--brightness") || 100) };
}

module.exports = {
  create, init, scan, platforms: ["darwin", "linux", "win32"], experimental: true,
  label: "Govee light on your network",
  reach: "same LAN as the light, with LAN control switched on for it in the Govee app (lights only)."
};
