/* ============================================================
   Director.js  (Version 3)  —  the "Fear Director"
   ------------------------------------------------------------
   A horror-pacing system inspired by the way good horror games
   never leave you comfortable. On a randomized timer it triggers
   a psychological EVENT — most of which do NOT harm you. Their
   only job is to make you tense: a blackout, distant footsteps, a
   whisper, a phone ringing in an empty office, a silhouette
   darting across a far hallway.

   Events are:
     • randomized (you never know what's next),
     • spaced by a random interval (never on a predictable timer),
     • suppressed while the monster is actively chasing (that's
       already terrifying — no need to pile on),
     • location-aware, so sounds are panned from where they "happen".
   ============================================================ */

BR.Director = class {
  constructor(game) {
    this.game = game;
    this.cfg = BR.Config.director;
    this._timer = 0;
    this._lastEvent = "";
    this._ghost = null;        // pooled silhouette model
    this._ghostTween = null;
  }

  /** Called when a level (re)starts. */
  reset() {
    this._timer = this.cfg.warmup + this._interval();
    this._lastEvent = "";
    if (this._ghost) this._ghost.root.visible = false;
    this._ghostTween = null;
  }

  _interval() {
    return this.cfg.minInterval + Math.random() * (this.cfg.maxInterval - this.cfg.minInterval);
  }

  update(dt) {
    this._updateGhost(dt);

    // Don't add scares on top of an active chase.
    const e = this.game.level.enemies[0];
    if (e && e.state === "chasing") { this._timer = Math.max(this._timer, 4); return; }

    this._timer -= dt;
    if (this._timer <= 0) {
      this._fire();
      this._timer = this._interval();
    }
  }

  /* ---------- event selection ---------- */
  _fire() {
    // Weighted pool. Audio scares are common; big visual events are rare.
    const pool = [
      ["whisper", 3], ["footsteps", 3], ["breathing", 2], ["banging", 2],
      ["phone", 1], ["scream", 1], ["flickerBurst", 2], ["blackout", 1],
      ["silence", 1], ["lightExplode", 1], ["silhouette", 1], ["doorCreak", 2],
    ];
    let total = 0; for (const [, w] of pool) total += w;
    let r = Math.random() * total, pick = pool[0][0];
    for (const [name, w] of pool) { r -= w; if (r <= 0) { pick = name; break; } }
    if (pick === this._lastEvent && Math.random() < 0.6) return; // avoid repeats
    this._lastEvent = pick;

    switch (pick) {
      case "whisper":      BR.audio.whisper(this._pan().pan); break;
      case "footsteps":    this._distantFootsteps(); break;
      case "breathing":    { const p = this._pan(); BR.audio.monsterBreath(p.pan, 0.14); } break;
      case "banging":      BR.audio.banging(this._pan().pan); break;
      case "phone":        BR.audio.phoneRing(this._pan().pan); break;
      case "scream":       BR.audio.distantScream(this._pan().pan); break;
      case "doorCreak":    BR.audio.doorOpen(); break;
      case "flickerBurst": this.game.level.flickerBurst(); break;
      case "blackout":     this.game.level.forceBlackout(2 + Math.random() * 2.5);
                           BR.audio.duckAmbient(2); break;
      case "silence":      BR.audio.duckAmbient(3); break;
      case "lightExplode": this.game.level.explodeNearestLight(this.game.player.position); break;
      case "silhouette":   this._spawnSilhouette(); break;
    }
  }

  /* ---------- helpers ---------- */

  /** Pan + volume for a sound coming from a random far spot in the level. */
  _pan() {
    const lvl = this.game.level, p = this.game.player;
    const c = lvl.randomFloorCell();
    const w = lvl.cellToWorld(c.cx, c.cz);
    const dx = w.x - p.position.x, dz = w.z - p.position.z;
    const dist = Math.hypot(dx, dz) || 1;
    const pan = (dx / dist) * Math.cos(p.yaw) + (dz / dist) * (-Math.sin(p.yaw));
    return { pan, vol: Math.max(0.06, Math.min(1, 1 - dist / 45)), x: w.x, z: w.z };
  }

  /** A sequence of footsteps approaching-ish from somewhere out of sight. */
  _distantFootsteps() {
    const info = this._pan();
    const steps = 4 + (Math.random() * 3 | 0);
    for (let i = 0; i < steps; i++) {
      setTimeout(() => BR.audio.monsterFootstep(info.pan, 0.18), i * 480);
    }
  }

  /* ---------- the silhouette (pooled) ---------- */
  _spawnSilhouette() {
    const lvl = this.game.level, p = this.game.player;
    // Find a floor cell 10–20 units away that is roughly in front and visible.
    let spot = null;
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    for (let t = 0; t < 24; t++) {
      const c = lvl.randomFloorCell();
      const w = lvl.cellToWorld(c.cx, c.cz);
      const dx = w.x - p.position.x, dz = w.z - p.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 9 || dist > 22) continue;
      const dot = (dx / dist) * fx + (dz / dist) * fz;
      if (dot < 0.25) continue;                         // must be ahead of us
      if (!lvl.hasLineOfSight(p.position.x, p.position.z, w.x, w.z)) continue;
      spot = { c, w }; break;
    }
    if (!spot) return;

    // Lazily create one dark, pooled silhouette model.
    if (!this._ghost) {
      this._ghost = new BR.MonsterModel({ height: 3.1, skin: 0x050505, eyeColor: 0x000000 });
      this.game.scene.add(this._ghost.root);
    }
    // Slide it across a perpendicular direction so it "passes through" the hall.
    const px = -fz, pz = fx;                            // perpendicular to view
    const from = { x: spot.w.x - px * 1.5, z: spot.w.z - pz * 1.5 };
    const to =   { x: spot.w.x + px * 1.5, z: spot.w.z + pz * 1.5 };
    this._ghost.root.position.set(from.x, 0, from.z);
    this._ghost.root.rotation.y = Math.atan2(px, pz);
    this._ghost.root.visible = true;
    this._ghostTween = { from, to, t: 0, dur: 0.9 };
    if (BR.audio) { const info = this._pan(); BR.audio.monsterFootstep(0, 0.12); }
  }

  /**
   * HALLUCINATIONS — driven by the player's sanity "severity" (0..1). The lower
   * your sanity, the more often you see figures that aren't there and hear
   * whispers/breathing with no source. All of it is harmless — that's the point.
   */
  updateHallucination(dt, severity) {
    if (severity <= 0) { this._hTimer = 3; return; }
    this._hTimer = (this._hTimer || 0) - dt * (0.5 + severity * 2.5);
    if (this._hTimer <= 0) {
      this._hTimer = 2 + Math.random() * 4;
      const r = Math.random();
      if (r < 0.4) this._spawnSilhouette();                       // a figure, then gone
      else if (r < 0.7 && BR.audio) BR.audio.whisper(this._pan().pan);
      else if (BR.audio) BR.audio.monsterBreath(this._pan().pan, 0.1);
    }
  }

  _updateGhost(dt) {
    if (!this._ghostTween || !this._ghost) return;
    const tw = this._ghostTween;
    tw.t += dt;
    const s = Math.min(1, tw.t / tw.dur);
    this._ghost.root.position.x = tw.from.x + (tw.to.x - tw.from.x) * s;
    this._ghost.root.position.z = tw.from.z + (tw.to.z - tw.from.z) * s;
    this._ghost.update(dt, 1, false);
    if (s >= 1) { this._ghost.root.visible = false; this._ghostTween = null; }
  }
};
