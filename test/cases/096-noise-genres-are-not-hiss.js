const { assert } = require("../helpers");

(async () => {
  // [96] drone, rain and ocean are not heard as white noise.
  //
  // High-frequency energy as in [89] (RMS of the second difference). Before the
  // rework it was at least 103e-3 for rain, 29e-3 for ocean and 15e-3 for
  // drone; after it, at most 24, 2.5 and 0.2. Also: the stuck heartbeat must
  // still fit on top.
  {
    console.log("\n\x1b[1m[96] Noise genres are not hiss\x1b[0m");
    const { generateLoop } = require("../../src/player");
    const { addTension } = require("../../src/synth/tension");
    const LIMIT = { rain: 0.05, ocean: 0.008, drone: 0.001 };
    for (const [genre, limit] of Object.entries(LIMIT)) {
      for (const seed of [1, 7, 42]) {
        for (const tier of [1, 2, 3]) {
          for (const bar of [0, 1, 2]) {
            const wav = generateLoop(genre, tier, seed, bar);
            const x = [];
            for (let off = 44; off + 4 <= wav.length; off += 4) x.push(wav.readInt16LE(off) / 32768);
            let sum = 0;
            for (let i = 2; i < x.length; i++) sum += (x[i] - 2 * x[i - 1] + x[i - 2]) ** 2;
            const hiss = Math.sqrt(sum / x.length);
            assert.ok(hiss < limit, `${genre} seed ${seed} tier ${tier} bar ${bar}: hiss ${(hiss * 1000).toFixed(1)}e-3, limit ${limit * 1000}e-3`);

            const stuck = addTension(wav, "A minor");
            let peak = 0;
            for (let off = 44; off < stuck.length; off += 2) peak = Math.max(peak, Math.abs(stuck.readInt16LE(off)) / 32768);
            assert.ok(peak < 0.9, `${genre} seed ${seed} tier ${tier} bar ${bar}: peak ${peak.toFixed(3)} with the heartbeat`);
          }
        }
      }
    }
    console.log("   ✓ rain, ocean and drone carry a fraction of the old high-frequency energy and leave room for the heartbeat.");
  }
})().catch((err) => {
  console.error(`\n\x1b[31mTest failure:\x1b[0m ${err && err.message ? err.message : err}`);
  process.exit(1);
});
