"use strict";
const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const LABEL = "io.github.kiril6.vibeaudio-light";
const FILE = path.join(os.homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const LOG = path.join(os.homedir(), ".vibeaudio", "light.log");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Resolves to null, or to what launchctl said was wrong. */
const launchctl = (...args) => new Promise((resolve) => {
  execFile("/bin/launchctl", args, { timeout: 30000, killSignal: "SIGKILL" }, (err, out, errOut) => resolve(err ? errOut.trim() || err.message : null));
});

/** The path on PATH that leads to this node: Homebrew's real one has the version in it and goes with the next upgrade. */
function nodePath(PATH = process.env.PATH || "", exec = process.execPath) {
  const real = fs.realpathSync(exec);
  return PATH.split(path.delimiter).filter(path.isAbsolute).map((dir) => path.join(dir, "node"))
    .find((file) => { try { return fs.realpathSync(file) === real; } catch (e) { return false; } }) || exec;
}

const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** launchd's own PATH has neither `vibe` nor node in it. No KeepAlive: after an uninstall it would fail for ever. */
const plist = ({ node, script, PATH }) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>${[node, script, "start"].map((a) => `<string>${xml(a)}</string>`).join("")}</array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${xml(PATH)}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>ExitTimeOut</key><integer>20</integer>
  <key>StandardErrorPath</key><string>${xml(LOG)}</string>
</dict>
</plist>
`;

/** Start at login, as a macOS LaunchAgent. `run`, `file` and `log` are injectable for the tests. */
function login({ script, running, platform = process.platform, run = launchctl, file = FILE, log = LOG, PATH = process.env.PATH || "", waitMs = 20000 }) {
  const domain = `gui/${os.userInfo().uid}`;
  const until = async (done) => {
    for (const end = Date.now() + waitMs; Date.now() < end; await sleep(100)) if (await done()) return true;
    return false;
  };
  // It switches the bulb off as it goes, which takes a while when the bulb is out of reach.
  const unload = async () => {
    if (await run("print", `${domain}/${LABEL}`)) return; // not loaded
    const wrong = await run("bootout", `${domain}/${LABEL}`);
    if (!(await until(async () => !!(await run("print", `${domain}/${LABEL}`))))) throw new Error(`launchd did not stop the light${wrong ? `: ${wrong}` : ""}`);
  };
  const supported = platform === "darwin";
  const isOn = () => supported && fs.existsSync(file);
  return {
    supported, isOn, log,
    /** Starts it now too. Resolves to whether it was seen running. */
    async on() {
      if (!supported) throw new Error("starting at login is built for macOS only");
      await unload();
      const other = running();
      if (other) throw new Error(`the light is already running (pid ${other.pid}). Stop it first (Ctrl+C where it runs)`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.mkdirSync(path.dirname(log), { recursive: true });
      fs.writeFileSync(log, "");
      fs.writeFileSync(file, plist({ node: nodePath(PATH), script, PATH }));
      const wrong = await run("bootstrap", domain, file);
      if (wrong) {
        fs.unlinkSync(file);
        throw new Error(`launchd refused it: ${wrong}`);
      }
      return until(() => !!running());
    },
    /** Stops it now too. Resolves to whether it was on. */
    async off() {
      if (!isOn()) return false;
      await unload();
      fs.unlinkSync(file);
      return true;
    }
  };
}

module.exports = { login, nodePath, plist, LABEL };
