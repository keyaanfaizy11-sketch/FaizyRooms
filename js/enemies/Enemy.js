/* ============================================================
   Enemy.js  —  BASE CLASS for every monster  (Version 2)
   ------------------------------------------------------------
   A proper 8-state finite state machine, and the V1 bugs fixed:

     • FIXED: chase speed is now FASTER than the player's walk, so
       it can actually catch you (you must SPRINT to escape — which
       burns stamina and makes noise). This was the #1 "not
       threatening" problem in V1.
     • FIXED: stuck detection — if the monster stops making progress
       it repaths / re-targets instead of freezing forever.
     • Commits to a chase the instant it has line of sight.

   STATES:
     idle → patrol → listening → investigating → searching
                 ↑                                   │
       returning ┘        chasing ⇄ (lost sight) ───┘
                            ↑
                    (sees you: instant)

   Senses:
     • VISION  = range + field-of-view cone + line-of-sight.
     • HEARING = your noise radius (sprinting is very loud).

   Subclasses set a `config` to define each creature's personality
   (vision-focused, hearing-focused, or "smart" — which predicts and
   flanks). See Level0Entity / Level1Entity / PoolroomsEntity.
   ============================================================ */

BR.Enemy = class {
  constructor(level, spawnCell, config) {
    this.level = level;
    this.scene = level.scene;

    this.cfg = Object.assign({
      patrolSpeed: 2.6,
      chaseSpeed: 4.4,          // > player walk (4.0): it CAN catch you now
      searchSpeed: 2.2,
      visionRange: 22,
      fov: Math.PI * 0.5,
      loseSightTime: 3.5,
      searchTime: 7,
      useVision: true,
      useHearing: false,
      hearingSensitivity: 1,
      smart: false,             // prediction + flanking + hiding-spot checks
      predictLead: 0.6,         // seconds of player velocity to lead by
      flankChance: 0.0,
      catchDist: 1.05,
      // model appearance
      height: 2.9,
      skin: 0xc9c3b4,
      eyeColor: 0x220000,
    }, config || {});

    const w = level.cellToWorld(spawnCell.cx, spawnCell.cz);
    this.pos = new THREE.Vector3(w.x, 0, w.z);
    this.spawnCell = { cx: spawnCell.cx, cz: spawnCell.cz };
    this.dir = { x: 0, z: 1 };
    this._yaw = 0;

    // FSM
    this.state = "patrol";
    this.lastKnown = null;
    this._t = { lose: 0, search: 0, repath: 0, state: 0, stuck: 0, flank: 0 };
    this.path = [];
    this._pathIndex = 0;
    this._lastPos = this.pos.clone();

    this.distanceToPlayer = Infinity;
    this.hasCaughtPlayer = false;
    this._lastStepSpeed = 0;      // how fast we moved this frame (drives walk anim)
    this._burst = 0;              // seconds of "sudden sprint" burst remaining
    this._stepT = 0;              // monster footstep audio timer
    this._breathT = 0;            // monster breathing audio timer
    this._frozenDur = 0;

    // Visual model.
    this.model = new BR.MonsterModel({
      height: this.cfg.height, skin: this.cfg.skin, eyeColor: this.cfg.eyeColor,
    });
    this.mesh = this.model.root;
    this.mesh.position.copy(this.pos);
    this.scene.add(this.mesh);
  }

  /* ==========================================================
     MAIN UPDATE
     ========================================================== */
  update(dt, player) {
    this.player = player;
    this._burst = Math.max(0, this._burst - dt);
    this.distanceToPlayer = Math.hypot(
      player.position.x - this.pos.x, player.position.z - this.pos.z
    );

    const sees = this._senseVision(player);
    const hears = this._senseHearing(player);

    // Global sense-driven transitions.
    if (sees) {
      this._enter("chasing");
      this.lastKnown = this._predictedTarget(player);
      this._t.lose = 0;
    } else if (hears && this.state !== "chasing") {
      this.lastKnown = { x: player.position.x, z: player.position.z };
      if (this.state !== "investigating") this._enter("investigating");
    }

    // Run the current state.
    switch (this.state) {
      case "idle":          this._idle(dt); break;
      case "patrol":        this._patrol(dt); break;
      case "listening":     this._listening(dt); break;
      case "investigating": this._investigate(dt); break;
      case "searching":     this._search(dt); break;
      case "chasing":       this._chase(dt, sees); break;
      case "lostTarget":    this._lost(dt); break;
      case "returning":     this._return(dt); break;
      case "frozen":        this._frozen(dt); break;
    }

    this._detectStuck(dt);
    this._emitSound(dt);      // footsteps + breathing you can HEAR before you see it

    if (this.distanceToPlayer < this.cfg.catchDist) this.hasCaughtPlayer = true;

    // Animate + orient the model.
    const speed01 = Math.min(1, this._lastStepSpeed / this.cfg.chaseSpeed);
    this.model.update(dt, speed01, this.state === "chasing");
    this.mesh.position.set(this.pos.x, 0, this.pos.z);
    this.mesh.rotation.y = this._yaw;
  }

  _enter(state) {
    if (this.state === state) return;
    this.state = state;
    this._t.state = 0;
    if (state === "searching") { this._t.search = this.cfg.searchTime; }
    else if (state === "chasing") { this._burst = BR.Config.ai.burstDuration; } // sudden sprint
    else if (state === "frozen") { this._frozenDur = 2.5 + Math.random() * 2.5; }
  }

  /** Chase speed, boosted during a burst. */
  _curChaseSpeed() {
    return this.cfg.chaseSpeed * (this._burst > 0 ? BR.Config.ai.burstMultiplier : 1);
  }

  /* ==========================================================
     SENSES
     ========================================================== */
  _senseVision(player) {
    if (!this.cfg.useVision) return false;
    if (this.distanceToPlayer > this.cfg.visionRange) return false;
    const toX = player.position.x - this.pos.x;
    const toZ = player.position.z - this.pos.z;
    const len = Math.hypot(toX, toZ) || 1;
    const dot = (toX / len) * this.dir.x + (toZ / len) * this.dir.z;
    if (dot < Math.cos(this.cfg.fov / 2)) return false;
    return this.level.hasLineOfSight(this.pos.x, this.pos.z, player.position.x, player.position.z);
  }

  _senseHearing(player) {
    if (!this.cfg.useHearing) return false;
    return this.distanceToPlayer <= player.noiseRadius * this.cfg.hearingSensitivity;
  }

  /** Smart enemies aim where you're GOING, not where you are. */
  _predictedTarget(player) {
    if (!this.cfg.smart) return { x: player.position.x, z: player.position.z };
    const lead = this.cfg.predictLead;
    const px = player.position.x + player.velocity.x * lead;
    const pz = player.position.z + player.velocity.z * lead;
    const c = this.level.worldToCell(px, pz);
    if (this.level.isWall(c.cx, c.cz)) return { x: player.position.x, z: player.position.z };
    return { x: px, z: pz };
  }

  /* ==========================================================
     STATES
     ========================================================== */
  _idle(dt) {
    this._lastStepSpeed = 0;
    this._t.state += dt;
    if (this._t.state > 1.2) this._enter("patrol");
  }

  _patrol(dt) {
    if (this._arrivedOrNoPath()) {
      // On reaching a point it may stand DEAD STILL (frozen), pause to LISTEN,
      // or pick a new destination — natural, unpredictable patrol behavior.
      const r = Math.random();
      if (r < BR.Config.ai.freezeChance) { this._enter("frozen"); return; }
      if (r < BR.Config.ai.freezeChance + 0.2) { this._enter("listening"); return; }
      const target = this._pickPatrolTarget();
      this._setGoalCell(target.cx, target.cz);
    }
    this._moveAlongPath(dt, this.cfg.patrolSpeed);
  }

  /** Stand completely, unnervingly still for a while. */
  _frozen(dt) {
    this._lastStepSpeed = 0;
    this._t.state += dt;
    if (this._t.state > this._frozenDur) this._enter("patrol");
  }

  _listening(dt) {
    this._lastStepSpeed = 0;
    this._t.state += dt;
    // Turn the head/body slowly while listening.
    this._yaw += dt * 0.6;
    this.dir.x = Math.sin(this._yaw); this.dir.z = Math.cos(this._yaw);
    if (this._t.state > 1.6) this._enter("patrol");
  }

  _investigate(dt) {
    if (!this.lastKnown) { this._enter("patrol"); return; }
    const c = this.level.worldToCell(this.lastKnown.x, this.lastKnown.z);
    if (this._arrivedOrNoPath()) {
      const here = this.level.worldToCell(this.pos.x, this.pos.z);
      if (here.cx === c.cx && here.cz === c.cz) { this._enter("searching"); return; }
      this._setGoalCell(c.cx, c.cz);
      if (this._arrivedOrNoPath()) { this._enter("searching"); return; } // unreachable
    }
    this._moveAlongPath(dt, this.cfg.chaseSpeed * 0.8);
  }

  _search(dt) {
    this._t.search -= dt;
    if (this._t.search <= 0) { this._enter("lostTarget"); return; }
    if (this._arrivedOrNoPath()) {
      const base = this.lastKnown
        ? this.level.worldToCell(this.lastKnown.x, this.lastKnown.z)
        : this.level.worldToCell(this.pos.x, this.pos.z);
      // Smart enemies check likely HIDING SPOTS (nooks with cover).
      const target = this.cfg.smart
        ? this._findHidingSpot(base.cx, base.cz, 4)
        : this._nearbyFloorCell(base.cx, base.cz, 3);
      this._setGoalCell(target.cx, target.cz);
    }
    this._moveAlongPath(dt, this.cfg.searchSpeed);
  }

  _chase(dt, sees) {
    if (sees) {
      // FINAL APPROACH: once we're within ~a cell of you and can see you,
      // steer STRAIGHT at your real position. (Grid pathing returns an empty
      // path inside the same cell, which used to leave us stuck ~2 units away
      // and unable to actually catch you — this closes that gap.)
      if (this.distanceToPlayer < this.level.cell * 1.3) {
        this._moveToward(this.player.position.x, this.player.position.z, dt, this._curChaseSpeed());
        this._faceToward(this.player.position.x, this.player.position.z, dt);
        return;
      }
      // Occasional unexpected burst of speed mid-chase — never feels scripted.
      if (Math.random() < dt * 0.35) this._burst = BR.Config.ai.burstDuration;
      this._t.repath -= dt;
      this._t.flank -= dt;
      // Occasionally FLANK: cut ahead of the player instead of chasing directly.
      let goal;
      if (this.cfg.smart && this._t.flank <= 0 && Math.random() < this.cfg.flankChance
          && this.distanceToPlayer > 6) {
        goal = this._flankCell();
        this._t.flank = 2.5;
      }
      if (this._t.repath <= 0 || this._arrivedOrNoPath()) {
        if (!goal) {
          const t = this._predictedTarget(this.player);
          goal = this.level.worldToCell(t.x, t.z);
        }
        this._setGoalCell(goal.cx, goal.cz);
        this._t.repath = BR.Config.ai.repathInterval;
      }
      this._moveAlongPath(dt, this._curChaseSpeed());
      // While close, face the player directly (menacing).
      if (this.distanceToPlayer < 4) this._faceToward(this.player.position.x, this.player.position.z, dt);
    } else {
      // Lost visual — keep going to last known, then search.
      this._t.lose += dt;
      if (this._t.lose >= this.cfg.loseSightTime) { this._enter("searching"); return; }
      if (this.lastKnown) {
        const c = this.level.worldToCell(this.lastKnown.x, this.lastKnown.z);
        if (this._arrivedOrNoPath()) this._setGoalCell(c.cx, c.cz);
        this._moveAlongPath(dt, this.cfg.chaseSpeed * 0.9);
      }
    }
  }

  _lost(dt) {
    this._lastStepSpeed = 0;
    this._t.state += dt;
    this._yaw += dt * 1.2;                      // scan around
    this.dir.x = Math.sin(this._yaw); this.dir.z = Math.cos(this._yaw);
    if (this._t.state > 1.5) this._enter("returning");
  }

  _return(dt) {
    if (this._arrivedOrNoPath()) {
      const here = this.level.worldToCell(this.pos.x, this.pos.z);
      if (here.cx === this.spawnCell.cx && here.cz === this.spawnCell.cz) {
        this._enter("patrol"); return;
      }
      this._setGoalCell(this.spawnCell.cx, this.spawnCell.cz);
    }
    this._moveAlongPath(dt, this.cfg.patrolSpeed);
  }

  /* ==========================================================
     TARGET SELECTION
     ========================================================== */
  _pickPatrolTarget() { return this.level.randomFloorCell(); }

  /** Aim to intercept the player ahead of their path (flanking). */
  _flankCell() {
    const p = this.player;
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);      // player's forward
    const lead = 5;
    let x = p.position.x + fx * lead;
    let z = p.position.z + fz * lead;
    const c = this.level.worldToCell(x, z);
    if (this.level.isWall(c.cx, c.cz)) return this.level.worldToCell(p.position.x, p.position.z);
    return c;
  }

  /** Prefer nooks with cover — where a scared player would hide. */
  _findHidingSpot(cx, cz, range) {
    let best = null, bestScore = -1;
    for (let tries = 0; tries < 16; tries++) {
      const nx = cx + ((Math.random() * (range * 2 + 1)) | 0) - range;
      const nz = cz + ((Math.random() * (range * 2 + 1)) | 0) - range;
      if (this.level.isWall(nx, nz)) continue;
      // Score = number of surrounding walls (more cover = better hiding spot).
      let walls = 0;
      for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]])
        if (this.level.isWall(nx + dx, nz + dz)) walls++;
      if (walls > bestScore) { bestScore = walls; best = { cx: nx, cz: nz }; }
    }
    return best || { cx, cz };
  }

  /* ==========================================================
     NAVIGATION
     ========================================================== */
  _setGoalCell(gcx, gcz) {
    const here = this.level.worldToCell(this.pos.x, this.pos.z);
    const path = this.level.findPath(here.cx, here.cz, gcx, gcz);
    this.path = path || [];
    this._pathIndex = 0;
  }

  _arrivedOrNoPath() { return !this.path || this._pathIndex >= this.path.length; }

  _moveAlongPath(dt, speed) {
    if (this._arrivedOrNoPath()) { this._lastStepSpeed = 0; return; }
    const cell = this.path[this._pathIndex];
    const target = this.level.cellToWorld(cell.cx, cell.cz);
    let dx = target.x - this.pos.x, dz = target.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < this.level.cell * 0.25) { this._pathIndex++; return; }
    dx /= dist; dz /= dist;
    this.pos.x += dx * speed * dt;
    this.pos.z += dz * speed * dt;
    this.level.resolveCollision(this.pos, 0.4);
    this._lastStepSpeed = speed;
    // Face travel direction unless a chase override already turned us.
    if (!(this.state === "chasing" && this.distanceToPlayer < 4)) this._faceDir(dx, dz, dt);
  }

  /** Steer directly toward a world point (used for the final chase lunge). */
  _moveToward(tx, tz, dt, speed) {
    let dx = tx - this.pos.x, dz = tz - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.001) { this._lastStepSpeed = 0; return; }
    dx /= d; dz /= d;
    this.pos.x += dx * speed * dt;
    this.pos.z += dz * speed * dt;
    this.level.resolveCollision(this.pos, 0.4);
    this._lastStepSpeed = speed;
  }

  _nearbyFloorCell(cx, cz, range) {
    for (let tries = 0; tries < 12; tries++) {
      const nx = cx + ((Math.random() * (range * 2 + 1)) | 0) - range;
      const nz = cz + ((Math.random() * (range * 2 + 1)) | 0) - range;
      if (!this.level.isWall(nx, nz)) return { cx: nx, cz: nz };
    }
    return { cx, cz };
  }

  /* ==========================================================
     STUCK RECOVERY  (fixes the V1 "monster freezes" bug)
     ========================================================== */
  _detectStuck(dt) {
    const moved = Math.hypot(this.pos.x - this._lastPos.x, this.pos.z - this._lastPos.z);
    const wantsToMove = !this._arrivedOrNoPath();
    if (wantsToMove && moved < 0.02) {
      this._t.stuck += dt;
      if (this._t.stuck > BR.Config.ai.stuckTime) {
        // Give up on this path and pick a fresh goal appropriate to our state.
        this._t.stuck = 0;
        if (this.state === "chasing" && this.player) {
          const c = this.level.worldToCell(this.player.position.x, this.player.position.z);
          this._setGoalCell(c.cx, c.cz);
        } else {
          const r = this.level.randomFloorCell();
          this._setGoalCell(r.cx, r.cz);
        }
        // Small nudge to break out of a corner wedge.
        this.pos.x += (Math.random() - 0.5) * 0.2;
        this.pos.z += (Math.random() - 0.5) * 0.2;
        this.level.resolveCollision(this.pos, 0.4);
      }
    } else {
      this._t.stuck = 0;
    }
    this._lastPos.copy(this.pos);
  }

  /* ==========================================================
     FACING
     ========================================================== */
  _faceDir(dx, dz, dt) {
    const t = 1 - Math.exp(-8 * dt);
    this.dir.x += (dx - this.dir.x) * t;
    this.dir.z += (dz - this.dir.z) * t;
    const l = Math.hypot(this.dir.x, this.dir.z) || 1;
    this.dir.x /= l; this.dir.z /= l;
    this._yaw = Math.atan2(this.dir.x, this.dir.z);
  }

  _faceToward(tx, tz, dt) {
    this._faceDir(tx - this.pos.x, tz - this.pos.z, dt);
  }

  /* ==========================================================
     SOUND EMISSION  (hear it before you see it)
     ========================================================== */
  _audioInfo() {
    const p = this.player;
    const dx = this.pos.x - p.position.x, dz = this.pos.z - p.position.z;
    const dist = Math.hypot(dx, dz) || 1;
    const pan = (dx / dist) * Math.cos(p.yaw) + (dz / dist) * (-Math.sin(p.yaw));
    return { pan, dist };
  }

  _emitSound(dt) {
    if (!BR.audio || !this.player) return;

    // Footsteps while it moves — quieter far away, quicker when chasing.
    if (this._lastStepSpeed > 0.1) {
      this._stepT -= dt;
      if (this._stepT <= 0) {
        const info = this._audioInfo();
        this._stepT = BR.Config.ai.monsterStepInterval * (this.state === "chasing" ? 0.65 : 1);
        if (info.dist < 26) BR.audio.monsterFootstep(info.pan, Math.min(0.32, (1 - info.dist / 26) * 0.4));
      }
    }

    // Ragged breathing when it's aware of you and close.
    const aware = this.state === "chasing" || this.state === "searching" || this.state === "investigating";
    if (aware && this.distanceToPlayer < 9) {
      this._breathT -= dt;
      if (this._breathT <= 0) {
        this._breathT = 1.5 + Math.random();
        const info = this._audioInfo();
        BR.audio.monsterBreath(info.pan, Math.min(0.2, (1 - info.dist / 9) * 0.25));
      }
    }
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.model.dispose();
  }
};
