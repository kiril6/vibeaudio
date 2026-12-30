/**
 * New Year Procedural Synth Engine
 * "Auld Lang Syne" (traditional, public domain) on a music box in C major,
 * then a soft house beat under it, then stabs and sparkles.
 */

const { SAMPLE_RATE, pick, ornamentRng } = require("./generator");
const { track } = require("./kit");

// Three different lines of the song, sixteen beats each. Each ends on the
// pickup to the next, so a piece sings them in order and round again.
const LINES = [
  { // Should auld acquaintance be forgot, and never brought to mind?
    tune: [[0, "C5"], [1.5, "C5"], [2, "C5"], [3, "E5"], [4, "D5"], [5.5, "C5"], [6, "D5"], [7, "E5"], [8, "C5"], [9.5, "C5"], [10, "E5"], [11, "G5"], [12, "A5"], [15, "A5"]],
    chords: ["C", "C", "G", "G", "C", "C", "F", "F"]
  },
  { // auld acquaintance be forgot, and days of auld lang syne.
    tune: [[0, "G5"], [1.5, "E5"], [2, "E5"], [3, "C5"], [4, "D5"], [5.5, "C5"], [6, "D5"], [7, "E5"], [8, "C5"], [9.5, "A4"], [10, "A4"], [11, "G4"], [12, "C5"], [15, "A5"]],
    chords: ["C", "C", "G", "G", "F", "G", "C", "C"]
  },
  { // For auld lang syne, my dear, for auld lang syne.
    tune: [[0, "G5"], [1.5, "E5"], [2, "E5"], [3, "C5"], [4, "D5"], [5.5, "C5"], [6, "D5"], [7, "A5"], [8, "G5"], [9.5, "E5"], [10, "E5"], [11, "G5"], [12, "A5"], [15, "G4"]],
    chords: ["C", "C", "G", "G", "C", "C", "F", "G"]
  }
];
// Each chord three ways, all kept under the tune.
const VOICINGS = {
  C: [["C4", "E4", "G4"], ["G3", "C4", "E4"], ["E3", "G3", "C4"]],
  G: [["B3", "D4", "G4"], ["G3", "B3", "D4"], ["D4", "G4", "B4"]],
  F: [["C4", "F4", "A4"], ["A3", "C4", "F4"], ["F3", "A3", "C4"]]
};
const ROOTS = { C: "C3", G: "G2", F: "F2" };
// Which chord note each of a bar's eight 8ths plays under the tune (-1 rests).
const FIGURES = [
  [0, -1, 2, -1, 1, -1, 2, -1],
  [0, -1, 1, -1, 2, -1, 1, -1],
  [0, -1, 1, 2, -1, 1, 2, -1],
  [0, -1, 2, -1, 1, 2, -1, 1],
  [0, 1, 2, -1, 0, -1, 2, -1],
  [0, -1, -1, 2, 1, -1, 2, -1],
  [0, 2, -1, 1, -1, 2, -1, 1],
  [0, -1, 1, -1, 2, 1, -1, -1]
];
// Octave of each offbeat bass note.
const BASS = [[1, 1, 1, 1], [1, 1, 2, 1], [1, 2, 1, 2], [1, 1, 1, 2]];
// Which of a bar's eight 8ths get a stab.
const STABS = [[0, 1, 0, 0, 0, 1, 0, 0], [0, 0, 0, 1, 0, 0, 0, 1], [0, 1, 0, 0, 0, 0, 0, 1], [0, 0, 0, 1, 0, 1, 0, 0]];
const SPARKLES = [[0, 2, 1, 2], [2, 1, 0, 1], [1, 2, 0, 2], [2, 0, 1, 0]];
// musicbox's tine. The top partial is left off the quiet and the high bells:
// it is inaudible there, and this is the most notes any genre renders.
const TINE = [[1, 1], [3.01, 0.18], [5.4, 0.05]];
const SOFT_TINE = TINE.slice(0, 2);
const STAB_TONE = [[1, 1], [2, 0.35], [3, 0.15]];

const LEAD = 0.12;
const BEAT = 60 / 116;
// Sixteen beats, plus the player's 120 ms loop overlap (see house.js).
const NEWYEAR_SECONDS = 16 * BEAT + 0.12;
// How much of the previous line is played ahead of this one: the longest bell
// and its echo have died away inside four beats.
const RING = 4;

const up = (note, octaves) => note.replace(/\d/, (d) => Number(d) + octaves);

// As in dubtechno.js: the carried ring comes up exactly as the old loop fades.
const carry = (t) => {
  if (t < 0.04) return 0;
  if (t >= 0.12) return 1;
  return (1 - Math.min(1, (0.12 - t) / 0.08)) / Math.min(1, t / 0.08);
};

function generateNewYearLoop(durationSec = NEWYEAR_SECONDS, tier = 2, seed = 0, bar = 0) {
  // By bar, not `rotate`: a song starts at its first line in every project.
  // What the seed chooses is everything played under the tune.
  const line = LINES[bar % LINES.length];
  const previous = LINES[(bar + LINES.length - 1) % LINES.length];
  const orn = ornamentRng(seed);
  const figures = [pick(orn, FIGURES), pick(orn, FIGURES)];
  const voicing = { C: pick(orn, VOICINGS.C), G: pick(orn, VOICINGS.G), F: pick(orn, VOICINGS.F) };
  const bass = pick(orn, BASS);
  const stabs = pick(orn, STABS);
  const sparkles = pick(orn, SPARKLES);
  const m = track(durationSec);

  // The end of the previous line is played ahead of this one and cut away
  // again, so its bells ring on across the seam instead of stopping there.
  // Whole samples, so a bell lands on the same one whether this render plays
  // it as its own or as the carried one.
  const period = Math.round(16 * BEAT * SAMPLE_RATE);
  const cut = Math.round(RING * BEAT * SAMPLE_RATE);
  // Longer than needed by the slowest release: a note cut off by the end of its
  // track fades early, and the carried ring would come up over nothing.
  const bells = track(cut / SAMPLE_RATE + durationSec + 0.4);
  for (const [{ tune, chords }, from, start] of [[previous, 16 - RING, cut - period], [line, 0, cut]]) {
    const at = (beat) => start / SAMPLE_RATE + LEAD + beat * BEAT;
    // The tune: two combs an octave apart.
    for (const [beat, note] of tune) {
      if (beat < from) continue;
      bells.note(up(note, 1), at(beat), 1.3, 0.075, { pan: 0.56, partials: SOFT_TINE, decay: 3.2, attack: 0.002, release: 0.3 });
      bells.note(note, at(beat), 1.5, 0.075, { pan: 0.44, partials: TINE, decay: 2.4, attack: 0.002, release: 0.4 });
    }
    for (let eighth = from * 2; eighth < 32; eighth++) {
      const which = figures[Math.floor(eighth / 8) % 2][eighth % 8];
      if (which < 0) continue;
      bells.note(voicing[chords[Math.floor(eighth / 4)]][which], at(eighth / 2), 1, 0.05, { pan: eighth % 4 < 2 ? 0.32 : 0.68, partials: SOFT_TINE, decay: 3, attack: 0.002, release: 0.3 });
    }
  }
  bells.echo(BEAT * 0.75, BEAT, 0.2);
  // This line's first note lands as the overlap ends, so the ramp touches the
  // carried ring only.
  for (let i = 0; i < m.length; i++) {
    const g = carry(i / SAMPLE_RATE);
    m.left[i] = bells.left[cut + i] * g;
    m.right[i] = bells.right[cut + i] * g;
  }

  for (let eighth = 0; tier >= 2 && eighth < 32; eighth++) {
    const at = LEAD + eighth * BEAT / 2;
    const name = line.chords[Math.floor(eighth / 4)];
    if (eighth % 2 === 0) {
      m.note(55, at, 0.22, 0.13, { partials: [[1, 1], [3, 0.35], [5, 0.15]], decay: 14, bend: (t) => 1 + 2 * Math.exp(-t * 45) });
    } else {
      const high = bass[Math.floor(eighth / 2) % 4] === 2;
      m.note(ROOTS[name], at, BEAT * 0.42, high ? 0.065 : 0.085, { partials: high ? [[2, 1], [4, 0.2]] : [[1, 1], [2, 0.5]], decay: 3 });
      m.note(3200, at, 0.03, 0.014, { decay: 150, attack: 0.001 });
    }
    if (tier >= 3) {
      const chord = voicing[name];
      if (stabs[eighth % 8]) {
        chord.forEach((n, i) => m.note(n, at, BEAT * 0.7, 0.036, { pan: 0.35 + 0.15 * i, partials: STAB_TONE, decay: 5, attack: 0.008 }));
      }
      m.note(up(VOICINGS[name][0][sparkles[eighth % 4]], 2), at + BEAT / 4, 0.3, 0.018, { pan: eighth % 2 ? 0.82 : 0.18, partials: SOFT_TINE, decay: 8, attack: 0.002, release: 0.1 });
    }
  }
  return m.wav({ 1: 1.55, 2: 1.5, 3: 1.6 }[tier] || 1.5);
}

module.exports = { generateNewYearLoop, NEWYEAR_SECONDS };
