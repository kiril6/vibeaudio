"use strict";
const { COLORS, rgb, flag } = require("../colors");

// Unencrypted BLE strips and bulbs with a documented one-characteristic protocol.
// elk: ELK-BLEDOM (bytes as in github.com/vhsw/elkbledom). triones: Triones / HappyLighting.
const KINDS = {
  elk: {
    chars: ["fff3", "ffe1"],
    on: [0x7e, 0x00, 0x04, 0xf0, 0x00, 0x01, 0xff, 0x00, 0xef],
    off: [0x7e, 0x00, 0x04, 0x00, 0x00, 0x00, 0xff, 0x00, 0xef],
    color: (r, g, b) => [0x7e, 0x00, 0x05, 0x03, r, g, b, 0x00, 0xef]
  },
  triones: {
    chars: ["ffd9"],
    on: [0xcc, 0x23, 0x33],
    off: [0xcc, 0x24, 0x33],
    color: (r, g, b) => [0x56, r, g, b, 0x00, 0xf0, 0xaa]
  }
};

// macOS ends such a process without a word, so this has to be said before it can happen.
const NOTE = process.platform === "darwin"
  ? "This uses Bluetooth. If macOS asks, allow it for your terminal. If this ends here without a message, your terminal app may not use Bluetooth: run it from another one."
  : "This uses Bluetooth.";

function loadNoble() {
  for (const name of ["@abandonware/noble", "@stoprocent/noble"]) {
    try { return require(name); } catch (_) { /* try the next */ }
  }
  throw new Error("the ble driver needs the native module noble: npm i -g @abandonware/noble (or @stoprocent/noble)");
}

/** Scan for `ms`, resolving with the first peripheral `want` accepts (or all seen, when want is omitted). `repeats` reports a bulb again when it advertises more. */
async function find(noble, want, ms = 10000, repeats = false) {
  if (noble.state !== "poweredOn") {
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error("Bluetooth is not powered on (or not permitted for this process)")), 10000);
      noble.on("stateChange", (s) => { if (s === "poweredOn") { clearTimeout(t); res(); } });
    });
  }
  const seen = new Map();
  return new Promise((resolve, reject) => {
    const done = () => {
      noble.removeListener("discover", onDiscover);
      noble.stopScanningAsync().catch(() => {});
      want ? reject(new Error("bulb not found: is it on, and in range?")) : resolve([...seen.values()]);
    };
    const timer = setTimeout(done, ms);
    function onDiscover(p) {
      seen.set(p.id, p);
      if (want && want(p)) {
        clearTimeout(timer);
        noble.removeListener("discover", onDiscover);
        noble.stopScanningAsync().catch(() => {});
        resolve(p);
      }
    }
    noble.on("discover", onDiscover);
    noble.startScanningAsync([], repeats).catch(reject);
  });
}

/** ELK-BLEDOM and Triones over Bluetooth LE. `nobleFn` is injectable. */
function create({ kind = "elk", id, brightness = 100 } = {}, nobleFn = loadNoble) {
  return {
    async setState(state, level = brightness) {
      const k = KINDS[kind];
      if (!k) throw new Error(`unknown ble kind "${kind}" (have: ${Object.keys(KINDS).join(", ")})`);
      if (!id) throw new Error("no bulb saved: run vibeaudio-light init --driver ble --scan");
      const noble = nobleFn();
      const p = await find(noble, (x) => x.id === id || x.address === id);
      await p.connectAsync();
      try {
        const { characteristics } = await p.discoverSomeServicesAndCharacteristicsAsync([], k.chars);
        const ch = characteristics.find((c) => k.chars.includes(c.uuid));
        if (!ch) throw new Error(`no ${k.chars.join("/")} characteristic: this clone may use another protocol`);
        const write = (bytes) => ch.writeAsync(Buffer.from(bytes), true);
        if (state === "idle") return await write(k.off);
        const [r, g, b] = rgb(COLORS[state]).map((v) => Math.round((v * level) / 100));
        await write(k.on);
        await write(k.color(r, g, b));
      } finally {
        await p.disconnectAsync().catch(() => {});
      }
    },
    close: async () => {}
  };
}

/** `init --driver ble --scan` lists what is in range; `--id <id> [--kind elk|triones]` saves one. */
async function init(args, nobleFn = loadNoble, { ui, scanMs = 8000 } = {}) {
  if (ui) {
    ui.say(NOTE);
    const noble = nobleFn();
    ui.say(`Looking for lights for ${scanMs / 1000} s ...`);
    const all = await find(noble, null, scanMs);
    // The strongest nine: the light is the thing nearby, and an office has dozens.
    const named = all.filter((p) => p.advertisement && p.advertisement.localName).sort((a, b) => b.rssi - a.rssi).slice(0, 9);
    if (!named.length) throw new Error("no light found: is it on, in range, and not connected to its app?");
    const p = named[await ui.choose("Which one is your light?", named.map((x) => `${x.advertisement.localName}  ${x.id}`))];
    const kinds = Object.keys(KINDS);
    const kind = kinds[await ui.choose("Which kind is it? (If one shows no colours, run init again and pick the other.)", ["ELK-BLEDOM", "Triones or HappyLighting"])];
    if (noble.stop) noble.stop(); // only now: a stopped one cannot scan again
    return init(["--id", p.id, "--kind", kind, ...args]);
  }
  if (args.includes("--scan")) {
    const list = await find(nobleFn(), null, 8000);
    throw new Error(list.length
      ? "in range (pick one with --id):\n  " + list.map((p) => `${p.id}  ${p.advertisement && p.advertisement.localName || "(no name)"}`).join("\n  ")
      : "nothing in range");
  }
  const id = flag(args, "--id");
  if (!id) throw new Error("run with --scan to list bulbs, then --id <id> [--kind elk|triones]");
  const kind = flag(args, "--kind") || "elk";
  if (!KINDS[kind]) throw new Error(`unknown --kind "${kind}" (have: ${Object.keys(KINDS).join(", ")})`);
  return { kind, id, brightness: Number(flag(args, "--brightness") || 100) };
}

module.exports = {
  create, init, find, KINDS, NOTE, platforms: ["darwin", "linux", "win32"], experimental: true, bluetooth: true,
  label: "Bluetooth LED strip or bulb (ELK-BLEDOM, Triones, HappyLighting)",
  reach: "Bluetooth range of the bulb; needs the native `noble` module and Bluetooth permission for the process. Each clone needs its own test."
};
