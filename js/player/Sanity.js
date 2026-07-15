/* ============================================================
   Sanity.js  (Version 4)
   ------------------------------------------------------------
   A psychological "sanity" meter. It quietly drains while you're
   in the DARK (no flashlight, no nearby fixture) and drains faster
   when a monster is close. It recovers when you're safe and lit.

   As sanity falls below a threshold you start to HALLUCINATE —
   see figures that aren't there, hear whispers and breathing — and
   the screen creeps with a dark vignette. None of it can hurt you;
   it just makes you doubt everything you see and hear.

   This class is pure data. GameManager feeds it the world state;
   the Fear Director turns "severity" into fake sights/sounds; the
   UI turns it into the vignette.
   ============================================================ */

BR.Sanity = class {
  constructor() {
    this.cfg = BR.Config.sanity;
    this.value = this.cfg.max;
  }

  fraction() { return this.value / this.cfg.max; }

  /**
   * @param {number} dt
   * @param {boolean} lit         is the player currently in light?
   * @param {number}  monsterNear 0..1 proximity of the nearest REAL monster
   */
  update(dt, lit, monsterNear) {
    const c = this.cfg;
    let drain = 0;
    if (!lit) drain += c.darkDrain;
    drain += monsterNear * c.monsterDrain;

    if (drain > 0) this.value -= drain * dt;
    else this.value += c.regen * dt;

    this.value = Math.max(0, Math.min(c.max, this.value));
    return this.value;
  }

  /** 0 (fine) .. 1 (completely gone) — drives hallucination frequency + vignette. */
  severity() {
    const t = this.cfg.hallucinationThreshold;
    return this.value >= t ? 0 : (t - this.value) / t;
  }

  reset() { this.value = this.cfg.max; }
};
