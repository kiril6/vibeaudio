"use strict";
const readline = require("readline");
const { legend } = require("./colors");

const stopped = () => Object.assign(new Error("stopped; nothing was changed"), { stopped: true });

/** The index of the picked item: arrows and Enter, or its number, as in `vibe`'s launcher. */
function choose(title, items, input, output) {
  return new Promise((resolve, reject) => {
    let at = 0;
    const draw = (again) => {
      // One row an item, or the redraw below would land on the wrong line.
      const row = (t, i) => `${i === at ? "\x1b[32m❯ \x1b[1m" : "  \x1b[2m"}${`${i + 1}. ${t}`.slice(0, (output.columns || 80) - 3)}\x1b[0m\x1b[K\n`;
      output.write(`${again ? `\x1b[${items.length}A` : `\x1b[1m\x1b[36m${title}\x1b[0m\n`}${items.map(row).join("")}`);
    };
    const end = (finish) => {
      input.removeListener("data", onKey);
      input.setRawMode(false);
      input.pause();
      output.write("\n");
      finish();
    };
    const onKey = (key) => {
      const n = Number(key);
      if (key === "\u0003" || key === "\u0004") return end(() => reject(stopped()));
      if (key === "\r" || key === "\n") return end(() => resolve(at));
      if (key === "\x1b[A") at = (at + items.length - 1) % items.length;
      else if (key === "\x1b[B") at = (at + 1) % items.length;
      else if (/^[1-9]$/.test(key) && n <= items.length) at = n - 1;
      else return;
      draw(true);
      if (n) end(() => resolve(at));
    };
    input.setRawMode(true);
    input.setEncoding("utf8");
    input.on("data", onKey);
    input.resume();
    draw();
  });
}

/**
 * Questions on a terminal. One readline per question: a lasting one would take Ctrl+C
 * during a scan, and the keys meant for the colour test. Closing it unanswered
 * (Ctrl+C, Ctrl+D) rejects, or the process would end quietly with exit code 0.
 */
function terminal({ input = process.stdin, output = process.stdout } = {}) {
  const line = (prompt) => new Promise((resolve, reject) => {
    const rl = readline.createInterface({ input, output });
    let answer = null;
    rl.on("close", () => {
      if (answer !== null) return resolve(answer);
      output.write("\n");
      reject(stopped());
    });
    rl.question(prompt, (a) => { answer = a.trim(); rl.close(); });
  });
  const say = (text) => output.write(`${text}\n`);
  /** `check` returns what is wrong with an answer, or nothing. */
  const ask = async (question, { fallback = "", check = () => null } = {}) => {
    for (;;) {
      const answer = (await line(`${question}${fallback ? ` [${fallback}]` : ""}: `)) || fallback;
      const wrong = check(answer);
      if (!wrong) return answer;
      say(wrong);
    }
  };
  return {
    say, ask,
    enter: (text) => line(`${text} Then press Enter. `),
    yes: async (question, fallback) => /^y/i.test(await ask(`${question} (y/n)`, { fallback: fallback ? "y" : "n", check: (a) => (/^(y|yes|n|no)$/i.test(a) ? null : "Answer y or n.") })),
    choose: (question, items) => choose(question, items, input, output)
  };
}

const askBrightness = (ui, store, fallback) => ui.ask("Brightness, 1 to 100", {
  fallback, check: (a) => (/^\d+$/.test(a) && store.isLevel(Number(a)) ? null : "Type a whole number from 1 to 100.")
});

/**
 * `init` with no arguments. The driver asks for what its flags would have said, and its
 * answer is saved before anything else: a pairing token exists nowhere but in it.
 * `test` shows the colours and resolves to whether that worked; `login.on` starts it now and at
 * every login, where that is built.
 */
async function guide({ ui, drivers, store, test, login, platform = process.platform }) {
  if (store.exists()) {
    let cfg = null;
    try { cfg = store.readConfig(); } catch (e) { ui.say(`${e.message}. It may still hold a pairing.`); }
    if (cfg) {
      const { brightness } = store.settings(cfg);
      ui.say(`A light is already set up: ${cfg.driver}${brightness === null ? "" : `, ${brightness}%`}.`);
    }
    ui.say("Setting up another one forgets it, pairing included. A Nanoleaf Essentials bulb would have to be paired again, and it takes only a few pairings before a factory reset.");
    if (!(await ui.yes("Replace it?", false))) return ui.say("Kept as it is.");
    if (store.running()) throw new Error("the light is running. Stop it first (Ctrl+C where it runs, or: vibeaudio-light login off), then run init again");
  }

  const ids = Object.keys(drivers).filter((id) => drivers[id].platforms.includes(platform));
  ui.say("Only the Nanoleaf Essentials one has been tried on a real bulb so far.\n");
  const id = ids[await ui.choose("Which light do you have?", ids.map((i) => drivers[i].label))];
  const mod = drivers[id];
  ui.say(`Reach: ${mod.reach}\n`);
  const args = [];
  if (mod.brightness !== false) {
    args.push("--brightness", await askBrightness(ui, store, "100"));
  }
  let options;
  while (!options) {
    try { options = await mod.init(args, undefined, { ui }); } catch (e) {
      if (e.stopped) throw e;
      ui.say(`\n${e.message}`);
      if (!(await ui.yes("Try again?", true))) throw new Error("nothing was changed");
    }
  }
  store.write(store.CONFIG, { driver: id, options });
  ui.say(`Saved to ${store.CONFIG}.`);
  ui.say(`\n${legend()}\n`);
  // The setup is saved, so from here on stopping is only a no. In Home there are no colours yet.
  if (!mod.pairLater && await ui.yes("Show every colour on the bulb now?", true).catch(() => false) && !(await test())) {
    ui.say("That did not work. The setup is saved; try again with: vibeaudio-light test");
  }
  ui.say("It follows vibe's hooks (vibe --install-hooks, once).");
  if (login && await ui.yes("Start it now, and at every login?", false).catch(() => false)) return login.on();
  ui.say(`Next, in a terminal that stays open: vibeaudio-light start${login ? "\nOr now and at every login: vibeaudio-light login on" : ""}`);
}

/**
 * `vibeaudio-light` with no arguments. `run(cmd)` is this program again, for whatever may
 * use Bluetooth: the module cannot scan twice in one process, so `start` needs a fresh one.
 * Resolves to true when the user picked Start.
 */
async function menu({ ui, store, run, change, login }) {
  if (!store.exists()) {
    ui.say("A smart bulb that shows what your AI agents are doing. Nothing is set up yet.\n");
    if (!(await run("init"))) throw stopped();
  }
  for (;;) {
    const set = store.settings(store.readConfig());
    const items = [
      !store.running() && ["start", "Start: follow your agents until Ctrl+C"],
      ["test", "Show every colour"],
      set.brightness !== null && ["brightness", `Brightness: ${set.brightness}%`],
      set.on ? ["off", "Switch it off, and keep it dark until you switch it on"] : ["on", "Switch it on"],
      login && login.supported && (login.isOn() ? ["logout", "Stop it, and no longer start at login"] : !store.running() && ["login", "Start it now, and at every login"]),
      ["colours", "What the colours mean"],
      ["init", "Set up another light"],
      ["done", "Done"]
    ].filter(Boolean);
    const [id] = items[await ui.choose(`${store.describe()}. What next?`, items.map(([, text]) => text))];
    if (id === "done") return false;
    if (id === "start") return true;
    if (id === "colours") ui.say(`${legend()}\n`);
    else if (id === "brightness") await change("brightness", await askBrightness(ui, store, String(set.brightness)));
    else if (id === "on" || id === "off") await change(id);
    else if (id === "login" || id === "logout") await login.set(id === "login").catch((e) => ui.say(`${e.message}\n`));
    else await run(id);
  }
}

module.exports = { guide, menu, terminal };
