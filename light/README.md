# vibeaudio-light

Shows what your AI coding agents are doing on a smart bulb: a colour per state (`idle`, `working`, `waiting`, `stuck`, `done`, `failed`), so you can see which agent needs you without sound. A companion to [vibeaudio](../README.md): it follows `vibe --events`, so you only need `vibe --install-hooks`.

**Status: the `shortcuts` driver is written but not yet run on a bulb.** Nothing here has been timed on hardware; this README records bulb, macOS, Node and latency once it has.

## Install

```bash
npm i -g vibeaudio vibeaudio-light
vibe --install-hooks
```

Install globally, not through `npx`: a login service must not depend on an evictable cache.

## Set up the `shortcuts` driver (macOS, anything in Apple Home)

1. In Shortcuts, make one shortcut per state, each with the **Control Home** action and the colour you want: `vibe-idle`, `vibe-working`, `vibe-waiting`, `vibe-stuck`, `vibe-done`, `vibe-failed`.
2. `vibeaudio-light init` checks they exist and saves the choice to `~/.vibeaudio/light.json`.
3. `vibeaudio-light test` cycles through them and prints how long each took (a Bluetooth bulb can take 5-10 s).
4. `vibeaudio-light start` runs until Ctrl+C.

Reach: the Mac must be in Bluetooth range of the bulb, or a home hub must relay. The bulb stays in Apple Home; nothing is re-paired.

## Behaviour

- Latest state wins: changes superseded while the bulb is slow are dropped, not queued.
- `done` / `failed` show when the last session finishes and stay until the next event, falling back to `idle` after 15 minutes.
- `vibe --events` is restarted if it exits; `vibe --state` is checked every minute so a crashed agent does not leave the bulb on `working`.
- On Ctrl+C or SIGTERM the bulb is set to `idle`. If the bulb is unreachable, `start` logs and retries every 30 s.

Not built yet: start at login (LaunchAgent / systemd / Task Scheduler), and the `nanoleaf`, `matter`, `hue`, `govee`, `ble` and `homekit-switch` drivers. See issue #127.

Inspired by [VibeSignal](https://github.com/yzhao062/vibesignal) and its Matter fork [noahyoungs/vibesignal](https://github.com/noahyoungs/vibesignal) (BSD-2-Clause); no code is copied.
