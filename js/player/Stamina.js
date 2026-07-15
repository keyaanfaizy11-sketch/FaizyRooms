/* ============================================================
   Stamina.js
   ------------------------------------------------------------
   The sprint "battery". This class knows nothing about the player,
   the camera, or Three.js — it only tracks a number going up and
   down according to the rules in the brief. Keeping it isolated
   like this makes it easy to test and reuse.

   RULES IMPLEMENTED HERE:
   • Sprinting drains stamina over time.
   • You can only sprint while stamina > 0.
   • Hit 0 and you're "locked out" — forced to walk until you've
     regenerated at least `minToSprint`.
   • Stamina regenerates while walking/standing, after a short delay.
   • Everything is frame-rate independent (scaled by delta time `dt`).
   ============================================================ */

BR.Stamina = class {
  constructor(config) {
    this.cfg = config;               // the BR.Config.stamina block
    this.max = config.max;
    this.current = config.max;       // start full
    this._regenTimer = 0;            // counts down the delay before regen
    this.locked = false;             // true after hitting 0 (forces walking)
  }

  /** 0..1 value, perfect for driving the HUD bar width. */
  fraction() {
    return this.current / this.max;
  }

  /**
   * Advance the stamina simulation by one frame.
   *
   * @param {number} dt          - seconds since last frame.
   * @param {boolean} wantsSprint - is the player trying to sprint AND moving?
   * @returns {boolean} whether the player is ACTUALLY sprinting this frame.
   */
  update(dt, wantsSprint) {
    let sprinting = false;

    // Can we sprint? Need the intent, some stamina left, and no lockout.
    if (wantsSprint && this.current > 0 && !this.locked) {
      sprinting = true;
      this.current -= this.cfg.drainRate * dt;
      // Reset the regen delay so stamina doesn't refill the instant we stop.
      this._regenTimer = this.cfg.regenDelay;

      if (this.current <= 0) {
        this.current = 0;
        this.locked = true;          // depleted — force a walk-recovery
      }
    } else {
      // Not sprinting: run down the delay timer, then regenerate.
      if (this._regenTimer > 0) {
        this._regenTimer -= dt;
      } else if (this.current < this.max) {
        this.current += this.cfg.regenRate * dt;
        if (this.current > this.max) this.current = this.max;
      }

      // Once we've recovered enough, allow sprinting again.
      if (this.locked && this.current >= this.cfg.minToSprint) {
        this.locked = false;
      }
    }

    return sprinting;
  }

  /** Refill to full — used when (re)starting a level. */
  reset() {
    this.current = this.max;
    this._regenTimer = 0;
    this.locked = false;
  }
};
