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

/**
 * Owns what the bulb should show. Two rules:
 *  - latest wins: a bulb change can take 5-10 s and a turn emits several events
 *    meanwhile, so states superseded in flight are dropped, never queued;
 *  - `done` / `failed` are held until the next non-idle event, then fall back to
 *    `idle` after `holdMs`. `--state` reports idle the moment the last session
 *    ends, so an idle never clears a held state early.
 */
class Light {
  constructor(driver, { holdMs = HOLD_MS, retryMs = RETRY_MS, log = () => {} } = {}) {
    Object.assign(this, { driver, holdMs, retryMs, log });
    this.want = null;
    this.shown = null;
    this.pumping = false;
    this.holdTimer = null;
    this.retryTimer = null;
    this.closed = false;
  }

  set(state) {
    if (this.closed || state === this.want) return;
    clearTimeout(this.holdTimer);
    this.want = state;
    if (HELD.has(state)) this.holdTimer = setTimeout(() => this.set("idle"), this.holdMs).unref();
    this.pump();
  }

  /** An event's state. Idle while holding done/failed changes nothing. */
  event(state) {
    if (state == null || (state === "idle" && HELD.has(this.want))) return;
    this.set(state);
  }

  /** A `vibe --state` poll: only ever moves an active state to idle (a crashed agent sends no event). */
  check(status) {
    if (status === "idle" && ["working", "stuck", "waiting"].includes(this.want)) this.set("idle");
  }

  async pump() {
    if (this.pumping) return;
    this.pumping = true;
    clearTimeout(this.retryTimer);
    while (!this.closed && this.want !== this.shown) {
      const target = this.want;
      try {
        await this.driver.setState(target);
        this.shown = target;
      } catch (e) {
        this.log(`could not set ${target}: ${e.message}; retrying in ${Math.round(this.retryMs / 1000)}s`);
        this.retryTimer = setTimeout(() => this.pump(), this.retryMs).unref();
        break;
      }
    }
    this.pumping = false;
  }

  /** Settle on idle (the bulb must not stay on `working` after we stop), then release the driver. */
  async close() {
    clearTimeout(this.holdTimer);
    clearTimeout(this.retryTimer);
    if (this.shown !== "idle") {
      try { await this.driver.setState("idle"); } catch (e) { this.log(`could not set idle: ${e.message}`); }
    }
    this.closed = true;
    await this.driver.close();
  }
}

module.exports = { STATES, HOLD_MS, mapEvent, Light };
