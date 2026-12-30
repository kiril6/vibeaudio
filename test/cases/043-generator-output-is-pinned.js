const { assert, generateLofiLoop, generateSynthwaveLoop, generateChiptuneLoop, generateElectronicLoop, generateJazzLoop, generateZenLoop, TEST_DIR } = require("../helpers");

(async () => {
  // 43. Nothing pinned the actual audio, so an accidental change to a
  //     generator shipped silently - and the cache key, which hashes
  //     src/synth/, would dutifully deliver it to every user as though it
  //     were intended. One render per genre is enough to notice.
  //
  //     WHEN THIS FAILS AND THE CHANGE WAS DELIBERATE: listen to the genre
  //     first (`node bin/vibeaudio.js --clear-cache && node bin/vibeaudio.js
  //     --preview <genre>`), then paste the new hash in. Updating it without
  //     listening defeats the only check that hears anything at all.
  {
    console.log("\n\x1b[1m[43] Generator output is pinned\x1b[0m");
    const crypto = require("crypto");

    // All three tiers, not just one. Pinning tier 2 alone left every
    // tier-specific regression invisible whenever the broken value happened to
    // equal tier 2's - mutation testing caught exactly that: hard-coding
    // piano's note count to 4 (its tier-2 value) changed nothing at tier 2 and
    // sailed through, while silently flattening tiers 1 and 3.
    const GOLDEN = {
      lofi:         ["72384bfdc7bc", "367eaec3f27f", "8822514a06a3"],
      synthwave:    ["e1f5d0a2d342", "0f4e86379703", "75ef1aff23c9"],
      "8bit":       ["bb389e3ed87a", "f61824a4a2c3", "d04478d1310e"],
      electronic:   ["46f985a4af09", "e2862335b57a", "61254145fe28"],
      jazz:         ["8ff30f228660", "2aa5ccd1104c", "a84538a236d1"],
      zen:          ["f8cfbeb593a5", "2406dd0ef020", "4a628e76d64d"],
      piano:        ["bd13952e9c8d", "c4940c3eb360", "d1678230deb0"],
      drone:        ["b560df398a68", "42c8a39e0935", "1fdafc1c77ff"],
      rain:         ["1ff1fc5a265a", "bf1162657cc8", "51db3826728f"],
      ocean:        ["98763b926600", "214f0013697f", "24e44b6c3e3c"],
      house: ["580588bd7cc9", "9fcf4962db34", "8c1c14c77c12"],
      dubtechno: ["d8a3fa15391e", "f7f49851a13f", "c8a344fab22f"],
      shoegaze: ["d77e84822fe6", "6fa119bb0fc7", "1f112fea63e6"],
      gamelan: ["8cc831a81a58", "3f66f2f3e665", "119b09bf8dab"],
      musicbox: ["3864c62af34b", "3f1e503dd2be", "1838eac4b0fa"],
      newyear: ["b60ec9517c50", "675b2b90b571", "fafd4e691d7d"],
    };

    const RENDERERS = {
      lofi: (t) => generateLofiLoop(6.4, t, 1),
      synthwave: (t) => generateSynthwaveLoop(6.8, t, 1),
      "8bit": (t) => generateChiptuneLoop(7.5, t, 1),
      electronic: (t) => generateElectronicLoop(6.4, t, 1),
      jazz: (t) => generateJazzLoop(6.26, t, 1),
      zen: (t) => generateZenLoop(7.2, t, 1),
      piano: (t) => require("../../src/synth/piano").generatePianoLoop(7.6, t, 1),
      drone: (t) => require("../../src/synth/drone").generateDroneLoop(7.0, t, 1),
      rain: (t) => require("../../src/synth/rain").generateRainLoop(7.0, t, 1),
      ocean: (t) => require("../../src/synth/ocean").generateOceanLoop(8.0, t, 1),
      house: (t) => require("../../src/synth/house").generateHouseLoop(16 * 60 / 122 + 0.12, t, 1),
      dubtechno: (t) => require("../../src/synth/dubtechno").generateDubTechnoLoop(16 * 60 / 118 + 0.12, t, 1),
      shoegaze: (t) => require("../../src/synth/shoegaze").generateShoegazeLoop(8.0, t, 1),
      gamelan: (t) => require("../../src/synth/gamelan").generateGamelanLoop(8.0, t, 1),
      musicbox: (t) => require("../../src/synth/musicbox").generateMusicBoxLoop(7.6, t, 1),
      newyear: (t) => require("../../src/synth/newyear").generateNewYearLoop(16 * 60 / 116 + 0.12, t, 1),
    };

    // Every genre the player can produce must be pinned, or a new one slips
    // in with no drift protection at all.
    const { AVAILABLE_GENRES } = require("../../src/player");
    assert.deepStrictEqual(
      Object.keys(GOLDEN).sort(), [...AVAILABLE_GENRES].sort(),
      "every genre in AVAILABLE_GENRES needs a golden hash here"
    );

    for (const [genre, render] of Object.entries(RENDERERS)) {
      const hashes = [1, 2, 3].map((t) =>
        crypto.createHash("sha256").update(render(t)).digest("hex").slice(0, 12)
      );
      for (let i = 0; i < 3; i++) {
        assert.strictEqual(
          hashes[i], GOLDEN[genre][i],
          `${genre} tier ${i + 1} renders differently than it used to ` +
          `(${GOLDEN[genre][i]} -> ${hashes[i]}). If you meant to change it, listen to it and ` +
          `update the hash; if you did not, you just found a regression.`
        );
      }
      // A tier that stopped differing is escalation quietly switched off.
      assert.strictEqual(new Set(hashes).size, 3, `${genre} must render three distinct tiers`);
    }

    console.log(`   ✓ All ${Object.keys(GOLDEN).length} genres × 3 tiers render exactly as pinned — audio drift now fails the suite.`);
  }


})().catch((err) => {
  console.error(`\n\x1b[31mTest failure:\x1b[0m ${err && err.message ? err.message : err}`);
  process.exit(1);
});
