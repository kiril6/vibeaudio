// PostToolUse hook: run the mod's tests after an edit under mods/vibe/.
// CI does not run them, so a broken mod can otherwise merge with green checks.
// Exit 2 hands stderr to Claude; every other path leaves the edit alone.
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..", "..");
const mod = path.join(root, "mods", "vibe");

let input = "";
process.stdin.on("data", (d) => { input += d; });
process.stdin.on("end", () => {
  let file = "";
  try {
    file = JSON.parse(input).tool_input.file_path || "";
  } catch (e) {
    return;
  }
  if (!path.resolve(root, file).startsWith(mod + path.sep) || !/\.(js|ts|json)$/.test(file)) return;

  const r = spawnSync("claude", ["plugin", "test"], { cwd: mod, encoding: "utf8", timeout: 60000, killSignal: "SIGKILL" });
  if (r.error && r.error.code === "ENOENT") return;
  if (r.status === 0) return;

  const out = `${r.stdout || ""}${r.stderr || ""}`;
  const failed = out.split("\n").filter((line) => !line.startsWith("(pass)")).join("\n").trim();
  if (/^\(fail\)/m.test(out)) {
    // A module that does not load fails every test the same way: the head says it all.
    process.stderr.write(`mods/vibe tests fail after this edit:\n${failed.slice(0, 3000)}\n`);
    process.exitCode = 2;
    return;
  }
  // The runner itself did not work (an old Claude Code, a timeout): say so, blame nobody's edit.
  const why = r.error ? r.error.message : failed.split("\n")[0] || `exit ${r.status}`;
  process.stdout.write(JSON.stringify({ systemMessage: `mods/vibe tests did not run: ${why.slice(0, 300)}` }));
});
