# vibeaudio-light

Shows what your AI coding agents are doing on a smart bulb: a colour per state (`idle`, `working`, `waiting`, `stuck`, `done`, `failed`), so you can see which agent needs you without sound. A companion to [vibeaudio](https://github.com/kiril6/vibeaudio#readme): it follows `vibe --events`, so you only need `vibe --install-hooks`.

**[See it in colour on the VibeAudio Light page](https://kiril6.github.io/vibeaudio/light/)**

[![Five bulbs: working is blue, needs you is orange, stuck is red, finished is green, failed is violet](https://kiril6.github.io/vibeaudio/light/states.png)](https://kiril6.github.io/vibeaudio/light/)

**Status: one driver has run on a bulb: `nanoleaf-ble`, on one Nanoleaf Essentials A19 (NL45).** `shortcuts` is written; every other driver below is **experimental** and has not run on a device. Checked without a bulb: `matter` against a real `matter-server`, `homekit-switch` against real `hap-nodejs` (publish, update, unpublish; not paired), `govee` over real local UDP. `nanoleaf`, `hue` and `ble` were tested against fakes only, and their request formats are from memory and the cited projects' docs, not a device. This README records bulb, OS, Node and latency per driver once someone has run it.

| Driver | Bulb | Computer | Measured |
|---|---|---|---|
| `nanoleaf-ble` | Nanoleaf Essentials A19, NL45, firmware 3.0.2 | macOS 27.2.1, Node 24.19, `@stoprocent/noble` 2.8.0, about -55 dBm | 0.1-0.2 s a change while a turn runs; about 3.1 s for the first colour after `idle`; 3-4 s for the first one after `start`, up to about 13 s when the bulb is heard late |

**Have another light? Testers wanted:** [Philips Hue](https://github.com/kiril6/vibeaudio/issues/142), [Govee](https://github.com/kiril6/vibeaudio/issues/143), [Nanoleaf Wi-Fi panels](https://github.com/kiril6/vibeaudio/issues/144), [Bluetooth LED strips and bulbs](https://github.com/kiril6/vibeaudio/issues/145), [Matter bulbs](https://github.com/kiril6/vibeaudio/issues/146), [other Nanoleaf Essentials bulbs, Linux or Windows](https://github.com/kiril6/vibeaudio/issues/147), [anything in Apple Home](https://github.com/kiril6/vibeaudio/issues/148), [Home Assistant, which reaches Zigbee and others](https://github.com/kiril6/vibeaudio/issues/150). Each issue has the steps and what to report. No code needed.

**Your light is not listed? [Tell us which one should come next](https://github.com/kiril6/vibeaudio/issues/151).**

Questions and ideas → [Discussions](https://github.com/kiril6/vibeaudio/discussions). Bugs → [Issues](https://github.com/kiril6/vibeaudio/issues/new/choose).

## Install

The light needs VibeAudio, which tells it what your agents are doing. New here? Install both and connect your agents:

```bash
npm i -g vibeaudio vibeaudio-light
vibe --install-hooks
```

Already use VibeAudio with your agents? Add only the light:

```bash
npm i -g vibeaudio-light
```

For a version that is not on npm, install from a checkout of the repository, in `light/`: `npm pack`, then `npm i -g ./vibeaudio-light-0.1.0.tgz`. Not `npm link` or `npm i -g .`: they link to the checkout, from where Node does not find a globally installed Bluetooth or HomeKit module.

Install globally, not through `npx`: a login service must not depend on an evictable cache.

## Set up your light

```bash
vibeaudio-light
```

A menu, like `vibe`'s own (which has it too, under **Smart light**). The first time it asks which light you have, walks you through that one (finding it, the button to press or the code to type), saves the setup and offers to show every colour. After that it starts the light (now, or at every login), changes the brightness, or switches it on and off. `vibeaudio-light init` runs only the setup. If a light is already set up, it is kept unless you say to replace it.

`vibeaudio-light help` lists the commands and what the colours mean. The sections below are per driver: what each needs, and the same setup as flags, for scripts.

## Set up the `shortcuts` driver (macOS, anything in Apple Home)

1. In Shortcuts, make one shortcut per state, each with the **Control Home** action and the colour you want: `vibe-idle`, `vibe-working`, `vibe-waiting`, `vibe-stuck`, `vibe-done`, `vibe-failed`.
2. `vibeaudio-light init --driver shortcuts` checks they exist and saves the choice to `~/.vibeaudio/light.json`.
3. `vibeaudio-light test` cycles through them and prints how long each took (a Bluetooth bulb can take 5-10 s).
4. `vibeaudio-light start` runs until Ctrl+C.

Reach: the Mac must be in Bluetooth range of the bulb, or a home hub must relay. The bulb stays in Apple Home; nothing is re-paired.

## Set up the `nanoleaf-ble` driver (experimental): Nanoleaf Essentials bulbs, no hub

Talks to the bulb directly over Bluetooth, using Nanoleaf's own protocol beside HomeKit's. No server, no Thread border router, no Apple ID.

1. `npm i -g @stoprocent/noble` (Bluetooth for Node, with prebuilt binaries for macOS, Linux and Windows). If npm warns that it skipped install scripts, ignore it: on macOS the prebuilt binary worked without them.
2. Switch the bulb on. `vibeaudio-light` then asks for the rest, and typing the code there keeps it out of your shell history. With flags: `vibeaudio-light init --driver nanoleaf-ble --scan` lists the bulbs in range, each with a short ID.
3. `vibeaudio-light init --driver nanoleaf-ble --code <setup code>`: the digits printed on the bulb by the QR code, 8 on a HomeKit bulb and 11 on a Matter one, dashes optional. Add `--id <short ID>` if there are several bulbs, and `--brightness 1-100`. The code is not saved, but your shell may keep it in its history.
4. `vibeaudio-light test`, then `vibeaudio-light start`.

- **Pair once.** The bulb takes a limited number of pairings and only a factory reset frees them. To change the brightness later, use `vibeaudio-light brightness 60`, not `init`. `~/.vibeaudio/light.json` holds the token that controls the bulb and is readable only by you.
- **`idle` switches the bulb off**, so use it as a status lamp, not as the only light in a room.
- **Next to Apple Home: untested.** Nanoleaf's pairing is separate from HomeKit's, but nobody has run this driver on a bulb that is also in Apple Home. One user of the library it is ported from saw bulbs stop responding in Google Home.
- **Bulbs:** NL45 confirmed. The Matter ones (NL67, and NL53, NL54, NL65, NL70) use a variant tested only against a fake bulb. Firmware 5 and later speaks another protocol and is refused; strips and panels are not covered.
- **macOS kills a program that uses Bluetooth, without a message, when the app that started it does not declare Bluetooth use.** A Bluetooth scan started from Claude Code's own shell was killed this way; the terminal panel of the Claude desktop app works. If `vibeaudio-light` dies at once, start it from another terminal app.

The protocol comes from [ha-nanoleaf-ble](https://github.com/jorgediez/ha-nanoleaf-ble) by Jorge Diez (MIT); its licence is in the driver file.

## Set up the `matter` driver (experimental)

Any Matter colour light on Wi-Fi, or on Thread with a border router. The bulb stays in Apple Home: it is added to a second Matter fabric with a sharing code. Needs **Node 22.13 or newer** (built-in WebSocket) and the Mac on the same LAN as the bulb. The approach follows [VibeSignal for Matter](https://github.com/noahyoungs/vibesignal), which has run it on a Wi-Fi bulb.

1. Install and start the Matter controller (a local server, about 70 MB with its dependencies). Leave it running, or run it from a login service:
   ```bash
   npm i -g matter-server@1.4.0
   node "$(npm root -g)/matter-server/dist/esm/MatterServer.js" --storage-path ~/.vibeaudio/matter-server --listen-address 127.0.0.1
   ```
   Add `--primary-interface en0` (your network interface) if discovery fails.
2. In Apple Home, open the bulb's settings and choose *Turn On Pairing Mode* to get a sharing code. (macOS cannot commission over Bluetooth; the bulb must already be on the network.)
3. `vibeaudio-light init --driver matter --code <sharing code>`. Options: `--url`, `--endpoint` (default 1), `--brightness` 1-100 (default 100). For a node already commissioned, use `--node <id>` instead of `--code`.
4. `vibeaudio-light test`, then `vibeaudio-light start`.

Colours: working blue, waiting orange, stuck red, done green, failed violet, idle off. macOS may ask for Local Network permission the first time.

## Other drivers (all experimental, none run on a device)

Colours, where the driver sets them: working blue, waiting orange, stuck red, done green, failed violet, idle off. Every driver but `shortcuts` and `homekit-switch` takes `--brightness 1-100`. `init` prints each driver's reach when it saves.

| Driver | Setup | Notes |
|---|---|---|
| `nanoleaf` | `init --driver nanoleaf --host <ip>` after holding the power button 5-7 s (token via `POST /api/v1/new`, 30 s window), or `--token <t>` | Panels, Canvas, Shapes, Elements, Lines; port 16021, same LAN. Matter Wi-Fi Essentials: sources disagree. |
| `hue` | `init --driver hue --bridge <ip>` after pressing the Bridge's link button, or `--user <u>`; `--light <id>` for one light (default: all) | The Bridge's local HTTP API (v1, plain http). |
| `govee` | `init --driver govee` scans the LAN (multicast 239.255.255.250:4001), or `--ip <ip>` | Needs LAN control switched on for the light in the Govee app. Lights only. |
| `ble` | `npm i -g @abandonware/noble` (native), `init --driver ble --scan`, then `--id <id> [--kind elk\|triones]` | ELK-BLEDOM and Triones/HappyLighting. Bluetooth permission for the process; clones vary. |
| `homekit-switch` | `init --driver homekit-switch`, `npm i -g hap-nodejs`, run `start`, add "VibeAudio Light" in Home with the PIN `init` prints | Six virtual switches, one on. You add the automations that set the bulb's colour. Needs `start` to keep running. |

## What the light shows

| What happens | Light |
|---|---|
| An agent is working | Blue, half brightness |
| An agent needs you | Orange |
| It still needs you after a minute | Orange, slow pulse * |
| An agent is stuck | Red |
| One agent finishes, others still work | Green flash, 3 s (violet if it failed) * |
| The last agent finishes | Green, half brightness, up to 15 minutes |
| The last turn fails | Violet, up to 15 minutes |
| `vibe --announce` | 3 s flash: green, violet or orange by `--outcome` * |
| Esc, or nothing running | Off |

\* Only on a bulb that changes in well under a second, so with `nanoleaf-ble` today. "Half" is half of the brightness you set. `shortcuts` and `homekit-switch` leave colour and brightness to Apple Home.

## Control it while it runs

```bash
vibeaudio-light brightness 60    # 1-100
vibeaudio-light off              # stay dark until `on`, also after a restart
vibeaudio-light on
vibeaudio-light test             # every colour in turn
vibeaudio-light status           # what is set and what is showing (--json for scripts)
```

They change `~/.vibeaudio/light.json`; a running `start` picks it up at once, and without one they apply at the next `start`. In Claude Code the [`/vibeaudio` mod](https://github.com/kiril6/vibeaudio#vibeaudio-instant-controls-and-a-pane-claude-code-mod) has the same controls: a **Light** card in its pane, and `/vibeaudio light 60`, `on`, `off` or `test`. The card appears once `vibeaudio-light` is installed and set up. `vibe --status`, `vibe --doctor` and `vibe --dashboard` show what the bulb is doing as well. It cannot start the light: macOS kills Bluetooth started from Claude Code, so run `vibeaudio-light start` in a terminal.

## Start at login (macOS)

```bash
vibeaudio-light login on     # start it now, and at every login
vibeaudio-light login off    # stop it, and no longer start it
```

It writes one LaunchAgent, `~/Library/LaunchAgents/io.github.kiril6.vibeaudio-light.plist`, and the light's messages go to `~/.vibeaudio/light.log`. Stop a `start` in a terminal first: only one can hold the bulb.

- **Bluetooth drivers:** macOS asks once whether `node` may use Bluetooth. The permission belongs to `node`, so allowing it lets any script that this `node` runs in the background use Bluetooth. Change it in System Settings, Privacy & Security, Bluetooth.
- **After you change the Node version** (nvm, mise and the like), install the package again and run `login on` again: the saved paths point at the old one.
- **It is not restarted if it stops by itself**, until the next login or `login on`. `vibeaudio-light status` says whether it runs.
- **Before you uninstall**, run `vibeaudio-light login off`, then `npm rm -g vibeaudio-light`.

Linux and Windows: not built. Run `vibeaudio-light start` from your own service or autostart.

## Behaviour

- Only one `start` runs at a time; a second one says so and exits.
- Latest state wins: changes superseded while the bulb is slow are dropped, not queued.
- `done` / `failed` show when the last session finishes and stay until the next event, falling back to `idle` after 15 minutes.
- `vibe --events` is restarted if it exits; `vibe --state` is checked every minute so a crashed agent does not leave the bulb on `working`.
- On Ctrl+C, SIGTERM or a closed terminal the bulb is set to `idle`, for 15 s at most; a second Ctrl+C quits at once. If the bulb is unreachable, `start` logs and retries every 30 s.

Not built yet: start at login on Linux and Windows, and running `matter-server` as a service. See issue #127.

Inspired by [VibeSignal](https://github.com/yzhao062/vibesignal) and its Matter fork [noahyoungs/vibesignal](https://github.com/noahyoungs/vibesignal) (BSD-2-Clause); no code is copied. VibeSignal's Matter commands (`device_command` on the Level Control and Color Control clusters) are the reference for this driver.
