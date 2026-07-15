/* ============================================================
   Player.js
   ------------------------------------------------------------
   The first-person player. Responsibilities:
     • Mouse look (yaw = turn left/right, pitch = look up/down).
     • WASD movement relative to where you're facing.
     • Smooth acceleration/deceleration (no instant snap).
     • Sprinting driven by the Stamina battery.
     • Collision against the level so you can't walk through walls.
     • Reporting how much NOISE it's making (for monster hearing).

   NOTE: There is no jumping and no crouching, by design.
   The player never leaves the floor — we always pin the camera to
   a fixed eye height. Movement happens only on the X/Z plane.
   ============================================================ */

BR.Player = class {
  /**
   * @param {THREE.PerspectiveCamera} camera - the eyes of the player.
   * @param {BR.GridLevel} level - current level (for collision + grid).
   */
  constructor(camera, level) {
    this.camera = camera;
    this.level = level;
    this.cfg = BR.Config.player;

    // Orientation, in radians.
    this.yaw = 0;    // rotation around the vertical axis (looking left/right)
    this.pitch = 0;  // rotation up/down

    // World position. Y stays fixed at eye height (no jump/crouch).
    this.position = new THREE.Vector3(0, this.cfg.eyeHeight, 0);

    // Current velocity on the X/Z plane. Used for smooth movement.
    this.velocity = new THREE.Vector3(0, 0, 0);

    // Sprint battery.
    this.stamina = new BR.Stamina(BR.Config.stamina);

    // V2 gear: a battery flashlight and a modular inventory.
    this.flashlight = new BR.Flashlight(camera);
    this.inventory = new BR.Inventory();

    // V4: sanity + the physical map.
    this.sanity = new BR.Sanity();
    this.hasMap = false;      // found the map item yet?
    this.mapOpen = false;     // currently reading it? (slows movement)

    // State other systems read.
    this.isSprinting = false;
    this.isMoving = false;
    this.noiseRadius = BR.Config.noise.idle; // how far a monster can hear us

    // Footstep timing (AudioManager plays a step each time this fires).
    this._stepTimer = 0;

    // Head-bob phase — a subtle up/down camera sway while walking that makes
    // movement feel physical rather than like floating on rails.
    this._bobTime = 0;

    // Reusable vectors so we don't allocate new ones every frame (GC-friendly).
    this._forward = new THREE.Vector3();
    this._right = new THREE.Vector3();
  }

  /**
   * Place the player at a spawn point and reset motion.
   * @param {{x:number, z:number, yaw:number}} spawn
   */
  spawnAt(spawn) {
    this.position.set(spawn.x, this.cfg.eyeHeight, spawn.z);
    this.yaw = spawn.yaw || 0;
    this.pitch = 0;
    this.velocity.set(0, 0, 0);
    this.stamina.reset();
    this.flashlight.reset();       // fresh battery each level
    this.inventory.clear();
    this.sanity.reset();
    this.hasMap = false;
    this.mapOpen = false;
    this._applyToCamera();
  }

  /** Toggle the flashlight (called by GameManager when F is pressed). */
  toggleFlashlight() { this.flashlight.toggle(); }

  /** Toggle reading the map (only if you've found it). */
  toggleMap() { if (this.hasMap) this.mapOpen = !this.mapOpen; }

  /** Point the level reference at a new level (used on level change). */
  setLevel(level) {
    this.level = level;
  }

  /**
   * Main per-frame update.
   * @param {number} dt - seconds since last frame (clamped by the game loop).
   */
  update(dt) {
    this._updateLook();
    this._updateMovement(dt);
    this._updateNoise();
    this.flashlight.update(dt);    // drain battery / flicker when low
    this._applyToCamera();
  }

  /* -------------------------------------------------- *
   *  MOUSE LOOK
   * -------------------------------------------------- */
  _updateLook() {
    const m = BR.Input.consumeMouse();
    this.yaw   -= m.dx * this.cfg.mouseSensitivity;
    this.pitch -= m.dy * this.cfg.mouseSensitivity;

    // Clamp pitch so you can't flip the camera over backwards.
    const max = this.cfg.maxPitch;
    if (this.pitch >  max) this.pitch =  max;
    if (this.pitch < -max) this.pitch = -max;
  }

  /* -------------------------------------------------- *
   *  MOVEMENT + COLLISION
   * -------------------------------------------------- */
  _updateMovement(dt) {
    // 1) Read WASD into a direction in "local" space (relative to facing).
    let inputX = 0; // strafe:  +right / -left
    let inputZ = 0; // forward: +forward / -back
    if (BR.Input.isDown("KeyW") || BR.Input.isDown("ArrowUp"))    inputZ += 1;
    if (BR.Input.isDown("KeyS") || BR.Input.isDown("ArrowDown"))  inputZ -= 1;
    if (BR.Input.isDown("KeyD") || BR.Input.isDown("ArrowRight")) inputX += 1;
    if (BR.Input.isDown("KeyA") || BR.Input.isDown("ArrowLeft"))  inputX -= 1;

    // Add the analog joystick (touch). Keyboard + joystick blend naturally.
    inputX += BR.Input.moveAxis.x;
    inputZ += BR.Input.moveAxis.z;
    // Clamp so combined input never exceeds unit length before normalization.
    inputX = Math.max(-1, Math.min(1, inputX));
    inputZ = Math.max(-1, Math.min(1, inputZ));

    const wantsToMove = Math.abs(inputX) > 0.05 || Math.abs(inputZ) > 0.05;

    // 2) Decide sprint. You must be holding Shift AND actually moving.
    const wantsSprint =
      (BR.Input.isDown("ShiftLeft") || BR.Input.isDown("ShiftRight")) &&
      wantsToMove;
    this.isSprinting = this.stamina.update(dt, wantsSprint);

    let speed = this.isSprinting ? this.cfg.sprintSpeed : this.cfg.walkSpeed;
    if (this.mapOpen) speed *= BR.Config.map.readSpeedMultiplier;   // slow while reading the map

    // 3) Convert facing (yaw) into world-space forward/right vectors.
    //    Forward is where the camera looks (ignoring pitch, so we stay level).
    this._forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this._right.set(   Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    // 4) Build the desired velocity from input.
    const target = new THREE.Vector3();
    target.addScaledVector(this._forward, inputZ);
    target.addScaledVector(this._right, inputX);
    if (target.lengthSq() > 0) target.normalize(); // no faster diagonal movement
    target.multiplyScalar(speed);

    // 5) Smoothly ease current velocity toward the target velocity.
    //    This exponential smoothing is frame-rate independent.
    const t = 1 - Math.exp(-this.cfg.accel * dt);
    this.velocity.x += (target.x - this.velocity.x) * t;
    this.velocity.z += (target.z - this.velocity.z) * t;

    // 6) Apply velocity to position, then push out of any walls we hit.
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    if (this.level) {
      this.level.resolveCollision(this.position, this.cfg.radius);
    }

    // Track whether we're meaningfully moving (used for audio + noise).
    this.isMoving = this.velocity.lengthSq() > 0.4;

    // Advance the head-bob cycle faster when sprinting.
    if (this.isMoving) this._bobTime += dt * (this.isSprinting ? 13 : 8);

    // 7) Footsteps: fire on a timer that speeds up when sprinting.
    if (this.isMoving) {
      this._stepTimer -= dt;
      if (this._stepTimer <= 0) {
        const interval = this.isSprinting
          ? BR.Config.audio.footstepSprintInterval
          : BR.Config.audio.footstepWalkInterval;
        this._stepTimer = interval;
        if (BR.audio) BR.audio.footstep(this.isSprinting, this._surface());
      }
    } else {
      this._stepTimer = 0; // ready to step immediately when we move again
    }

    // Sprint breathing loop (handled by AudioManager).
    if (BR.audio) BR.audio.setBreathing(this.isSprinting);
  }

  /** Which surface we're walking on (drives the footstep sound). */
  _surface() {
    const kind = this.level && this.level.theme ? this.level.theme.floorKind : "concrete";
    if (kind === "tile") return "tile-water";   // poolrooms = splashes
    return kind;                                 // carpet | concrete
  }

  /* -------------------------------------------------- *
   *  NOISE (how far a monster can hear us this frame)
   * -------------------------------------------------- */
  _updateNoise() {
    const n = BR.Config.noise;
    if (!this.isMoving)          this.noiseRadius = n.idle;
    else if (this.isSprinting)   this.noiseRadius = n.sprint;
    else                         this.noiseRadius = n.walk;
  }

  /* -------------------------------------------------- *
   *  Push our position/orientation onto the real camera.
   * -------------------------------------------------- */
  _applyToCamera() {
    // Apply the head-bob as a small vertical offset while moving.
    let bobY = 0;
    if (this.isMoving) {
      bobY = Math.sin(this._bobTime) * (this.isSprinting ? 0.08 : 0.05);
    }
    this.camera.position.set(this.position.x, this.position.y + bobY, this.position.z);

    // Rotation order "YXZ" means: yaw first, then pitch — correct for FPS.
    this.camera.rotation.order = "YXZ";
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch;
  }
};
