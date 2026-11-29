const { assert } = require("../helpers");

(async () => {
  // [95] Number keys reach menu entries 10 and up.
  {
    console.log("\n\x1b[1m[95] Menu number keys past 9\x1b[0m");
    const { selectMenu } = require("../../src/interactive");
    const realStdin = Object.getOwnPropertyDescriptor(process, "stdin");
    const realWrite = process.stdout.write.bind(process.stdout);
    const items = Array.from({ length: 16 }, (_, i) => i + 1);

    const pick = async (keys, list = items) => {
      const fake = new (require("events").EventEmitter)();
      Object.assign(fake, { isTTY: true, setRawMode() {}, resume() {}, pause() {}, setEncoding() {} });
      Object.defineProperty(process, "stdin", { value: fake, configurable: true });
      process.stdout.write = () => true;
      try {
        const chosen = selectMenu("t", list, String);
        const started = Date.now();
        for (const key of keys) fake.emit("data", key);
        const value = await chosen;
        assert.strictEqual(fake.listenerCount("data"), 0, "the menu must stop listening");
        return { value, ms: Date.now() - started };
      } finally {
        process.stdout.write = realWrite;
        Object.defineProperty(process, "stdin", realStdin);
      }
    };

    assert.strictEqual((await pick(["1", "2"])).value, 12, "1 then 2 picks entry 12");
    assert.strictEqual((await pick(["12"])).value, 12, "12 in one chunk picks entry 12");
    assert.strictEqual((await pick(["1", "0"])).value, 10);
    const instant = await pick(["2"]);
    assert.strictEqual(instant.value, 2);
    assert.ok(instant.ms < 300, "2 cannot start a longer number, so it must not wait");
    assert.strictEqual((await pick(["1"])).value, 1, "1 alone picks entry 1 after a pause");
    assert.strictEqual((await pick(["1", "\r"])).value, 1, "Enter confirms the highlighted entry");
    assert.strictEqual((await pick(["1", "9"])).value, 9, "19 is not an entry, so 9 starts over");
    assert.strictEqual((await pick(["1", "\u001b[B", "\r"])).value, 2, "an arrow drops the typed digit");
    const entered = await pick(["1\r"]);
    assert.ok(entered.value === 1 && entered.ms < 300, "digit and Enter in one chunk picks at once");
    assert.strictEqual((await pick(["1"], [1, 2, 3])).value, 1, "short menus are unchanged");
    console.log("   ✓ two digits reach 10-16; single digits still work.");
  }
})().catch((err) => {
  console.error(`\n\x1b[31mTest failure:\x1b[0m ${err && err.message ? err.message : err}`);
  process.exit(1);
});
