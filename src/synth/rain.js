/**
 * Rain Procedural Synth Engine
 * Soft rain on a roof, heard from indoors: a faint warm bed, and on top of it
 * the drops themselves, hundreds of short splashes and a few round drips in a
 * small room. No notes, no rhythm, no melody.
 *
 * The first version was a loud band of white noise with a few beeps on it and
 * was heard as white noise. The drops carry the sound now, not the bed.
 *
 * Tiers add drops and weight, never a pulse.
 */

const { SAMPLE_RATE, makeRng, rotate, ornamentRng } = require("./generator");
const { biquad, pink, splash, finishAt } = require("./kit");

// The seed picks the shelter, not a tune. `splashes` and `drips` are per second.
const RAIN_VARIANTS = [
  { hp: 120, lp: 1400, splashes: 260, drips: 9, pitch: [220, 720], label: "roof" },
  { hp: 100, lp: 1100, splashes: 170, drips: 15, pitch: [180, 560], label: "eaves" },
  { hp: 180, lp: 2000, splashes: 380, drips: 6, pitch: [300, 900], label: "downpour" }
];

const DENSITY = { 1: 0.45, 2: 0.7, 3: 1.0 };
const BED = { 1: 0.055, 2: 0.07, 3: 0.09 };
const LEVEL = { 1: 0.075, 2: 0.09, 3: 0.108 };

function generateRainLoop(durationSec = 7.0, tier = 2, seed = 0, bar = 0) {
  const variant = rotate(ornamentRng(seed), RAIN_VARIANTS, bar);
  const length = Math.floor(SAMPLE_RATE * durationSec);
  const out = [new Float64Array(length), new Float64Array(length)];

  // 1. Bed, drawn identically at every tier.
  for (let c = 0; c < 2; c++) {
    const src = pink(makeRng((seed ^ 0x51ed270b) + c));
    const hp = biquad("hp", variant.hp);
    const lp = biquad("lp", variant.lp);
    const gain = BED[tier] || BED[2];
    for (let i = 0; i < length; i++) out[c][i] = lp(hp(src())) * gain;
  }

  // 2. Drops. The whole pool is drawn up front and a tier only chooses how much
  //    of it to play, so tier 1 is tier 3's shower with drops left out. Each
  //    splash has a noise seed of its own for the same reason.
  const r = ornamentRng(seed ^ 0x2545f491);
  const share = DENSITY[tier] || DENSITY[2];
  const splashes = Array.from({ length: Math.round(variant.splashes * durationSec) }, () => ({
    at: Math.floor(r() * length),
    hz: 500 + 2200 * r() * r(),
    decay: 0.0015 + 0.003 * r(),
    amp: 0.01 + 0.08 * r() ** 4,
    pan: r(),
    noise: Math.floor(r() * 1e9),
    keep: r()
  }));
  for (const d of splashes) {
    if (d.keep < share) splash(out, d.at, makeRng(d.noise), d.hz, 2.5, d.decay, d.amp, d.pan);
  }

  const drips = Array.from({ length: Math.round(variant.drips * durationSec) }, () => ({
    at: Math.floor(r() * length),
    hz: variant.pitch[0] + (variant.pitch[1] - variant.pitch[0]) * r(),
    amp: 0.03 + 0.09 * r() * r(),
    pan: r(),
    noise: Math.floor(r() * 1e9),
    keep: r()
  }));
  const dripLen = Math.floor(0.072 * SAMPLE_RATE);
  for (const d of drips) {
    if (d.keep >= share) continue;
    for (let j = 0; j < dripLen && d.at + j < length; j++) {
      const t = j / SAMPLE_RATE;
      const v = Math.sin(2 * Math.PI * d.hz * t) * Math.exp(-t / 0.012) * Math.min(1, j / 20) * (1 - j / dripLen) * d.amp;
      out[0][d.at + j] += v * (1 - d.pan) * 2;
      out[1][d.at + j] += v * d.pan * 2;
    }
    splash(out, d.at, makeRng(d.noise), d.hz * 4, 1.2, 0.002, d.amp * 0.6, d.pan);
  }

  // 3. A few short cross-fed echoes put the drops in a room.
  for (const [ms, g] of [[23, 0.16], [41, 0.11], [67, 0.08], [97, 0.056]]) {
    const delay = Math.floor((ms / 1000) * SAMPLE_RATE);
    for (let i = length - 1; i >= delay; i--) {
      const l = out[1][i - delay] * g;
      const rr = out[0][i - delay] * g;
      out[0][i] += l;
      out[1][i] += rr;
    }
  }

  return finishAt(out, LEVEL[tier] || LEVEL[2]);
}

module.exports = { generateRainLoop };
