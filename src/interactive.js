/**
 * Interactive Terminal Menu for VibeAudio
 * Zero dependencies - Pure Node.js ANSI and Readline
 */

const fs = require("fs");
const path = require("path");
const readline = require("readline");

/**
 * Is `cmd` an executable on PATH? Read off the filesystem, not by asking
 * `which`/`where`: a lookup is a process spawn, and on CI runners that spawn
 * has hung and missed its timeout (#58), where a directory scan cannot. It
 * also needs no `which` to exist, and nothing in `cmd` reaches a shell.
 * A name with a separator is a path, as `which` treats it.
 */
function isInstalled(cmd, env = process.env) {
  if (typeof cmd !== "string" || !cmd) return false;
  const win = process.platform === "win32";
  const exts = win ? String(env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [""];
  const dirs = /[\\/]/.test(cmd) ? [""] : String(env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean);
  const hasExt = win && exts.some((e) => cmd.toLowerCase().endsWith(e.toLowerCase()));
  for (const dir of dirs) {
    for (const ext of hasExt ? ["", ...exts] : exts) {
      const file = path.join(dir, cmd + ext);
      try {
        if (!fs.statSync(file).isFile()) continue;
        if (!win) fs.accessSync(file, fs.constants.X_OK);
        return true;
      } catch (e) {
        // Not here, or not executable: keep looking.
      }
    }
  }
  return false;
}

// Convenience only - the wrapper runs any command, and "Custom command..."
// is the escape hatch for anything not listed. Entries are sorted so what is
// actually installed floats to the top, which is what lets this list grow
// without turning into a wall of things the user does not have.
// `hookTarget` is the id in hooks.js TARGETS, and it is the only thing that
// decides whether this tool gets the delivery and reactive questions. It is
// not the same string as `check`: Cursor's CLI is `cursor-agent` while its
// target id is `cursor`, which is exactly the kind of mismatch a second
// hand-kept list gets wrong.
const AI_TOOLS = [
  { name: "Claude Code", cmd: ["claude"], check: "claude", hookTarget: "claude" },
  { name: "Gemini CLI", cmd: ["gemini"], check: "gemini", hookTarget: "gemini" },
  { name: "Codex CLI", cmd: ["codex"], check: "codex", hookTarget: "codex" },
  { name: "Grok CLI", cmd: ["grok"], check: "grok", hookTarget: "grok" },
  { name: "Cursor CLI", cmd: ["cursor-agent"], check: "cursor-agent", hookTarget: "cursor" },
  { name: "GitHub Copilot CLI", cmd: ["copilot"], check: "copilot", hookTarget: "copilot" },
  { name: "Qwen Code", cmd: ["qwen"], check: "qwen", hookTarget: "qwen" },
  { name: "Windsurf", cmd: ["windsurf"], check: "windsurf", hookTarget: "windsurf" },
  { name: "Antigravity CLI", cmd: ["agy"], check: "agy", hookTarget: "antigravity" },
  { name: "Aider", cmd: ["aider"], check: "aider" },
  { name: "Ollama (Llama 3)", cmd: ["ollama", "run", "llama3"], check: "ollama" },
  { name: "Custom command...", cmd: null },
  { name: "💡 Smart light...", cmd: null, light: true },
  { name: "⚙️  Alerts & extras...", cmd: null, settings: true }
];

const GENRES = [
  { name: "☕ Lo-Fi Focus", desc: "Warm Rhodes electric piano & Kalimba drops", id: "lofi" },
  { name: "🌌 Chill Synthwave", desc: "'80s analog chorused pads & pulsing bass", id: "synthwave" },
  { name: "🕹️ Cozy 8-Bit", desc: "Filtered retro chiptune arpeggios", id: "8bit" },
  { name: "⚡ Melodic Electronic", desc: "Downtempo resonant plucks & tech pulse", id: "electronic" },
  { name: "🎷 Midnight Jazz", desc: "ii-V-I piano chords & walking upright bass", id: "jazz" },
  { name: "🎋 Zen Ambient", desc: "Meditative singing bowls & floating celestial pads", id: "zen" },
  { name: "🎹 Sparse Piano", desc: "Single struck notes & long silences — Satie-ish", id: "piano" },
  { name: "🏠 House", desc: "Soft four-on-the-floor & chord stabs", id: "house" },
  { name: "🔁 Dub Techno", desc: "Echoing chords over a muted pulse", id: "dubtechno" },
  { name: "🌀 Shoegaze Pads", desc: "Slow detuned washes, no drums", id: "shoegaze" },
  { name: "🔔 Gamelan", desc: "Interlocking bronze metallophones", id: "gamelan" },
  { name: "🎠 Music Box", desc: "High, unhurried tines", id: "musicbox" },
  { name: "🌫️ Deep Drone", desc: "Held chord of soft tones — no melody at all", id: "drone" },
  { name: "🌧️ Rain", desc: "Soft rain on a roof — no melody at all", id: "rain" },
  { name: "🌊 Ocean", desc: "A slow wave that swells and foams — no melody at all", id: "ocean" },
  { name: "🎲 Shuffle / Random", desc: "Picks a surprise vibe each time", id: "random" }
];


/**
 * One loop of a genre, started from inside the menu and replaced on each
 * press. Non-blocking: the menu stays interactive while it plays, so you can
 * page through the list and hear each one.
 *
 * The process is module-level rather than per-menu because there is only ever
 * one pair of speakers - a second press has to silence the first, or two
 * genres play over each other.
 */
let previewChild = null;

function stopPreview() {
  if (!previewChild) return;
  try {
    previewChild.kill();
  } catch (e) {
    // Already gone - the loop ended on its own.
  }
  previewChild = null;
}

function playPreview(genreId) {
  const { spawn } = require("child_process");
  const { detectPlayer, getAudioPath, resolveGenre, normalizeVolume, loadConfig, playbackDisabled } = require("./player");

  stopPreview();
  // A muted user pressing "p" is asking to hear something, the same as
  // `--preview` is - but a mute set for a call should still hold. Silence is
  // the safe read, and --status says why.
  if (playbackDisabled()) return;

  const backend = detectPlayer();
  if (!backend) return;

  const volume = normalizeVolume(loadConfig().volume, 0.4);
  const file = getAudioPath(resolveGenre(genreId), 2);
  previewChild = spawn(backend.cmd, backend.args(file, volume), { stdio: "ignore" });
  previewChild.on("error", () => { previewChild = null; });
}

function selectMenu(title, items, renderItem, { onPreview = null } = {}) {
  return new Promise((resolve) => {
    let selected = 0;
    const stdin = process.stdin;
    const stdout = process.stdout;

    if (!stdin.isTTY) {
      // Fallback if not an interactive terminal
      resolve(items[0]);
      return;
    }

    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");

    function render(firstTime = false) {
      if (!firstTime) {
        // Move cursor up to overwrite previous menu
        stdout.write(`\u001b[${items.length + 1}A`);
      }

      stdout.write(`\r\x1b[1m\x1b[36m${title}\x1b[0m\x1b[K\n`);
      for (let i = 0; i < items.length; i++) {
        const isSel = i === selected;
        const prefix = isSel ? "\x1b[32m❯ \x1b[1m" : "  \x1b[2m";
        const suffix = "\x1b[0m\x1b[K\n";
        stdout.write(`${prefix}${renderItem(items[i], i + 1, isSel)}${suffix}`);
      }
    }

    render(true);

    // A number that could still grow ("1" in a list of 16) waits this long
    // for its second digit.
    const DIGIT_WAIT_MS = 800;
    let typed = "";
    let timer = null;

    function choose() {
      cleanup();
      render();
      stdout.write("\n");
      resolve(items[selected]);
    }

    function onData(key) {
      clearTimeout(timer);
      const digits = typed;
      typed = "";

      if (key === "\u0003") {
        // Ctrl+C
        cleanup();
        process.exit(0);
      }

      // Auditioning is the whole reason the genre list is hard to choose from:
      // nine names and a one-line description each, and no way to hear any of
      // them without leaving the menu. A loop renders in ~150ms, so this is
      // just a keypress.
      if (onPreview && (key === "p" || key === "P")) {
        onPreview(items[selected]);
        return;
      }

      if (key === "\u001b[A") {
        // Up arrow
        selected = (selected - 1 + items.length) % items.length;
        render();
      } else if (key === "\u001b[B") {
        // Down arrow
        selected = (selected + 1) % items.length;
        render();
      } else if (key === "\r" || key === "\n") {
        // Enter
        cleanup();
        stdout.write("\n");
        resolve(items[selected]);
      } else if (/^\d+[\r\n]*$/.test(key)) {
        // Direct number selection; digits that make no entry start over.
        const valid = (n) => n >= 1 && n <= items.length;
        const entered = /[\r\n]$/.test(key);
        const now = key.trim();
        const text = valid(Number(digits + now)) ? digits + now : now;
        const num = Number(text);
        if (!valid(num)) return;
        selected = num - 1;
        if (entered || num * 10 > items.length) return choose();
        typed = text;
        render();
        timer = setTimeout(choose, DIGIT_WAIT_MS);
      }
    }

    function cleanup() {
      clearTimeout(timer);
      if (onPreview) stopPreview();
      stdin.removeListener("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
    }

    stdin.on("data", onData);
  });
}

/**
 * Splits a command line into argv, keeping quoted arguments intact so
 * `claude --append-system-prompt "be brief"` stays three tokens, not four.
 * Tokens are passed to spawn() as argv, never through a shell.
 */
function tokenizeCommand(input) {
  const tokens = [];
  let current = "";
  let started = false;
  let quote = null;

  for (const ch of input.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
    } else {
      current += ch;
      started = true;
    }
  }

  if (started) tokens.push(current);
  return tokens;
}

function promptCustomCommand() {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });

    rl.question("\x1b[1mEnter command to wrap with music:\x1b[0m ", (answer) => {
      rl.close();
      const parts = tokenizeCommand(answer);
      resolve(parts.length > 0 ? parts : ["echo", "No command specified"]);
    });
  });
}

const VOLUMES = [
  { name: "☕ Normal (40%)", desc: "Balanced focus background [Default]", vol: 0.40 },
  { name: "🤫 Quiet (25%)", desc: "Discreet focus / open office", vol: 0.25 },
  { name: "🌙 Whisper (15%)", desc: "Ultra-gentle / headphones / late night", vol: 0.15 },
  { name: "📢 Loud (75%)", desc: "Audible across the room", vol: 0.75 }
];

/**
 * Which target's hooks this menu entry can install, or null for the tools that
 * only get the wrapper - and so have no delivery choice worth asking about.
 *
 * Read out of hooks.js TARGETS rather than listed again here. A hand-kept copy
 * is how Grok became a fully supported hook target - its own file, its own
 * event names, a row in the README - that this menu could never install for:
 * picking it offered the wrapper and nothing else. Deriving it means adding a
 * target wires up the menu too, or fails loudly on a typo'd id.
 *
 * Required lazily: hooks.js reaches back into this module for isInstalled().
 */
function hookTargetOf(tool) {
  if (!tool || !tool.hookTarget) return null;
  const { TARGETS } = require("./hooks");
  if (!TARGETS[tool.hookTarget]) {
    throw new Error(
      `launcher entry '${tool.name}' names hook target '${tool.hookTarget}', ` +
      `which is not one of: ${Object.keys(TARGETS).join(", ")}`
    );
  }
  return tool.hookTarget;
}

// The same hooks with music off (#89). Saved, so it holds for every agent.
const SIGNALS_ONLY = {
  id: "signals",
  name: "Signals only",
  desc: "Hooks with no music: chimes and alerts, for every agent. Nothing starts"
};

const DELIVERY_FRESH = [
  {
    id: "hooks",
    name: "Agent hooks",
    desc: "Music follows the agent's thinking. Installs, then returns to your shell: nothing starts"
  },
  {
    id: "wrapper",
    name: "This session only",
    desc: "Music plays while the process lives - fine for one-shot commands"
  },
  SIGNALS_ONLY
];

// With hooks already installed, the wrapper plays nothing for an interactive
// claude - so offering "this session only" would be offering silence. The
// honest second option is to just launch, and to stop asking for a genre and
// volume the hooks are going to ignore.
const DELIVERY_INSTALLED = [
  {
    id: "launch",
    name: "Just launch it",
    desc: "Your installed hooks already handle the music"
  },
  {
    id: "hooks",
    name: "Reconfigure the hooks",
    desc: "Pick a new genre, volume or reactive setting. Nothing starts"
  },
  SIGNALS_ONLY
];

const REACTIVE = [
  { id: false, name: "Steady (recommended)", desc: "Intensity follows elapsed time, and stays ignorable" },
  { id: true, name: "Reactive", desc: "Intensity follows the tool in use - noticeable, by design" }
];

const NEXT_SPEAK = { off: "auto", auto: "always", always: "off" };

/**
 * The saved toggles that have no flag a person would think to look for:
 * banners, the spoken line, `vibe --announce`, music and the mute. One screen,
 * not a question per setting in the setup flow, which runs every time a tool
 * is picked. Enter flips the highlighted one and the list comes back with its
 * new value; every change is saved at once and lands on the next prompt, like
 * `vibe --genre`. A variable set in this shell outranks the saved value, so the
 * row says so rather than letting the toggle look dead.
 */
async function promptSettings() {
  const { loadConfig, saveConfig, muteState, setMuted, musicEnabled, muteOnCalls, DEFAULT_MUTE_MINUTES } = require("./player");
  const hooks = require("./hooks");
  const speech = require("./speech");

  for (;;) {
    const config = loadConfig();
    const pinned = (name) => (process.env[name] !== undefined ? ` (${name} is set in this shell and wins)` : "");
    const speak = speech.speakMode(process.env, config);
    const items = [
      { id: "notify", name: "Desktop banners", value: hooks.notifyEnabled(process.env, config) ? "on" : "off",
        desc: `name the project when a turn finishes or needs you${pinned("VIBE_NOTIFY")}` },
      { id: "speak", name: "Spoken announcements", value: speak,
        desc: `a voice names the project after the chime: off, auto (two or more sessions) or always${pinned("VIBE_SPEAK")}${speak !== "off" && !speech.voiceAvailable() ? " - no voice found on this machine" : ""}` },
      { id: "announce", name: "vibe --announce", value: hooks.announceEnabled(process.env, config) ? "on" : "off",
        desc: `the chime for CI runs and scripts${pinned("VIBE_ANNOUNCE")}` },
      { id: "music", name: "Music", value: musicEnabled() ? "on" : "off",
        desc: `off keeps the chimes, banners and events, and drops the music${pinned("VIBE_MUSIC")}` },
      { id: "calls", name: "Quiet on calls", value: muteOnCalls(process.env, config) ? "on" : "off",
        desc: `pause everything while an app uses the microphone, resume after${pinned("VIBE_MUTE_ON_CALLS")}` },
      { id: "mute", name: "Mute", value: muteState() !== null ? "on" : "off",
        desc: `silence everything for ${DEFAULT_MUTE_MINUTES} minutes (vibe --unmute ends it)` },
      { id: "done", name: "Done", value: "", desc: "" }
    ];

    const chosen = await selectMenu(
      "Alerts & extras  \x1b[0m\x1b[90m(Enter flips the highlighted one)\x1b[0m",
      items,
      (item, num) => item.id === "done"
        ? `${num}. ${item.name}`
        : `${num}. ${item.name}: ${item.value === "off" ? "\x1b[33moff\x1b[0m" : `\x1b[32m${item.value}\x1b[0m`} \x1b[90m— ${item.desc}\x1b[0m`
    );

    if (chosen.id === "done") break;
    if (chosen.id === "notify") saveConfig({ notify: chosen.value !== "on" });
    else if (chosen.id === "speak") saveConfig({ speak: NEXT_SPEAK[chosen.value] });
    else if (chosen.id === "announce") saveConfig({ announce: chosen.value !== "on" });
    else if (chosen.id === "music") saveConfig({ music: chosen.value !== "on" });
    else if (chosen.id === "calls") saveConfig({ muteOnCalls: chosen.value !== "on" });
    else if (chosen.id === "mute") {
      if (chosen.value === "on") setMuted(false);
      else {
        setMuted(true, DEFAULT_MUTE_MINUTES);
        hooks.stopDaemon({ keepSessions: true }); // silence what is playing now, not just the next prompt
      }
    }
  }
  console.log("\n\x1b[32m✔ Saved.\x1b[0m Changes apply from your next prompt. Nothing was started.\n");
}

/** A command on this terminal, to its exit code. Ctrl+C is the child's to answer. */
function runHere(cmd, args) {
  const wait = () => {};
  process.on("SIGINT", wait);
  return new Promise((resolve) => {
    // npm's global commands are .cmd files on Windows; every argument here is fixed.
    const child = require("child_process").spawn(cmd, args, { stdio: "inherit", shell: process.platform === "win32" });
    child.on("error", () => resolve(1));
    child.on("close", (code) => resolve(code === null ? 1 : code));
  }).finally(() => process.removeListener("SIGINT", wait));
}

/**
 * The optional vibeaudio-light package: says what it is, installs it only on a
 * yes, and hands over to its own menu. Resolves to an exit code.
 */
async function promptLight() {
  if (!isInstalled("vibeaudio-light")) {
    console.log(
      "\x1b[1mvibeaudio-light\x1b[0m sets a smart bulb to what your agents are doing, so you can see it without sound:\n" +
      "blue while they work, orange when one needs you, red when one is stuck, green when they finish.\n\n" +
      "It is a separate, optional package. VibeAudio works the same without it.\n" +
      "\x1b[90mNanoleaf Essentials bulbs work over Bluetooth. Hue, Govee, Matter, Apple Home and others are experimental.\x1b[0m\n"
    );
    const { id } = await selectMenu("Install it?", [
      { id: "install", name: "Install it and set up the light", desc: "runs npm i -g vibeaudio-light" },
      { id: "no", name: "Not now", desc: "nothing is installed" }
    ], (item, num) => `${num}. ${item.name} \x1b[90m— ${item.desc}\x1b[0m`);
    if (id === "no") return 0;
    if ((await runHere("npm", ["i", "-g", "vibeaudio-light"])) !== 0 || !isInstalled("vibeaudio-light")) {
      console.error("\x1b[31m[vibeaudio] vibeaudio-light was not installed.\x1b[0m npm's message is above. To try it yourself: npm i -g vibeaudio-light");
      return 1;
    }
  }
  return runHere("vibeaudio-light", []);
}

/**
 * `hooksInstalledFor` is asked about the tool the user picked, not about
 * Claude: the caller cannot know which tool that is until this menu runs, and
 * answering for Claude every time told a Grok user with Grok hooks already
 * installed that they had none.
 */
async function promptInteractive({ hooksInstalledFor = () => false } = {}) {
  console.log(`\n\x1b[1m\x1b[35m🎧 VibeAudio — Interactive AI Launcher\x1b[0m\n`);

  // 1. Select AI Tool
  const toolsWithStatus = AI_TOOLS.map((t) => ({
    ...t,
    installed: t.check ? isInstalled(t.check) : null
  }));

  // Installed tools first, "Custom command..." last, each group keeping the
  // order above. A stable sort is required for that, which Node guarantees.
  const rank = (t) => (t.installed === true ? 0 : t.installed === false ? 1 : 2);
  toolsWithStatus.sort((a, b) => rank(a) - rank(b));

  const selectedTool = await selectMenu(
    "Which AI companion would you like to launch?",
    toolsWithStatus,
    (item, num) => {
      if (item.light) return `${num}. ${item.name} ${isInstalled("vibeaudio-light") ? "\x1b[32m[✓ installed]\x1b[0m" : "\x1b[90m(optional add-on: a bulb shows what your agents are doing)\x1b[0m"}`;
      const status = item.installed === true ? " \x1b[32m[✓ installed]\x1b[0m" : item.installed === false ? " \x1b[90m(not found in PATH)\x1b[0m" : "";
      return `${num}. ${item.name}${status}`;
    }
  );

  if (selectedTool.settings) {
    await promptSettings();
    return { settings: true };
  }
  if (selectedTool.light) return { light: true };

  let finalCmd = selectedTool.cmd;
  if (!finalCmd) {
    finalCmd = await promptCustomCommand();
  }

  // 2. How should the music be delivered?
  // Without this the menu asks for a genre and volume that installed hooks
  // then ignore - three questions asked, one honoured.
  let delivery = "wrapper";
  const hookTarget = hookTargetOf(selectedTool);
  if (hookTarget) {
    const installed = hooksInstalledFor(hookTarget);
    const chosen = await selectMenu(
      installed ? "Hooks are already installed. What now?" : "How should the music run?",
      installed ? DELIVERY_INSTALLED : DELIVERY_FRESH,
      (item, num) => `${num}. ${item.name} \x1b[90m— ${item.desc}\x1b[0m`
    );
    delivery = chosen.id;
  }

  // Nothing downstream reads a genre or volume on this path, so don't ask for one.
  if (delivery === "launch") {
    return { cmd: finalCmd, installHooks: false, reactive: false };
  }

  // 3. Select Music Genre - not for signals only, which plays none.
  const signals = delivery === "signals";
  const hooked = signals || delivery === "hooks";
  const selectedGenre = signals ? null : await selectMenu(
    "Choose your sound vibe:  \x1b[0m\x1b[90m(press p to hear the highlighted one)\x1b[0m",
    GENRES,
    (item, num) => `${num}. ${item.name} \x1b[90m— ${item.desc}\x1b[0m`,
    { onPreview: (item) => playPreview(item.id) }
  );

  // 4. Select Volume Preset - not for signals only: chimes do not follow these presets.
  const selectedVolume = signals ? null : await selectMenu(
    "Choose your volume level:",
    VOLUMES,
    (item, num) => `${num}. ${item.name} \x1b[90m— ${item.desc}\x1b[0m`
  );

  // 5. Reactive is a hooks-only feature, so only offer it on that branch -
  // a control that does nothing is worse than no control.
  let reactive = false;
  if (delivery === "hooks") {
    const chosen = await selectMenu(
      "Should the music react to what the agent is doing?",
      REACTIVE,
      (item, num) => `${num}. ${item.name} \x1b[90m— ${item.desc}\x1b[0m`
    );
    reactive = chosen.id;
  }

  return {
    cmd: finalCmd,
    genre: selectedGenre ? selectedGenre.id : undefined,
    volume: selectedVolume ? selectedVolume.vol : undefined,
    installHooks: hooked,
    // Picking hooks with a genre turns music back on: a chosen genre that stays silent reads as broken.
    music: hooked ? !signals : undefined,
    // The menu asked about one tool, so it installs for that one - auto-detect
    // belongs to the bare --install-hooks flag, where nothing was chosen.
    hookTarget: hooked ? hookTarget : null,
    reactive
  };
}

module.exports = { promptInteractive, selectMenu, promptSettings, promptLight, tokenizeCommand, isInstalled, hookTargetOf, playPreview, stopPreview, AI_TOOLS };
