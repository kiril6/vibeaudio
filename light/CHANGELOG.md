# What's new in VibeAudio Light

The light is released on its own, apart from VibeAudio. Update it with `npm i -g vibeaudio-light`.

## 0.1.0 (2026-12-26)

First release.

- A smart bulb shows what your AI coding agents are doing: blue while one works, orange when one needs you, red when one is stuck, green when the last one finishes, violet when it fails.
- Nanoleaf Essentials bulbs work directly over Bluetooth, with no hub and no Home Assistant (`nanoleaf-ble`). This is the only driver that has run on a real bulb, on a Mac.
- The other drivers are experimental: `shortcuts`, `matter`, `nanoleaf`, `hue`, `govee`, `ble` and `homekit-switch`.
- `vibeaudio-light` opens a menu that connects your bulb and shows every colour.
- `brightness`, `on`, `off`, `test` and `status` reach a light that is already running.
- `vibeaudio-light login on` starts it at every login on a Mac.
