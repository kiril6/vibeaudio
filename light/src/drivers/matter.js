"use strict";
const { STATES } = require("../controller");

const { COLORS } = require("../colors");
const DEFAULTS = { url: "ws://127.0.0.1:5580/ws", endpoint: 1, brightness: 100, transition: 3 };
const TIMEOUT_MS = 10000;

/** "#RRGGBB" -> Matter hue and saturation, both 0-254. Brightness is set apart. */
function hueSat(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6;
  return { hue: Math.round(h * 254) % 255, saturation: Math.round((max ? d / max : 0) * 254) };
}

const level = (pct) => Math.max(1, Math.min(254, Math.round((pct * 254) / 100)));

/** One short-lived connection to the matter-server WebSocket API (Node 22+ has WebSocket built in). */
function connect(url, WS = globalThis.WebSocket) {
  if (!WS) return Promise.reject(new Error("the matter driver needs Node 22.13 or newer (built-in WebSocket)"));
  return new Promise((resolve, reject) => {
    const ws = new WS(url);
    const waiting = new Map();
    let n = 0;
    const timer = setTimeout(() => fail(new Error(`no answer from ${url}: is matter-server running?`)), TIMEOUT_MS);
    const fail = (e) => {
      clearTimeout(timer);
      for (const w of waiting.values()) w.reject(e);
      waiting.clear();
      reject(e);
      try { ws.close(); } catch (_) { /* already closed */ }
    };
    ws.onerror = () => fail(new Error(`cannot reach matter-server at ${url}: is it running?`));
    ws.onclose = () => fail(new Error("matter-server closed the connection"));
    ws.onmessage = (m) => {
      let j;
      try { j = JSON.parse(m.data); } catch (_) { return; }
      if (j.message_id === undefined) { // the unsolicited server_info is the "ready" signal
        clearTimeout(timer);
        return resolve({
          command: (command, args, ms = TIMEOUT_MS) =>
            new Promise((res, rej) => {
              const id = String(++n);
              const t = setTimeout(() => { waiting.delete(id); rej(new Error(`${command} timed out`)); }, ms);
              waiting.set(id, { resolve: (v) => (clearTimeout(t), res(v)), reject: (e) => (clearTimeout(t), rej(e)) });
              ws.send(JSON.stringify({ message_id: id, command, args }));
            }),
          close: () => { ws.onclose = null; ws.close(); }
        });
      }
      const w = waiting.get(j.message_id);
      if (!w) return;
      waiting.delete(j.message_id);
      "error_code" in j ? w.reject(new Error(j.details || `matter error ${j.error_code}`)) : w.resolve(j.result);
    };
  });
}

/** matter-server's `device_command`: one cluster command on the bulb. */
const cmd = (o, cluster_id, command_name, payload = {}) => ({
  node_id: o.node, endpoint_id: o.endpoint, cluster_id, command_name, payload
});

/** Matter colour lights through a local matter-server. `open` is injectable for the tests. */
function create(options, open = connect) {
  const o = { ...DEFAULTS, ...options };
  const t = { transitionTime: o.transition, optionsMask: {}, optionsOverride: {} };
  return {
    async setState(state, percent = o.brightness) {
      if (!Number.isInteger(o.node)) throw new Error("no Matter node saved: run vibeaudio-light init --driver matter");
      const c = await open(o.url);
      try {
        if (state === "idle") return void (await c.command("device_command", cmd(o, 6, "off")));
        await c.command("device_command", cmd(o, 8, "moveToLevelWithOnOff", { level: level(percent), ...t }));
        await c.command("device_command", cmd(o, 768, "moveToHueAndSaturation", { ...hueSat(COLORS[state]), ...t }));
      } finally {
        c.close();
      }
    },
    close: async () => {}
  };
}

/** `init --driver matter --code <sharing code> | --node <id>`: returns what to save. */
async function init(args, open = connect, { ui } = {}) {
  if (ui) {
    await ui.enter("Start matter-server (the README says how), and switch pairing mode on for the bulb in Apple Home to get a sharing code.");
    args = [...args, "--code", await ui.ask("Sharing code", { check: (a) => (a ? null : "Type the code Apple Home shows.") })];
  }
  const get = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
  const url = get("--url") || DEFAULTS.url;
  const num = (f, d) => (get(f) === undefined ? d : Number(get(f)));
  const c = await open(url);
  try {
    let node = num("--node");
    if (get("--code")) {
      const r = await c.command("commission_with_code", { code: get("--code").trim(), network_only: true }, 120000);
      node = typeof r === "number" ? r : r && (r.node_id ?? r.nodeId);
    }
    if (!Number.isInteger(node)) {
      const nodes = await c.command("get_nodes", { only_available: false });
      throw new Error(
        "give --code <sharing code> to commission the bulb, or --node <id> for one already known. Nodes: " +
          (nodes.map((n) => n.node_id).join(", ") || "none")
      );
    }
    return { url, node, endpoint: num("--endpoint", DEFAULTS.endpoint), brightness: num("--brightness", DEFAULTS.brightness) };
  } finally {
    c.close();
  }
}

module.exports = { create, init, connect, hueSat, level, COLORS, platforms: ["darwin", "linux", "win32"], experimental: true,
  label: "Matter light, through a matter-server you run",
  reach: "same LAN as the bulb (Wi-Fi, or Thread with a border router); matter-server must be running; Node 22.13+." };
