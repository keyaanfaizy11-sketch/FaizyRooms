/* ============================================================
   Input.js
   ------------------------------------------------------------
   A tiny keyboard + mouse handler. It does two jobs:

   1. Remembers which keys are currently held down (for WASD/Shift).
   2. Accumulates raw mouse movement while the pointer is "locked"
      to the game (Pointer Lock is what lets an FPS spin the camera
      forever without the cursor hitting the edge of the screen).

   Other code asks this module questions like:
     BR.Input.isDown("KeyW")   -> true/false
     BR.Input.consumeMouse()   -> { dx, dy }  (and resets to 0)
   ============================================================ */

BR.Input = {
  keys: {},              // e.g. { KeyW: true, ShiftLeft: true }
  _mouseDX: 0,           // mouse movement since last frame (x)
  _mouseDY: 0,           // mouse movement since last frame (y)
  pointerLocked: false,  // is the mouse currently captured by the game?

  // --- V5: analog inputs so the SAME code serves keyboard AND touch ---
  moveAxis: { x: 0, z: 0 },  // -1..1 movement from the virtual joystick
  _taps: {},                 // one-shot "button was pressed" flags (touch buttons)

  /**
   * Wire up all the browser event listeners. Called once at startup.
   * @param {HTMLCanvasElement} canvas - the game canvas to lock onto.
   */
  init(canvas) {
    this.canvas = canvas;

    // --- Keyboard ---
    // We key off event.code (physical key) not event.key, so the layout
    // is consistent regardless of the user's keyboard language.
    window.addEventListener("keydown", (e) => {
      // Tab would otherwise move focus between page elements — we use it for
      // the inventory, so stop the browser from stealing it.
      if (e.code === "Tab") e.preventDefault();
      this.keys[e.code] = true;
    });
    window.addEventListener("keyup", (e) => {
      this.keys[e.code] = false;
    });

    // --- Mouse look ---
    // Only accumulate movement while the pointer is locked, otherwise
    // moving the mouse in a menu would spin the camera.
    document.addEventListener("mousemove", (e) => {
      if (!this.pointerLocked) return;
      // movementX/Y is the raw delta since the last event.
      this._mouseDX += e.movementX || 0;
      this._mouseDY += e.movementY || 0;
    });

    // --- Pointer lock state ---
    // The browser tells us when lock is gained or lost (e.g. user hit Esc).
    document.addEventListener("pointerlockchange", () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      // Let the game react (e.g. auto-pause when lock is lost mid-game).
      if (BR.game && BR.game.onPointerLockChange) {
        BR.game.onPointerLockChange(this.pointerLocked);
      }
    });
  },

  /** Ask the browser to capture the mouse for FPS look. (No-op on touch.) */
  lock() {
    if (BR.mobile && BR.mobile.isMobile) return;   // touch look is handled by MobileManager
    if (this.canvas && this.canvas.requestPointerLock) {
      this.canvas.requestPointerLock();
    }
  },

  /** Release the mouse (e.g. when opening a menu). */
  unlock() {
    if (BR.mobile && BR.mobile.isMobile) return;
    if (document.exitPointerLock) document.exitPointerLock();
  },

  /* ---- V5 touch bridge: MobileManager pushes input through these ---- */

  /** Add look movement (swipe-to-look feeds the same channel as the mouse). */
  injectLook(dx, dy) { this._mouseDX += dx; this._mouseDY += dy; },

  /** Fire a one-shot "button press" that _edge() will pick up once. */
  queueTap(code) { this._taps[code] = true; },

  /** Read-and-clear a queued tap (used by GameManager._edge). */
  consumeTap(code) {
    if (this._taps[code]) { delete this._taps[code]; return true; }
    return false;
  },

  /** Is a physical key currently held down? */
  isDown(code) {
    return this.keys[code] === true;
  },

  /**
   * Return how far the mouse moved since the last call, THEN reset to 0.
   * "Consume" = read-and-clear, so each bit of movement is used exactly once.
   */
  consumeMouse() {
    const d = { dx: this._mouseDX, dy: this._mouseDY };
    this._mouseDX = 0;
    this._mouseDY = 0;
    return d;
  },

  /** Forget all held keys — handy when pausing so movement doesn't "stick". */
  clear() {
    this.keys = {};
    this._mouseDX = 0;
    this._mouseDY = 0;
    this.moveAxis.x = 0;
    this.moveAxis.z = 0;
    this._taps = {};
  },
};
