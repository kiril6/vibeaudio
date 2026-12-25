# `nanoleaf-ble`: Nanoleaf Essentials bulbs over Bluetooth, no server

Status: **approved** on 2026-12-25. No driver code yet. Step 1 is done: the bulb is an NL45 on firmware 3.0.2. Step 2 is half done: direct control works with the upstream library, Apple Home next to it is untested.
Issue: [#127](https://github.com/kiril6/vibeaudio/issues/127). Builds on [#135](https://github.com/kiril6/vibeaudio/pull/135).

## Why

A Nanoleaf Essentials bulb should show what the coding agents are doing: which one is working, and above all when one is waiting for its user. It has to work for someone with a bulb and a computer, with no home automation server and no Thread border router. Most people who would install `vibeaudio-light` are in that position, and so is the first user.

## Goals

- `vibeaudio-light init --driver nanoleaf-ble --code <setup code>` pairs the bulb, and `start` follows the agents.
- The bulb stays in Apple Home and the Nanoleaf app. Nothing is reset or re-paired.
- Faster than the `shortcuts` driver, for which #127 expects 5-10 s per change.

## Not goals

- Nanoleaf scenes, effects, strips and panels.
- Reading the QR code with a camera. The digits are printed beside it.
- Home Assistant. See Approaches.

It would be a failure if the bulb dropped out of Apple Home, or if core `vibeaudio` gained a dependency.

## Approaches

| | For | Against |
|---|---|---|
| **1. Direct Bluetooth driver in `light/`** (chosen) | No server, no extra hardware, one install, useful to anyone with this bulb | We own about 150 lines of protocol code; the computer must be in Bluetooth range |
| 2. Home Assistant, `ha-nanoleaf-ble` and `ha-mcp` | No protocol code here; good for people who already run Home Assistant | An always-on machine, with Bluetooth or an ESP32 proxy near the bulb, to change one light |
| 3. `shortcuts` driver (in #135) | Already written; reaches anything in Apple Home | macOS only, slow over Bluetooth, six shortcuts made by hand |

`ha-mcp` lets an AI administer Home Assistant. It could create the automation once, but it does not belong in the path of every event. People who run Home Assistant are served by the webhook recipe in the main README, so approach 2 needs no driver.

### This reverses a decision in #127

#127 rejected direct Bluetooth because the bulb has one HomeKit pairing slot and Apple Home holds it. That is true of HomeKit, but Nanoleaf's firmware also has its own Bluetooth service next to HomeKit's, with its own pairing and token. [ha-nanoleaf-ble](https://github.com/jorgediez/ha-nanoleaf-ble) documents and uses it. One [NL45 owner](https://github.com/jorgediez/ha-nanoleaf-ble/issues/54) ran it in parallel with a HomeKit controller, which was connected over Thread. Running it next to Apple Home **over Bluetooth** is unproven, and is checked in step 2 below.

## Prior art

- **[ha-nanoleaf-ble](https://github.com/jorgediez/ha-nanoleaf-ble)** (MIT): the protocol reference. Users have tested it on the NL45 and the NL67. The driver is a JavaScript port of the small part we need, so the README credits it and its license notice is kept in the driver file.
- **[VibeSignal](https://github.com/yzhao062/vibesignal)** (BSD-2-Clause): the same idea for a USB busylight. Python, with its own hooks for Claude Code and Codex, and no Bluetooth. Nothing to reuse: `vibe --events` already covers more agents. Its red / blue / green / violet scheme matches ours, and it is already credited.
- `nanoleaf_lights` needs a Thread border router. `ha-leafstream` needs Wi-Fi. `nanoleaf-essentials-hass` targets Secretlab and wraps the Wi-Fi API library.

## Design

One new file, `light/src/drivers/nanoleaf-ble.js`, with the same `init` / `create` / `setState` / `close` shape as the other drivers. The controller, the event watcher and the colours are unchanged. "Latest state wins", the 15-minute `done` / `failed` hold and the 30 s retry come from the controller.

**Bluetooth library.** `@stoprocent/noble`, loaded only by this driver and installed by the user, as for `ble`. Version 2.8.0 ships prebuilt binaries for macOS, Linux and Windows. All cryptography uses Node's built-in `crypto`.

**Finding the bulb.** `init --driver nanoleaf-ble --scan` lists Nanoleaf bulbs in range with model and firmware. Both are in the Bluetooth advertisement (company ID `0x080B`), so this needs no pairing. The bulb is remembered by the device ID in the advertisement, because macOS hides Bluetooth addresses and the address can change.

**Pairing.** `--code` takes the digits printed by the QR code: 8 on a HomeKit bulb, 11 on a Matter bulb, dashes optional. The bulb returns a token, saved in `~/.vibeaudio/light.json`. The code itself is not saved. The token controls the bulb, so that file is written with mode `0600`.

**Protocol, firmware below 5.** X25519 key exchange, SHA-1 key derivation, then AES-128-CTR with one keystream shared by both directions. Requests and replies must alternate strictly; after any error the driver disconnects and logs in again. HomeKit models wrap commands in CoAP and write with PUT. Matter models send them bare and write with POST.

**Protocol, firmware 5 and later.** A different and larger protocol (SRP-6a, then AES-CCM or AES-CTR), confirmed upstream on one NL67. Built only if step 1 shows the first bulb needs it. Until then `init` refuses such a bulb with a message that says why.

**Connection.** Opened on the first state that lights the bulb and kept open until `idle`, so changes within a turn skip the connection set-up. At `idle` the driver switches the bulb off and disconnects, which leaves it free for the phone.

**`idle` switches the bulb off**, like every other driver. Restoring what the bulb showed before was considered and left out: scenes and white mode make a faithful restore a feature of its own. The bulb is therefore best used as a status lamp, not as the only light in a room.

**Errors a user can act on:** bulb not found, wrong code, no pairing slots left, Bluetooth off or not permitted, `noble` not installed.

**Bluetooth permission on macOS.** macOS kills a process that uses Bluetooth when the app responsible for it declares no Bluetooth usage text. Seen on 2026-12-25 with a Python scan: aborted (exit 134, crash report namespace `TCC`) when started from Claude Code's own shell, and fine from the Claude desktop app's Terminal panel. So `vibeaudio-light` may die without a message of its own, depending on what starts it. The README has to say this, and a start from a LaunchAgent has to be tested before start at login is promised for this driver.

## Security

- On firmware below 5 a pairing cannot be revoked except by a factory reset. `init` says so before it pairs.
- Tokens, setup codes and device IDs never appear in logs, test fixtures or issues.

## Order of work

Each hardware step can stop or change the plan, so they come before the code that depends on them.

1. **Scan. Done on 2026-12-25.** NL45 (HomeKit model, 8-digit code), firmware 3.0.2, hardware 2.3.5, about -55 dBm at the Mac. So the driver needs only the older, smaller protocol, and firmware 5 stays out. The same model and firmware is reported working upstream for three of four bulbs ([#41](https://github.com/jorgediez/ha-nanoleaf-ble/issues/41)); that reporter's bulbs also stopped responding in Google Home once connected over Bluetooth. Two earlier scans, before the bulb was switched on, found nothing.
   The bulb advertises as **not paired with HomeKit**, so Apple Home does not hold it at present, unlike what #127 assumes. The `shortcuts` fallback would need it added to Apple Home first.
2. **Prove it with the upstream script.** `nanoleaf_cli.py` from ha-nanoleaf-ble, on the Mac: identify, pair, change colour, and time each change. Then add the bulb to Apple Home and check that both work. If direct control fails, stop and return to approach 3. If only the combination fails, that breaks a goal above, so the maintainer decides whether the driver is still worth building.
   **Direct control: works, 2026-12-25.** Run from macOS with a short script on upstream's protocol library (not `nanoleaf_cli.py` itself). Connecting took 4.9 s the first time and 0.9 s the second; pairing took 2.5 s. Six colour changes over the open connection took 107-118 ms each, from sending to the bulb's reply, and the bulb reported the hue and saturation of `light/src/colors.js` back every time. That is one run of about 20 s: logging in again with the saved token, a long-held connection and range are untested, and the colours have not been confirmed by eye yet. **Apple Home next to it: not tested**, as the bulb is in no Apple Home.
3. **Write the driver**, test-first, against a fake bulb that implements the other side of the handshake.
4. **Run `init`, `test` and `start` on the bulb.** Record bulb, firmware, macOS, Node and latency in `light/README.md`.
5. **Update** `light/README.md`, `CLAUDE.md` and #127, including the reversed decision.

Start at login stays a separate item in #127.

## Tests

In `light/test/run.js`, with no hardware: key derivation and command encoding against fixed vectors, a full pair / login / set colour exchange with the fake bulb for both model families, recovery after a dropped reply, the wrong-code error, disconnect at `idle`, and the mode of `light.json`.

## Branches

`feat/smart-light-ha` is stacked on `feat/light-shortcuts-127` (#135). #135 merges into `light` first; this PR then targets `light`. `light` reaches `main` once drivers are confirmed on bulbs, as #127 already says.

## Left to the builder

Scan and reply timeouts, exact wording of messages, and how the file is split if firmware 5 support is added.
