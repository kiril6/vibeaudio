"use strict";

const STATES = ["idle", "working", "waiting", "stuck", "done", "failed"];
// Same as MAX_DAEMON_MS in core: a session silent that long is a crashed agent.
const HOLD_MS = 15 * 60 * 1000;
const RETRY_MS = 30 * 1000;
const HELD = new Set(["done", "failed"]);

/**
 * One `vibe --events` line -> the state the bulb should show, or null to
 * ignore it. `status` is the most urgent state across sessions; `done` and
 * `failed` exist only here, when the last session finishes.
 */
function mapEvent(e) {
  if (!e || e.event === "announced" || !STATES.includes(e.status)) return null;
  if (e.event === "finished" && e.status === "idle") return e.outcome === "failure" ? "failed" : "done";
  return e.status;
}

const ANNOUNCED = { success: "done", failure: "failed", attention: "waiting" };

/** The short flash an event earns on a fast bulb, or null: one of several agents finished, or `vibe --announce`. */
function flashFor(e) {
  if (!e) return null;
  if (e.event === "finished" && e.status === "working") return e.outcome === "failure" ? "failed" : "done";
  return e.event === "announced" && Object.hasOwn(ANNOUNCED, e.outcome) ? ANNOUNCED[e.outcome] : null;
}

// Share of the set brightness. States that need nothing from you stay dim; the rest get all of it.
const DIM = { working: 0.5, done: 0.5 };
const PULSE_LOW = 0.25;

/**
 * Owns what the bulb should show. The rules:
 *  - latest wins: a bulb change can take 5-10 s and a turn emits several events
 *    meanwhile, so states superseded in flight are dropped, never queued;
 *  - `done` / `failed` are held until the next non-idle event, then fall back to
 *    `idle` after `holdMs`. `--state` reports idle the moment the last session
 *    ends, so an idle never clears a held state early;
 *  - events, settings and timers only change fields and call pump(); frame()
 *    alone turns those fields into what the bulb shows.
 * Flashes and the pulse need a driver with `fast: true` (a change well under a second).
 */
class Light {
  constructor(driver, { brightness, on = true, holdMs = HOLD_MS, retryMs = RETRY_MS, flashMs = 3000,
    pulseAfterMs = 60000, pulseMs = 1000, demoMs = 2000, log = () => {}, onChange = () => {} } = {}) {
    Object.assign(this, { driver, brightness, on, holdMs, retryMs, flashMs, pulseAfterMs, pulseMs, demoMs, log, onChange });
    this.want = null; // from the agents
    this.flash = null;
    this.low = false; // the dark half of the pulse
    this.demoState = null;
    this.shown = null; // null: unknown, because nothing was sent yet or the last change failed
    this.shownKey = null;
    this.error = null;
    this.busy = false;
    this.running = null;
    this.closed = false;
  }

  /** What the bulb should show right now. Without a set brightness the driver uses its own. */
  frame() {
    const flash = this.on && !this.demoState && this.flash;
    const state = this.demoState || (this.on ? this.flash || this.want : "idle") || "idle";
    const share = flash ? 1 : (DIM[state] || 1) * (this.low && !this.demoState ? PULSE_LOW : 1);
    const level = this.brightness && Math.max(1, Math.round(this.brightness * share));
    return { state, level, key: state === "idle" ? state : `${state} ${level}` };
  }

  set(state) {
    if (this.closed || state === this.want) return;
    this.clearTimers();
    this.want = state;
    if (HELD.has(state)) this.holdTimer = setTimeout(() => this.set("idle"), this.holdMs).unref();
    if (state === "waiting" && this.driver.fast) {
      this.pulseTimer = setTimeout(() => {
        this.pulseTimer = setInterval(() => {
          if (this.error) return; // the retry is on its own clock
          this.low = !this.low;
          this.pump();
        }, this.pulseMs).unref();
      }, this.pulseAfterMs).unref();
    }
    this.pump();
  }

  clearTimers() {
    clearTimeout(this.holdTimer);
    clearTimeout(this.pulseTimer); // clears an interval too
    this.low = false;
    this.endFlash();
  }

  endFlash() {
    clearTimeout(this.flashTimer);
    this.flashTimer = null;
    this.flash = null;
  }

  /** An event's state and flash. Idle while holding done/failed changes nothing. */
  event(state, flash = null) {
    if (state != null && !(state === "idle" && HELD.has(this.want))) this.set(state);
    if (!flash || !this.driver.fast || !this.on || this.demoState || this.closed) return;
    this.endFlash();
    this.flash = flash;
    this.pump();
  }

  /** The user's settings, applied at once. */
  configure({ brightness = this.brightness, on = this.on } = {}) {
    if (!on) this.endFlash();
    Object.assign(this, { brightness, on });
    this.pump();
  }

  /** Every colour in turn, even when switched off, then back to normal. */
  async demo() {
    if (this.demoState || this.closed) return;
    this.endFlash();
    for (const s of STATES.slice(1)) {
      this.demoState = s;
      await this.pump();
      if (this.error || this.closed) break;
      await new Promise((r) => setTimeout(r, this.demoMs));
    }
    this.demoState = null;
    await this.pump();
  }

  /** A `vibe --state` poll: only ever moves an active state to idle (a crashed agent sends no event). */
  check(status) {
    if (status === "idle" && ["working", "stuck", "waiting"].includes(this.want)) this.set("idle");
  }

  /** Bring the bulb to frame(). Resolves when it is there, or when a change failed. */
  pump() {
    if (!this.busy) this.running = this.settle();
    return this.running;
  }

  async settle() {
    this.busy = true;
    clearTimeout(this.retryTimer);
    while (!this.closed) {
      const { state, level, key } = this.frame();
      if (key === this.shownKey) break;
      if (this.shown === "idle") this.shown = null; // lighting it up takes seconds: `status` must not say "off" meanwhile
      try {
        await this.driver.setState(state, level);
        Object.assign(this, { shown: state, shownKey: key, error: null });
      } catch (e) {
        // The change may have landed without its reply, so nothing counts as shown.
        Object.assign(this, { shown: null, shownKey: null, error: e.message });
        this.endFlash();
        this.log(`could not set ${state}: ${e.message}; retrying in ${Math.round(this.retryMs / 1000)}s`);
        this.retryTimer = setTimeout(() => this.pump(), this.retryMs).unref();
        this.busy = false;
        this.onChange(this);
        return;
      }
      this.onChange(this);
    }
    this.busy = false; // in step with the check above: a change after it must start a new round
    // Counted from when it is visible: a bulb that was off takes seconds to reach.
    if (this.flash && !this.flashTimer && !this.closed) {
      this.flashTimer = setTimeout(() => { this.endFlash(); this.pump(); }, this.flashMs).unref();
    }
  }

  /** Settle on idle (the bulb must not stay on `working` after we stop), then release the driver. */
  async close() {
    this.closed = true;
    this.clearTimers();
    clearTimeout(this.retryTimer);
    await this.running; // `shown` is only true once the change on its way is over
    if (this.shown !== "idle") {
      try { await this.driver.setState("idle"); } catch (e) { this.log(`could not set idle: ${e.message}`); }
    }
    clearTimeout(this.retryTimer);
    await this.driver.close();
  }
}

module.exports = { STATES, HOLD_MS, mapEvent, flashFor, Light };
