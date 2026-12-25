"use strict";
// Nanoleaf Essentials bulbs over Nanoleaf's own Bluetooth protocol (not HomeKit), firmware below 5.
// Ported from https://github.com/jorgediez/ha-nanoleaf-ble, whose docs/PROTOCOL.md describes it:
//
// MIT License. Copyright (c) 2026 Jorge Diez
// Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
// associated documentation files (the "Software"), to deal in the Software without restriction,
// including without limitation the rights to use, copy, modify, merge, publish, distribute,
// sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions: The above copyright notice and this
// permission notice shall be included in all copies or substantial portions of the Software.
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
// NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
// NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
// DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT
// OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
const crypto = require("crypto");
const { COLORS, hs, flag } = require("../colors");
const { find, NOTE } = require("./ble");

const SETUP = "6d2adfda9aea11eabb370242ac130002";
const COMMAND = "6d2adda09aea11eabb370242ac130002";
// Model -> is it a Matter one (binary salts, bare commands) or a HomeKit one (ASCII salts, CoAP).
const MODELS = { NL45: false, NL67: true, NL53: true, NL54: true, NL65: true, NL70: true };
const SALTS = {
  false: [Buffer.from("AES-NL-OPENAPI-KEY"), Buffer.from("AES-NL-OPENAPI-IV")],
  true: [Buffer.from("bca9e39738e2611c25d243c985d3c592ccbee330e077b89d7978f5fc785cb5e8", "hex"),
    Buffer.from("41e2e9eb5e5fa56e800e346d8c2b600742eb49839626faecdc37fb94a3a3c202", "hex")]
};

function loadNoble() {
  try { return require("@stoprocent/noble"); } catch (e) {
    throw new Error(e.code === "MODULE_NOT_FOUND" ? "the nanoleaf-ble driver needs a Bluetooth module: npm i -g @stoprocent/noble" : `@stoprocent/noble did not load: ${e.message}`);
  }
}

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const tlv = (type, value) => Buffer.concat([u16(type), u16(value.length), value]);

/** Manufacturer data (company ID first) -> { model, firmware, device }, or null when it is not Nanoleaf's. */
function parseAdvert(data) {
  if (!data || data.length < 21 || data.readUInt16LE(0) !== 0x080b) return null;
  return { model: data.toString("latin1", 2, 6), firmware: [...data.subarray(6, 9)], device: data.toString("hex", 13, 21) };
}

/** One AES-CTR keystream that requests and replies both consume, so they must strictly alternate. */
function keystream(shared, matter) {
  const [key, iv] = SALTS[matter].map((salt) => crypto.createHash("sha1").update(salt).update(shared).digest().subarray(0, 16));
  const cipher = crypto.createCipheriv("aes-128-ctr", key, iv);
  return (data) => cipher.update(data || Buffer.alloc(0)); // noble gives no data for an empty reply
}

/** [[endpoint, value?], ...] -> one request. `id` is CoAP's message id and token. */
function message(write, commands, matter, id = crypto.randomBytes(4)) {
  const body = Buffer.concat(commands.flatMap(([endpoint, value]) => [
    tlv(1, Buffer.from(endpoint)),
    ...(matter ? [tlv(4, Buffer.from([write ? 1 : 0]))] : []), // POST or GET
    ...(value ? [tlv(2, value)] : [])
  ]));
  if (matter) return body;
  return Buffer.concat([Buffer.from([0x42, write ? 3 : 1]), id, Buffer.from([0xb7]), Buffer.from("nlltpdu"), Buffer.from([0xff]), body]); // PUT or GET
}

/** Throws unless the bulb answered every command with success. */
function check(reply, matter, count) {
  let o = 0;
  if (!matter) {
    o = 4 + (reply[0] & 0x0f);
    if (reply[o++] !== 0xff) throw new Error("the bulb's reply made no sense");
  }
  for (; o + 4 <= reply.length; o += 4 + reply.readUInt16BE(o + 2)) {
    if (reply.readUInt16BE(o) !== 3) continue;
    if (reply[o + 4] !== 0) throw new Error(`the bulb refused a command (status ${reply[o + 4]})`);
    count--;
  }
  if (count) throw new Error("the bulb's reply made no sense");
}

const within = (promise, ms, what) => {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer from the bulb (${what})`)), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
};

async function hangUp(p) {
  if (p.state === "connecting") p.cancelConnect();
  else if (p.state !== "disconnected") await within(p.disconnectAsync(), 3000, "disconnect").catch(() => {});
}

/** Connect and authenticate with [2, token] or [3, setup code]. Hangs up again on any failure. */
async function open(p, type, secret, stepMs) {
  const { model, firmware } = parseAdvert(p.advertisement.manufacturerData);
  if (firmware[0] >= 5) throw new Error(`this bulb runs firmware ${firmware.join(".")}; the driver speaks only the protocol of firmware below 5`);
  const matter = MODELS[model];
  try {
    await within(p.connectAsync(), stepMs, "connect");
    const { characteristics } = await within(p.discoverSomeServicesAndCharacteristicsAsync([], [SETUP, COMMAND]), stepMs, "services");
    const exchange = async (uuid, data) => {
      const ch = characteristics.find((c) => c.uuid === uuid);
      if (!ch) throw new Error("the bulb has no Nanoleaf Bluetooth service");
      await within(ch.writeAsync(data, false), stepMs, "write");
      return within(ch.readAsync(), stepMs, "read");
    };
    const { privateKey, publicKey } = crypto.generateKeyPairSync("x25519");
    const theirs = await exchange(SETUP, Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url"));
    const peer = crypto.createPublicKey({ key: { kty: "OKP", crv: "X25519", x: theirs.subarray(0, 32).toString("base64url") }, format: "jwk" });
    const xor = keystream(crypto.diffieHellman({ privateKey, publicKey: peer }), matter);
    const request = async (write, commands) => check(xor(await exchange(COMMAND, xor(message(write, commands, matter)))), matter, commands.length);
    let reply;
    try {
      reply = xor(await exchange(SETUP, xor(Buffer.concat([Buffer.from([type, secret.length]), secret]))));
      // Some models answer a bad token like a good one, with nothing: a read shows which it was.
      if (type === 2) await request(false, [["lb/0/oo"]]);
    } catch (e) {
      throw new Error(type === 3
        ? `the bulb refused the setup code, or the link failed (${e.message})`
        : `the bulb did not accept the saved pairing, or the link failed (${e.message}). Only if it was reset: run init again`);
    }
    return { p, request, reply };
  } catch (e) {
    await hangUp(p);
    throw e;
  }
}

/** Every bulb this driver knows that advertises within `ms`. */
async function scan(noble, ms) {
  const found = new Map();
  const none = await find(noble, (p) => {
    const info = parseAdvert(p.advertisement && p.advertisement.manufacturerData);
    if (info && info.model in MODELS) found.set(info.device, { p, ...info });
    return false;
  }, ms, true).catch((e) => e);
  if (!found.size) throw none;
  return [...found.values()];
}

const shortId = (b) => b.device.slice(-4);

/** `nobleFn` and the time limits are injectable. An NL45 was heard after 1.8-9.9 s, so 10 s of scanning is too short. */
function create({ device, token, brightness = 100 } = {}, nobleFn = loadNoble, { scanMs = 30000, stepMs = 15000 } = {}) {
  let noble = null;
  let bulb = null;
  let link = null;
  let queue = Promise.resolve();
  const drop = async () => {
    const old = link;
    link = null;
    if (old) await hangUp(old.p);
  };
  const show = async (state, level = brightness) => {
    if (!device || !token) throw new Error("no bulb paired: run vibeaudio-light init --driver nanoleaf-ble --code <setup code>");
    const { h, s } = state === "idle" ? {} : hs(COLORS[state]);
    const commands = state === "idle" ? [["lb/0/oo", Buffer.from([0])]]
      : [["lb/0/hu", u16(Math.round(h))], ["lb/0/sa", u16(Math.round(s * 100))], ["lb/0/pb", u16(level)], ["lb/0/oo", Buffer.from([1])]];
    if (link && link.p.state !== "connected") await drop(); // it went while nothing changed
    // What we know may be stale (the computer slept): then look for the bulb and try once more.
    for (let known = !!bulb; ; known = false) {
      try {
        if (!link) {
          noble = noble || nobleFn();
          const mine = (p) => (parseAdvert(p.advertisement && p.advertisement.manufacturerData) || {}).device === device;
          bulb = bulb || await find(noble, mine, scanMs, true);
          link = await open(bulb, 2, Buffer.from(token, "hex"), stepMs);
        }
        await link.request(true, commands);
        break;
      } catch (e) {
        await drop();
        bulb = null;
        if (!known) throw e;
      }
    }
    if (state === "idle") await drop(); // free for the phone
  };
  // One at a time: the keystream is shared, and Light.close() asks for idle during a running change.
  const serial = (fn) => (queue = queue.then(fn, fn));
  return {
    fast: true, // about 110 ms a change on an open connection
    setState: (state, level) => serial(() => show(state, level)),
    close: () => serial(async () => {
      await drop();
      if (noble) noble.stop();
    })
  };
}

/** `--scan` lists bulbs in range; `--code <setup code> [--id <last 4>]` pairs one. */
async function init(args, nobleFn = loadNoble, { scanMs = 20000, stepMs = 15000, log = console.log, ui } = {}) {
  const digitsOf = (text) => (text || "").replace(/\D/g, "");
  let code = digitsOf(flag(args, "--code"));
  const brightness = Number(flag(args, "--brightness") || 100);
  if (!Number.isInteger(brightness) || brightness < 1 || brightness > 100) throw new Error("--brightness is a whole number from 1 to 100");
  if (!code && !ui && !args.includes("--scan")) throw new Error("run with --code <setup code>, the digits printed on the bulb beside the QR code (--scan lists bulbs in range)");
  if (ui) ui.say(NOTE);
  const noble = nobleFn();
  let done = !ui; // a stopped noble cannot scan again, so it stays up for the next try
  try {
    log(`Looking for bulbs for ${scanMs / 1000} s ...`);
    const all = await scan(noble, scanMs);
    const line = (b) => `${shortId(b)}  ${b.model}, firmware ${b.firmware.join(".")}, ${b.p.rssi} dBm`;
    const list = all.map(line).join("\n  ");
    if (args.includes("--scan")) throw new Error(`in range:\n  ${list}`);
    const id = flag(args, "--id");
    let picked = id ? all.filter((b) => b.device.endsWith(id.toLowerCase())) : all;
    if (ui && picked.length > 1) picked = [picked[await ui.choose("Which bulb?", picked.map(line))]];
    if (picked.length !== 1) throw new Error(`pick one bulb with --id:\n  ${list}`);
    const [{ p, model, device }] = picked;
    const digits = MODELS[model] ? 11 : 8;
    if (ui && !code) {
      ui.say(`Found ${line(picked[0])}. Pairing uses one of the bulb's few pairings, and only a factory reset of the bulb undoes it.`);
      code = digitsOf(await ui.ask(`Setup code, the ${digits} digits printed on the bulb beside the QR code`, { check: (a) => (digitsOf(a).length === digits ? null : `It has ${digits} digits.`) }));
    }
    if (code.length !== digits) throw new Error(`the setup code of an ${model} has ${digits} digits`);
    log(ui ? "Pairing ..." : "Pairing. Only a factory reset of the bulb can undo this, and the bulb takes a limited number of pairings.");
    const { reply } = await open(p, 3, Buffer.from(code), stepMs);
    // Nothing may fail from here on: the pairing is spent, and the token exists only here.
    await hangUp(p);
    if (reply.length === 1 && reply[0] === 0x86) throw new Error("the bulb takes no more pairings; only a factory reset frees them");
    if (!reply.length) throw new Error("the bulb refused the setup code");
    done = true;
    return { device, token: reply.toString("hex"), brightness };
  } finally {
    if (done) noble.stop();
  }
}

module.exports = {
  create, init, parseAdvert, keystream, message, u16,
  platforms: ["darwin", "linux", "win32"], experimental: true, bluetooth: true,
  label: "Nanoleaf Essentials bulb, over Bluetooth",
  reach: "Bluetooth range of the bulb, from this computer; no hub. Needs @stoprocent/noble and Bluetooth permission for the app that starts it. The setup code is not saved; the pairing token is."
};
