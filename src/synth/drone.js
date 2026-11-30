/**
 * Deep Drone Procedural Synth Engine
 * A held chord of slightly detuned sines. No notes, no rhythm, no melody, and
 * no noise: it had a noise bed, which was heard as white noise.
 *
 * Every other genre plays something. This one deliberately doesn't: it exists
 * for people who find any melodic line distracting, where the goal is a floor
 * of sound to rest on rather than music to listen past.
 */

const {
  SAMPLE_RATE,
  noteToFreq,
  sine,
  rotate,
  ornamentRng
} = require("./generator");
const { finishAt } = require("./kit");

// A drone has no progression to clash with, so the seed picks its colour
// rather than its harmony: a root and the interval stacked above it.
//
// The roots sat at D1/A1/E1 (37-55 Hz), below what laptop speakers play. Two
// octaves up, chosen by ear over keeping the root and adding overtones.
const DRONE_VARIANTS = [
  { root: "D3", partial: 1.5, label: "deep fifth" },   // D + A
  { root: "A3", partial: 1.5, label: "dark fifth" },   // A + E
  { root: "E3", partial: 1.335, label: "open fourth" } // E + A
];

function generateDroneLoop(durationSec = 7.0, tier = 2, seed = 0, bar = 0) {
  // Drawn before any tier gating, so gating a layer can't shift these.
  const orn = ornamentRng(seed);
  const variant = rotate(orn, DRONE_VARIANTS, bar);
  const detune = 0.0015 + orn() * 0.0015;
  const phases = [orn(), orn(), orn(), orn()];

  const length = Math.floor(SAMPLE_RATE * durationSec);
  const out = [new Float64Array(length), new Float64Array(length)];
  const rootHz = noteToFreq(variant.root);

  // [frequency ratio, level, phase, lowest tier]. Each is one held voice with a
  // quieter neighbour a little off pitch: the slow beating between them is what
  // keeps a held note from sounding like a test tone. Never equal levels, or
  // the pair cancels to silence once per beat.
  const voices = [
    [1, 1, phases[0], 1],
    [2, 0.22, phases[1], 1],
    [3, 0.06, phases[2], 1],
    [variant.partial, 0.5, phases[3], 2],
    [4, 0.07, phases[1] + 0.5, 3],
    [6, 0.035, phases[2] + 0.5, 3]
  ];
  for (const [ratio, level, phase, from] of voices) {
    if (tier < from) continue;
    const hz = rootHz * ratio;
    for (let c = 0; c < 2; c++) {
      // The two ears lean opposite ways, which is the width.
      const side = c ? -1 : 1;
      for (let i = 0; i < length; i++) {
        const t = i / SAMPLE_RATE;
        out[c][i] += level * (sine(hz * (1 - side * detune * 0.3) * t + phase) +
          0.22 * sine(hz * (1 + side * detune) * t + phase + 0.25));
      }
    }
  }

  return finishAt(out, { 1: 0.065, 2: 0.082, 3: 0.1 }[tier] || 0.082);
}

module.exports = { generateDroneLoop, DRONE_VARIANTS };
