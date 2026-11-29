const { assert } = require("../helpers");

(async () => {
  // [94] Dub techno's echo carries over the loop boundary.
  //
  // The echo tail used to stop at the end of the loop. Joined as the player
  // joins loops (the next starts LOOP_OVERLAP_MS early, over both fades), the
  // result must sound like the previous bar left to ring.
  {
    console.log("\n\x1b[1m[94] Dub techno's echo crosses the loop seam\x1b[0m");
    const { generateDubTechnoLoop, DUBTECHNO_SECONDS } = require("../../src/synth/dubtechno");
    const { LOOP_OVERLAP_MS } = require("../../src/render");

    const left = (wav) => {
      const x = [];
      for (let off = 44; off + 4 <= wav.length; off += 4) x.push(wav.readInt16LE(off) / 32768);
      return x;
    };
    const overlap = LOOP_OVERLAP_MS / 1000;
    const start = Math.round((DUBTECHNO_SECONDS - overlap) * 44100);
    let heard = 0;
    // 24 seeds, so that every stab pattern is rendered.
    for (let seed = 1; seed <= 24; seed++) {
      for (const bar of [0, 1, 2]) {
        const prev = left(generateDubTechnoLoop(DUBTECHNO_SECONDS, 1, seed, bar));
        const next = left(generateDubTechnoLoop(DUBTECHNO_SECONDS, 1, seed, bar + 1));
        const ringing = left(generateDubTechnoLoop(DUBTECHNO_SECONDS + 1, 1, seed, bar));
        // Up to just before the earliest stab of the next loop.
        for (let i = 0; i < Math.round(0.35 * 44100); i++) {
          const joined = (prev[start + i] || 0) + next[i];
          assert.ok(Math.abs(joined - ringing[start + i]) < 0.004,
            `seed ${seed} bar ${bar}: seam differs from the ringing echo by ${(joined - ringing[start + i]).toFixed(4)} at ${(i / 44100).toFixed(3)} s`);
          heard = Math.max(heard, Math.abs(joined));
        }
      }
    }
    assert.ok(heard > 0.01, `nothing rang across the seam (peak ${heard.toFixed(4)})`);
    console.log("   ✓ the previous bar's echo rings on into the next loop, at one level.");
  }
})().catch((err) => {
  console.error(`\n\x1b[31mTest failure:\x1b[0m ${err && err.message ? err.message : err}`);
  process.exit(1);
});
