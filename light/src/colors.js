"use strict";

// One colour per lit state, shared by every driver that sets a colour itself
// (shortcuts leaves it to the user's shortcut); idle turns the bulb off.
// Blue is busy, orange is your turn, red is trouble, green is done.
const COLORS = { working: "#0096FF", waiting: "#FF7A00", stuck: "#DC2626", done: "#00C83C", failed: "#9333EA" };

// What each one means, for people.
const MEANING = {
  working: ["blue", "an agent is working (half brightness)"],
  waiting: ["orange", "an agent needs you (pulses after a minute *)"],
  stuck: ["red", "an agent keeps failing at the same thing"],
  done: ["green", "all finished (half brightness, up to 15 minutes)"],
  failed: ["violet", "the last turn failed (up to 15 minutes)"],
  idle: ["off", "nothing is running"]
};
const legend = () => `What the colours mean:
${Object.values(MEANING).map(([name, text]) => `  ${name.padEnd(8)}${text}`).join("\n")}
  * nanoleaf-ble only, as are the 3 s flashes: one of several agents finished
    (green, violet if it failed), and vibe --announce. With shortcuts and
    homekit-switch you choose the colours yourself, in Apple's apps.`;

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** "#RRGGBB" -> hue 0-360, saturation 0-1. Brightness is each driver's own setting. */
function hs(hex) {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  return { h, s: max ? d / max : 0 };
}

/** For a question that wants a host or an IP address. */
const address = (a) => (/^[\w.:-]+$/.test(a) ? null : "Type an address like 192.168.1.20.");

/** Option value from `--flag value`, or undefined. */
const flag = (args, f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };

module.exports = { COLORS, MEANING, legend, address, rgb, hs, flag };
