const { assert, fs, path } = require("../helpers");

(async () => {
  // [99] The launcher's "Smart light": explains, installs only on a yes, then hands over to vibeaudio-light.
  console.log("\n\x1b[1m[99] The optional light in the launcher\x1b[0m");
  if (process.platform === "win32") {
    console.log("   ✓ Skipped on Windows (its stand-ins are shell scripts).");
    return;
  }
  const { promptInteractive, promptLight } = require("../../src/interactive");
  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "vibe-light-menu-"));
  const log = path.join(dir, "log");
  const script = (name, body) => fs.writeFileSync(path.join(dir, name), `#!/bin/sh\necho "${name} $*" >> '${log}'\n${body}\n`, { mode: 0o755 });
  const ran = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []);
  const realPath = process.env.PATH;
  const realStdin = Object.getOwnPropertyDescriptor(process, "stdin");
  const realWrite = process.stdout.write.bind(process.stdout);
  const real = { log: console.log, error: console.error };
  let said = "";
  const drive = (...keys) => {
    const fake = new (require("events").EventEmitter)();
    Object.assign(fake, { isTTY: true, setRawMode() {}, resume() {}, pause() {}, setEncoding() {} });
    const on = fake.on.bind(fake);
    fake.on = (event, fn) => {
      const out = on(event, fn);
      if (event === "data") setImmediate(() => { for (const k of [].concat(keys.shift())) fake.emit("data", k); });
      return out;
    };
    Object.defineProperty(process, "stdin", { value: fake, configurable: true });
  };
  const quietly = async (fn) => {
    said = "";
    process.stdout.write = (t) => { said += t; return true; };
    console.log = console.error = (t) => { said += t + "\n"; };
    try { return await fn(); } finally { process.stdout.write = realWrite; Object.assign(console, real); }
  };
  try {
    process.env.PATH = `${dir}:/bin:/usr/bin`;

    drive(["\u001b[A", "\u001b[A", "\r"]); // second from the end, above Alerts & extras
    assert.deepStrictEqual(await quietly(() => promptInteractive({})), { light: true });
    assert.match(said, /Smart light\.\.\..*optional add-on/);

    script("npm", "exit 1");
    drive("2");
    assert.strictEqual(await quietly(promptLight), 0, "not now is not a failure");
    assert.deepStrictEqual(ran(), [], "and runs nothing");
    assert.match(said, /separate, optional package/);

    drive("1");
    assert.strictEqual(await quietly(promptLight), 1, "a failed install is an error");
    assert.deepStrictEqual(ran(), ["npm i -g vibeaudio-light"]);
    assert.match(said, /not installed.*npm i -g vibeaudio-light/);

    fs.rmSync(log);
    script("npm", `printf '#!/bin/sh\\necho "light opened" >> "${log}"\\nexit 3\\n' > '${dir}/vibeaudio-light'; chmod +x '${dir}/vibeaudio-light'`);
    drive("1");
    assert.strictEqual(await quietly(promptLight), 3, "its exit code is ours");
    assert.deepStrictEqual(ran(), ["npm i -g vibeaudio-light", "light opened"]);

    fs.rmSync(log);
    drive(); // installed: no question
    assert.strictEqual(await quietly(promptLight), 3);
    assert.deepStrictEqual(ran(), ["light opened"]);
    console.log("   ✓ Explained, installed only on a yes, then opened; a failed install says so.");
  } finally {
    process.env.PATH = realPath;
    Object.defineProperty(process, "stdin", realStdin);
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(`\n\x1b[31mTest failure:\x1b[0m ${err && err.message ? err.message : err}`);
  process.exit(1);
});
