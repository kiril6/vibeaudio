/**
 * Ocean Procedural Synth Engine
 * One wave per loop: a low body of water swells, breaks into foam made of many
 * tiny bubbles, and drains. No notes, no rhythm, no melody.
 *
 * The swell is exactly one cycle per loop (plus an exact second harmonic at
 * tier 2+), so it lines up at the boundary and the loop reads as one
 * continuous tide. Tiers add weight and foam, never a beat.
 */

const { SAMPLE_RATE, makeRng, rotate, ornamentRng } = require("./generator");
const { biquad, pink, splash, finishAt } = require("./kit");

// The seed picks the sea, not a tune: how dark the water is, how deep the
// swell runs, how sharply it breaks and how much it foams.
const OCEAN_VARIANTS = [
  { lp: 420, depth: 0.85, shape: 1.8, foam: 1.0, label: "slow swell" },
  { lp: 650, depth: 0.75, shape: 1.4, foam: 1.5, label: "shore" },
  { lp: 300, depth: 0.92, shape: 2.2, foam: 0.6, label: "deep water" }
];

const BUBBLES = { 1: 0.35, 2: 0.65, 3: 1.0 };
const WASH = { 1: 0.035, 2: 0.06, 3: 0.09 };
const LEVEL = { 1: 0.08, 2: 0.095, 3: 0.11 };
const onePole = (hz) => 1 - Math.exp((-2 * Math.PI * hz) / SAMPLE_RATE);

function generateOceanLoop(durationSec = 8.0, tier = 2, seed = 0, bar = 0) {
  // Drawn before any tier gating, so gating a layer can't shift these.
  const orn = ornamentRng(seed);
  const variant = rotate(orn, OCEAN_VARIANTS, bar);
  const chopPhase = orn();
  const widthShift = 0.05 + orn() * 0.06;

  const length = Math.floor(SAMPLE_RATE * durationSec);
  const out = [new Float64Array(length), new Float64Array(length)];

  // One swell cycle per loop; the right ear trails the left for width.
  const swell = (cycles) => {
    let s = variant.depth * Math.pow(0.5 - 0.5 * Math.cos(2 * Math.PI * cycles), variant.shape) + (1 - variant.depth);
    // Tier 2+: a second, shorter swell rides on the first.
    if (tier >= 2) s += 0.18 * (0.5 - 0.5 * Math.cos(4 * Math.PI * cycles + chopPhase * 2 * Math.PI));
    return s;
  };

  for (let c = 0; c < 2; c++) {
    // Noise streams are consumed identically at every tier.
    const body = pink(makeRng((seed ^ 0x7f4a7c15) + c));
    const washNoise = pink(makeRng((seed ^ 0x1b873593) + c));
    const rumbleCut = biquad("hp", 60);
    const washLow = biquad("hp", 700);
    const washHigh = biquad("lp", 2600);
    const wash = (WASH[tier] || WASH[2]) * variant.foam;
    let lpA = 0, lpB = 0;
    for (let i = 0; i < length; i++) {
      const at = i / length - c * widthShift;
      const env = swell(at);
      // The water opens up as the swell builds: louder and brighter together.
      const k = onePole(variant.lp * (0.4 + 0.9 * env));
      lpA += k * (body() - lpA);
      lpB += k * (lpA - lpB);
      // The foam follows the crest rather than sitting on it.
      const breaking = swell(at - 0.07);
      out[c][i] = rumbleCut(lpB) * env + washHigh(washLow(washNoise())) * wash * breaking ** 3;
    }
  }

  // Bubbles: drawn as one pool, thickest just after the crest. A tier only
  // chooses how many to play.
  const r = ornamentRng(seed ^ 0x2545f491);
  const share = BUBBLES[tier] || BUBBLES[2];
  const count = Math.round(260 * variant.foam * durationSec);
  for (let n = 0; n < count; n++) {
    const where = r(), hz = 900 + 2600 * r() * r(), amp = 0.004 + 0.022 * r() ** 4;
    const pan = r(), noise = Math.floor(r() * 1e9), keep = r(), chance = r();
    if (keep >= share || chance > swell(where - 0.07) ** 4) continue;
    splash(out, Math.floor(where * length), makeRng(noise), hz, 2, 0.001 + 0.002 * amp * 40, amp, pan);
  }

  return finishAt(out, LEVEL[tier] || LEVEL[2]);
}

module.exports = { generateOceanLoop };
