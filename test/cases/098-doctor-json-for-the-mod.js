const { fs, path, os, assert, parseArgs, TEST_DIR } = require("../helpers");

(async () => {
  // [98] --doctor --json gives the mod's doctor pane the checks as data (#60),
  // with the same checks, fixes and exit code as the text report.
  {
    console.log("\n\x1b[1m[98] --doctor --json prints the checks as data\x1b[0m");
    const docHome = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-doctor-json-"));
    fs.mkdirSync(path.join(docHome, ".vibeaudio"), { recursive: true });
    fs.mkdirSync(path.join(docHome, ".claude"), { recursive: true });
    fs.writeFileSync(path.join(docHome, ".claude", "settings.json"), JSON.stringify({
      hooks: { Stop: [{ hooks: [{ type: "command", command: "'/nonexistent/node' '/nonexistent/cli.js' --hook-stop" }] }] }
    }));
    const cli = (args) => require("child_process").spawnSync(process.execPath, [path.join(TEST_DIR, "..", "bin", "vibeaudio.js"), ...args], {
      env: { ...process.env, HOME: docHome, USERPROFILE: docHome, VIBE_NO_UPDATE_CHECK: "1" },
      encoding: "utf8",
      timeout: 60000,
      killSignal: "SIGKILL"
    });
    const r = cli(["--doctor", "--json"]);
    const alone = cli(["--json"]);
    fs.rmSync(docHome, { recursive: true, force: true });

    assert.notStrictEqual(r.status, null, "--doctor --json must finish: it timed out");
    assert.strictEqual(r.status, 1, "a failing check still makes the exit code non-zero");
    const report = JSON.parse(r.stdout);
    assert.strictEqual(report.v, 1);
    assert.strictEqual(report.version, require("../../package.json").version);
    const hook = report.checks.find((c) => c.label === "Claude Code hooks");
    assert.ok(hook, "the hook check is listed");
    assert.strictEqual(hook.level, "fail");
    assert.strictEqual(hook.fix, "vibe --install-hooks", "the fix is the bare command, ready to match");
    for (const c of report.checks) {
      assert.deepStrictEqual(Object.keys(c).sort(), ["detail", "fix", "label", "level"]);
      assert.ok(["ok", "warn", "fail"].includes(c.level));
    }
    assert.ok(!/\x1b\[/.test(r.stdout), "no colour codes in the JSON");

    assert.strictEqual(alone.status, 1, "--json without --doctor is an error");
    assert.ok(/--json goes with --doctor/.test(alone.stderr));
    assert.strictEqual(parseArgs(["node", "vibe", "--doctor", "--json"]).json, true);
    assert.strictEqual(parseArgs(["node", "vibe", "npm", "test", "--json"]).json, false, "after the command it is the child's flag");

    console.log("   ✓ --doctor --json lists each check with its fix as data, exits 1 on a failure, and needs --doctor.");
  }
})().catch((err) => {
  console.error(`\n\x1b[31mTest failure:\x1b[0m ${err && err.message ? err.message : err}`);
  process.exit(1);
});
