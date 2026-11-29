/**
 * Dub Techno Procedural Synth Engine
 * D minor chord stabs falling away into a long echo, over a muted pulse.
 */

const { SAMPLE_RATE, pick, rotate, makeRng, ornamentRng } = require("./generator");
const { track, invert } = require("./kit");

const VARIANTS = [
  { chords: [["D4", "F4", "A4"], ["D4", "F4", "A4", "C5"]], bass: "D3" },
  { chords: [["A3", "C4", "E4"], ["G3", "A#3", "D4"]], bass: "A2" },
  { chords: [["F3", "A3", "C4"], ["E3", "G3", "C4"]], bass: "F2" }
];
// Two 8th positions (of 16) where the stab lands.
const HITS = [[1, 7], [3, 10], [2, 11], [5, 13], [1, 9], [3, 8]];
const ECHOES = [[0.75, 1.0], [0.5, 0.75], [0.75, 1.5], [1.0, 0.75]];
const BASS = [[0, 3, 6], [0, 5], [1, 4, 7], [0, 6]];
const STAB_TONE = [[1, 1], [2, 0.4], [3, 0.2], [4, 0.08]];

// The grid starts after the 80 ms fade-in, or every loop's first kick is lost.
const LEAD = 0.12;
const BPM = 118;
const BEAT = 60 / BPM;
// Sixteen beats plus the loop overlap, as in house.
const DUBTECHNO_SECONDS = 16 * BEAT + 0.12;
// One loop starts this long after the last one did.
const PERIOD = 16 * BEAT;

/**
 * What the previous loop's tail may add at `t`. The two loops overlap for
 * 120 ms under their own 80 ms fades, so the carried copy comes up exactly as
 * the old one goes down: together they stay at one level.
 */
const carry = (t) => {
  if (t < 0.04) return 0;
  if (t >= 0.12) return 1;
  const out = Math.min(1, (0.12 - t) / 0.08);
  return (1 - out) / Math.min(1, t / 0.08);
};

function generateDubTechnoLoop(durationSec = DUBTECHNO_SECONDS, tier = 2, seed = 0, bar = 0) {
  const variant = rotate(makeRng(seed), VARIANTS, bar);
  const orn = ornamentRng(seed);
  const hits = pick(orn, HITS);
  const echo = pick(orn, ECHOES);
  // Rolls, not indexes: the carried bar has chords of its own size.
  const rolls = variant.chords.map(() => orn());
  const bass = pick(orn, BASS);
  const m = track(durationSec);

  // Stabs first, so the long echo takes them and not the pulse underneath.
  // The previous bar's stabs are played ahead of this loop's start and cut
  // away again, so what is left of their echo rings on across the seam.
  const stabs = track(PERIOD + durationSec + 0.01);
  const previous = rotate(makeRng(seed), VARIANTS, bar + VARIANTS.length - 1);
  // A whole number of samples, so a stab lands on the same sample whether
  // this render plays it as its own or as the carried one.
  const cut = Math.round(PERIOD * SAMPLE_RATE);
  for (const [offset, chords] of [[0, previous.chords], [cut / SAMPLE_RATE, variant.chords]]) {
    for (let half = 0; half < 4; half++) {
      const which = half % 2;
      for (const hit of hits) {
        const at = LEAD + half * 4 * BEAT + hit * BEAT / 2;
        // One rule for both passes, off the grid and not the render's length,
        // or the carried bar rings with stabs the last loop never played.
        if (at > PERIOD - 0.18) continue;
        invert(chords[which], Math.floor(rolls[which] * chords[which].length)).forEach((n, i) =>
          stabs.note(n, offset + at, 0.8, 0.07, { pan: 0.4 + 0.08 * i, partials: STAB_TONE, decay: 5, attack: 0.012 }));
      }
    }
  }
  stabs.echo(BEAT * echo[0], BEAT * echo[1], 0.45);
  // No stab of this loop lands inside the overlap, so ramping its first
  // 120 ms ramps the carried tail only.
  for (let i = 0; i < m.length; i++) {
    const g = carry(i / SAMPLE_RATE);
    m.left[i] = stabs.left[cut + i] * g;
    m.right[i] = stabs.right[cut + i] * g;
  }

  for (let eighth = 0; tier >= 2 && eighth * BEAT / 2 < durationSec - 0.3; eighth++) {
    const at = LEAD + eighth * BEAT / 2;
    if (eighth % 2 === 0) {
      m.note(52, at, 0.25, 0.15, { partials: [[1, 1], [3, 0.35], [5, 0.12]], decay: 12, bend: (t) => 1 + 1.6 * Math.exp(-t * 40) });
      m.note(1300, at, 0.012, 0.025, { decay: 300, attack: 0.001, release: 0.004 });
    }
    if (bass.includes(eighth % 8)) m.note(variant.bass, at, BEAT * 0.6, 0.09, { partials: [[1, 1], [2, 0.35]], decay: 2.5, attack: 0.012 });
    if (tier >= 3 && eighth % 2 === 1) {
      m.note(2600, at, 0.04, 0.02, { decay: 120, attack: 0.001, pan: eighth % 4 === 1 ? 0.3 : 0.7 });
      m.note(variant.chords[0][variant.chords[0].length - 1], at + BEAT / 4, 0.18, 0.025, { partials: STAB_TONE, decay: 16 });
    }
  }
  return m.wav({ 1: 2.05, 2: 1.55, 3: 1.7 }[tier] || 1.55);
}

module.exports = { generateDubTechnoLoop, DUBTECHNO_SECONDS };
