"use strict";
const { COLORS, hs, flag, address } = require("../colors");

const PORT = 16021;

async function call(fetchFn, method, url, body) {
  const res = await fetchFn(url, { method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Nanoleaf answered ${res.status} for ${method} ${url.replace(/\/api\/v1\/[^/]+/, "/api/v1/<token>")}`);
  return res.status === 204 ? null : res.json().catch(() => null);
}

/** Nanoleaf's local HTTP API (port 16021): panels, Canvas, Shapes, Elements, Lines. */
function create({ host, token, brightness = 100 } = {}, fetchFn = globalThis.fetch) {
  return {
    async setState(state, level = brightness) {
      if (!host || !token) throw new Error("no Nanoleaf saved: run vibeaudio-light init --driver nanoleaf --host <ip>");
      const { h, s } = state === "idle" ? {} : hs(COLORS[state]);
      const body = state === "idle"
        ? { on: { value: false } }
        : { on: { value: true }, brightness: { value: level }, hue: { value: Math.round(h) % 360 }, sat: { value: Math.round(s * 100) } };
      await call(fetchFn, "PUT", `http://${host}:${PORT}/api/v1/${token}/state`, body);
    },
    close: async () => {}
  };
}

/** `init --driver nanoleaf --host <ip> [--token <t>]`: without a token, ask for one (hold power 5-7 s first). */
async function init(args, fetchFn = globalThis.fetch, { ui } = {}) {
  const host = flag(args, "--host") || (ui && await ui.ask("The panel's IP address (your router lists it)", { check: address }));
  if (!host) throw new Error("give --host <the panel's IP address>");
  let token = flag(args, "--token");
  if (!token) {
    if (ui) await ui.enter("Hold the panel's power button for 5 to 7 seconds, until the light flashes.");
    const r = await call(fetchFn, "POST", `http://${host}:${PORT}/api/v1/new`).catch((e) => {
      throw new Error(`${e.message}. Hold the power button 5-7 s until the light flashes, then run init again within 30 s`);
    });
    token = r && r.auth_token;
    if (!token) throw new Error("the panel gave no token");
  }
  return { host, token, brightness: Number(flag(args, "--brightness") || 100) };
}

module.exports = {
  create, init, platforms: ["darwin", "linux", "win32"], experimental: true,
  label: "Nanoleaf panels on Wi-Fi (Shapes, Canvas, Elements, Lines)",
  reach: "same LAN as the panel. Matter Wi-Fi Essentials may work (sources disagree); Thread-only Essentials do not."
};
