"use strict";
const { COLORS, hs, flag, address } = require("../colors");

async function call(fetchFn, method, url, body) {
  const res = await fetchFn(url, { method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Hue Bridge answered ${res.status}`);
  return res.json();
}

/** Philips Hue through the Bridge's local HTTP API (v1). `light` omitted = every light (group 0). */
function create({ bridge, user, light, brightness = 100 } = {}, fetchFn = globalThis.fetch) {
  return {
    async setState(state, level = brightness) {
      if (!bridge || !user) throw new Error("no Hue Bridge saved: run vibeaudio-light init --driver hue --bridge <ip>");
      const target = light ? `lights/${light}/state` : "groups/0/action";
      let body = { on: false };
      if (state !== "idle") {
        const { h, s } = hs(COLORS[state]);
        body = { on: true, hue: Math.round((h / 360) * 65535) % 65536, sat: Math.round(s * 254), bri: Math.max(1, Math.round((level * 254) / 100)) };
      }
      const r = await call(fetchFn, "PUT", `http://${bridge}/api/${user}/${target}`, body);
      const err = Array.isArray(r) && r.find((x) => x.error);
      if (err) throw new Error(`Hue Bridge: ${err.error.description}`);
    },
    close: async () => {}
  };
}

/** `init --driver hue --bridge <ip> [--user <u>] [--light <id>]`: without a user, press the Bridge's link button first. */
async function init(args, fetchFn = globalThis.fetch, { ui } = {}) {
  const bridge = flag(args, "--bridge") || (ui && await ui.ask("The Bridge's IP address (your router lists it)", { check: address }));
  if (!bridge) throw new Error("give --bridge <the Bridge's IP address>");
  let user = flag(args, "--user");
  if (!user) {
    if (ui) await ui.enter("Press the round button on the Bridge.");
    const r = await call(fetchFn, "POST", `http://${bridge}/api`, { devicetype: "vibeaudio-light" });
    const first = r && r[0];
    if (first && first.error) {
      throw new Error(first.error.type === 101 ? "press the round link button on the Bridge, then run init again within 30 s" : `Hue Bridge: ${first.error.description}`);
    }
    user = first && first.success && first.success.username;
    if (!user) throw new Error("the Bridge gave no user");
  }
  const out = { bridge, user, brightness: Number(flag(args, "--brightness") || 100) };
  if (flag(args, "--light")) out.light = flag(args, "--light");
  return out;
}

module.exports = {
  create, init, platforms: ["darwin", "linux", "win32"], experimental: true,
  label: "Philips Hue, with a Hue Bridge",
  reach: "same LAN as the Hue Bridge (the Bridge's own local HTTP API; plain http, so keep it off untrusted networks)."
};
