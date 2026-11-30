/**
 * Shared voice for the genres added with #5: one stereo track, one note
 * renderer whose envelope starts and ends at zero (so no note can click),
 * a ping-pong echo and the loop-boundary fades. Pure, like every generator.
 */

const { SAMPLE_RATE, noteToFreq, createWavBuffer } = require("./generator");

/** Move the lowest `k` notes of a chord up an octave. */
const invert = (chord, k) =>
  chord.map((n, i) => (i < k ? n.slice(0, -1) + (Number(n.slice(-1)) + 1) : n));

/**
 * Rounds off anything over `knee` (never past knee + 0.12), so raising a
 * genre's level cannot take away the headroom the stuck heartbeat needs.
 */
const soften = (v, knee) =>
  Math.abs(v) <= knee ? v : Math.sign(v) * (knee + 0.12 * Math.tanh((Math.abs(v) - knee) / 0.12));

/** RBJ biquad, 12 dB/oct: a band really ends where it should. */
function biquad(type, hz, q = 0.707) {
  const w = (2 * Math.PI * hz) / SAMPLE_RATE;
  const c = Math.cos(w);
  const a = Math.sin(w) / (2 * q);
  const [b0, b1, b2] = type === "lp" ? [(1 - c) / 2, 1 - c, (1 - c) / 2]
    : type === "hp" ? [(1 + c) / 2, -1 - c, (1 + c) / 2]
    : [a, 0, -a];
  const a0 = 1 + a;
  const a1 = -2 * c;
  const a2 = 1 - a;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x) => {
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

/** Pink noise from `rng` (Paul Kellet's filter): far less top end than white. */
function pink(rng) {
  let a = 0, b = 0, c = 0;
  return () => {
    const w = rng() * 2 - 1;
    a = 0.99765 * a + w * 0.099046;
    b = 0.963 * b + w * 0.2965164;
    c = 0.57 * c + w * 1.0526913;
    return (a + b + c + w * 0.1848) * 0.2;
  };
}

/** A very short band-passed burst: one splash. `out` is [left, right]. */
function splash(out, at, rng, hz, q, decay, amp, pan) {
  const f = biquad("bp", hz, q);
  const len = Math.floor(decay * 6 * SAMPLE_RATE);
  const wave = new Float64Array(len);
  let top = 1e-9;
  for (let j = 0; j < len; j++) {
    wave[j] = f(rng() * 2 - 1) * Math.exp(-j / (decay * SAMPLE_RATE)) * Math.min(1, j / 12) * (1 - j / len);
    top = Math.max(top, Math.abs(wave[j]));
  }
  for (let j = 0; j < len && at + j < out[0].length; j++) {
    const v = (wave[j] / top) * amp;
    out[0][at + j] += v * (1 - pan) * 2;
    out[1][at + j] += v * pan * 2;
  }
}

/**
 * The end of a noise genre: bring the mix to `rms`, fade both ends so the loop
 * point cannot click, and encode.
 */
function finishAt(out, rms) {
  const length = out[0].length;
  let sum = 0;
  for (const ch of out) for (let i = 0; i < length; i++) sum += ch[i] * ch[i];
  const g = rms / Math.sqrt(sum / (2 * length) || 1);
  const fade = Math.floor(0.12 * SAMPLE_RATE);
  for (const ch of out) {
    for (let i = 0; i < length; i++) {
      ch[i] = soften(ch[i] * g * Math.min(1, i / fade, (length - 1 - i) / fade), 0.555);
    }
  }
  return createWavBuffer({ left: out[0], right: out[1], sampleRate: SAMPLE_RATE });
}

function track(seconds) {
  const length = Math.floor(SAMPLE_RATE * seconds);
  const left = new Float64Array(length);
  const right = new Float64Array(length);

  return {
    left,
    right,
    length,

    /**
     * `at` and `len` in seconds, `partials` as [ratio, level] pairs, `decay`
     * per second, `bend(t)` an optional pitch multiplier over the note.
     */
    note(note, at, len, amp, { pan = 0.5, partials = [[1, 1]], decay = 0, attack = 0.004, release = 0.02, bend = null } = {}) {
      const f = typeof note === "number" ? note : noteToFreq(note);
      const start = Math.max(0, Math.floor(at * SAMPLE_RATE));
      // A note running past the loop ends with it, release included.
      const count = Math.min(Math.floor(len * SAMPLE_RATE), length - start);
      let phase = 0;
      for (let i = 0; i < count; i++) {
        const t = i / SAMPLE_RATE;
        const env = Math.min(1, t / attack, (count - i) / (release * SAMPLE_RATE)) * (decay ? Math.exp(-t * decay) : 1);
        phase += (f * (bend ? bend(t) : 1)) / SAMPLE_RATE;
        let v = 0;
        for (let p = 0; p < partials.length; p++) v += Math.sin(2 * Math.PI * phase * partials[p][0]) * partials[p][1];
        v *= env * amp;
        left[start + i] += v * (1 - pan) * 2;
        right[start + i] += v * pan * 2;
      }
    },

    echo(secL, secR, feedback) {
      const dl = Math.floor(secL * SAMPLE_RATE);
      const dr = Math.floor(secR * SAMPLE_RATE);
      for (let i = 0; i < length; i++) {
        if (i >= dl) left[i] += right[i - dl] * feedback;
        if (i >= dr) right[i] += left[i - dr] * feedback;
      }
    },

    wav(trim = 1, fadeSec = 0.08) {
      const fade = Math.floor(fadeSec * SAMPLE_RATE);
      for (let i = 0; i < length; i++) {
        const g = trim * Math.min(1, i / fade, (length - 1 - i) / fade);
        left[i] = soften(left[i] * g, 0.555);
        right[i] = soften(right[i] * g, 0.555);
      }
      return createWavBuffer({ left, right, sampleRate: SAMPLE_RATE });
    }
  };
}

module.exports = { track, invert, soften, biquad, pink, splash, finishAt };
