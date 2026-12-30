const { assert } = require("../helpers");

(async () => {
  // [100] newyear is a song: it starts at its first line, and rings on.
  //
  // Every other genre lets the seed choose which variant opens the piece. A
  // project whose seed opened this one on its second line would start every
  // turn in the middle of the tune.
  {
    console.log("\n\x1b[1m[100] The New Year song starts at the beginning\x1b[0m");
    const { generateNewYearLoop, NEWYEAR_SECONDS } = require("../../src/synth/newyear");
    const { LOOP_OVERLAP_MS } = require("../../src/render");

    const left = (wav) => {
      const x = [];
      for (let off = 44; off + 4 <= wav.length; off += 4) x.push(wav.readInt16LE(off) / 32768);
      return x;
    };
    const level = (x, hz, from, count) => {
      let c = 0, s = 0;
      for (let i = 0; i < count; i++) {
        c += x[from + i] * Math.cos((2 * Math.PI * hz * i) / 44100);
        s += x[from + i] * Math.sin((2 * Math.PI * hz * i) / 44100);
      }
      return Math.hypot(c, s) / count;
    };
    // The first line opens on C, the other two on G; the high bell has that
    // octave to itself.
    const C6 = 1046.5, G6 = 1568;
    const first = Math.round(0.15 * 44100);
    for (let seed = 1; seed <= 24; seed++) {
      for (const bar of [0, 1, 2, 3]) {
        const x = left(generateNewYearLoop(1.0, 1, seed, bar));
        const opensOnC = level(x, C6, first, 13230) > level(x, G6, first, 13230);
        assert.strictEqual(opensOnC, bar % 3 === 0, `seed ${seed} bar ${bar}: the song is not on line ${bar % 3 + 1}`);
      }
    }

    // As in [94]: joined the way the player joins loops, the bells of one line
    // must sound as if they had been left to ring into the next.
    const start = Math.round((NEWYEAR_SECONDS - LOOP_OVERLAP_MS / 1000) * 44100);
    let heard = 0;
    for (const seed of [1, 7, 42]) {
      for (const bar of [0, 1, 2]) {
        const prev = left(generateNewYearLoop(NEWYEAR_SECONDS, 1, seed, bar));
        const next = left(generateNewYearLoop(NEWYEAR_SECONDS, 1, seed, bar + 1));
        const ringing = left(generateNewYearLoop(NEWYEAR_SECONDS + 1, 1, seed, bar));
        for (let i = 0; i < Math.round(0.115 * 44100); i++) {
          const joined = (prev[start + i] || 0) + next[i];
          assert.ok(Math.abs(joined - ringing[start + i]) < 0.006,
            `seed ${seed} bar ${bar}: seam differs from the ringing bells by ${(joined - ringing[start + i]).toFixed(4)} at ${(i / 44100).toFixed(3)} s`);
          heard = Math.max(heard, Math.abs(joined));
        }
      }
    }
    assert.ok(heard > 0.03, `nothing rang across the seam (peak ${heard.toFixed(4)})`);
    console.log("   ✓ every project opens on the first line, and the bells ring across the seam.");
  }
})().catch((err) => {
  console.error(`\n\x1b[31mTest failure:\x1b[0m ${err && err.message ? err.message : err}`);
  process.exit(1);
});
