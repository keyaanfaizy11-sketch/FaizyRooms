/* ============================================================
   MobileManager.js  (Version 5)
   ------------------------------------------------------------
   Owns EVERYTHING touch: device detection and the on-screen
   controls. Crucially, it does not change how the game reads
   input — it just pushes into the same BR.Input channels the
   keyboard/mouse already use:

     • virtual JOYSTICK  → BR.Input.moveAxis  (analog move)
     • swipe LOOK        → BR.Input.injectLook (same as mouse)
     • action BUTTONS    → BR.Input.queueTap(code) / hold keys

   So Player/GameManager stay device-agnostic. All the mobile
   layout lives behind a single `body.mobile` class.

   DETECTION: a device is treated as mobile if it reports touch
   points AND a coarse pointer, or matches a phone/tablet UA. On
   desktop, init() does nothing and the controls stay hidden.
   ============================================================ */

BR.MobileManager = class {
  constructor() {
    this.isMobile = this._detect();
    this.lookSensitivity = 1.2;   // multiplier on top of Config mouse sensitivity
    this.autoRun = false;
    this._joyId = null;           // touch id currently driving the joystick
    this._lookId = null;          // touch id currently driving look
    this._joyBase = { x: 0, y: 0 };
    this._lookLast = { x: 0, y: 0 };
    this._joyRadius = 55;
  }

  _detect() {
    const ua = navigator.userAgent || "";
    const uaMobile = /Android|iPhone|iPad|iPod|Windows Phone|webOS|BlackBerry/i.test(ua);
    const coarse = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
    const touch = (navigator.maxTouchPoints || 0) > 0 || "ontouchstart" in window;
    return uaMobile || (touch && coarse);
  }

  /** Build + wire the controls (only if this is a touch device). */
  init() {
    if (!this.isMobile) return;
    document.body.classList.add("mobile");
    this._buildDOM();
    this._wireTouch();
  }

  /* -------------------------------------------------- *
   *  DOM
   * -------------------------------------------------- */
  _buildDOM() {
    const root = document.createElement("div");
    root.id = "mobile-controls";
    root.innerHTML = `
      <div id="joystick" class="hidden"><div id="joystick-knob"></div></div>
      <div id="mobile-buttons">
        <button class="mbtn" data-act="flashlight" title="Flashlight">🔦</button>
        <button class="mbtn" data-act="interact" title="Interact">✋</button>
        <button class="mbtn" data-act="map" title="Map">🗺️</button>
        <button class="mbtn" data-act="inventory" title="Inventory">🎒</button>
      </div>
      <div id="mobile-move-buttons">
        <button class="mbtn wide" data-act="sprint" title="Sprint">SPRINT</button>
        <button class="mbtn wide" data-act="autorun" title="Auto-run">AUTO</button>
      </div>
      <button id="mobile-pause" class="mbtn" data-act="pause" title="Pause">⏸</button>
    `;
    document.body.appendChild(root);
    this.root = root;
    this.joystick = document.getElementById("joystick");
    this.knob = document.getElementById("joystick-knob");

    // Buttons — tap = queue the same action the keyboard would fire.
    root.querySelectorAll(".mbtn").forEach((btn) => {
      const act = btn.dataset.act;
      const press = (e) => { e.preventDefault(); e.stopPropagation(); this._button(act, btn, true); };
      const release = (e) => { e.preventDefault(); e.stopPropagation(); this._button(act, btn, false); };
      btn.addEventListener("touchstart", press, { passive: false });
      btn.addEventListener("touchend", release, { passive: false });
      btn.addEventListener("touchcancel", release, { passive: false });
    });
  }

  _button(act, btn, down) {
    if (BR.audio && down) BR.audio.uiClick();
    switch (act) {
      case "flashlight": if (down) BR.Input.queueTap("KeyF"); break;
      case "interact":   if (down) BR.Input.queueTap("KeyE"); break;
      case "map":        if (down) BR.Input.queueTap("KeyM"); break;
      case "inventory":  if (down) BR.Input.queueTap("Tab"); break;
      case "pause":      if (down && BR.game) { if (BR.game.state === "playing") BR.game.pause(); } break;
      case "sprint":     BR.Input.keys.ShiftLeft = down; btn.classList.toggle("active", down); break;
      case "autorun":    if (down) { this.autoRun = !this.autoRun; btn.classList.toggle("active", this.autoRun); } break;
    }
  }

  /* -------------------------------------------------- *
   *  TOUCH: joystick (move) + swipe (look)
   * -------------------------------------------------- */
  _wireTouch() {
    const canvas = document.getElementById("game-canvas");
    const opts = { passive: false };
    canvas.addEventListener("touchstart", (e) => this._onStart(e), opts);
    canvas.addEventListener("touchmove", (e) => this._onMove(e), opts);
    canvas.addEventListener("touchend", (e) => this._onEnd(e), opts);
    canvas.addEventListener("touchcancel", (e) => this._onEnd(e), opts);
  }

  /** Left half of the screen = joystick; right half = look. (Mirrored if left-handed.) */
  _isMoveSide(x) {
    const left = x < window.innerWidth * 0.5;
    const lefty = BR.settings && BR.settings.settings.leftHanded;
    return lefty ? !left : left;
  }

  _onStart(e) {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (this._isMoveSide(t.clientX) && this._joyId === null) {
        this._joyId = t.identifier;
        this._joyBase = { x: t.clientX, y: t.clientY };
        this.joystick.style.left = t.clientX + "px";
        this.joystick.style.top = t.clientY + "px";
        this.joystick.classList.remove("hidden");
        this._moveKnob(0, 0);
      } else if (this._lookId === null) {
        this._lookId = t.identifier;
        this._lookLast = { x: t.clientX, y: t.clientY };
      }
    }
  }

  _onMove(e) {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier === this._joyId) {
        let dx = t.clientX - this._joyBase.x;
        let dy = t.clientY - this._joyBase.y;
        const len = Math.hypot(dx, dy);
        const r = this._joyRadius;
        if (len > r) { dx = dx / len * r; dy = dy / len * r; }
        this._moveKnob(dx, dy);
        BR.Input.moveAxis.x = dx / r;
        BR.Input.moveAxis.z = -dy / r;             // up = forward
      } else if (t.identifier === this._lookId) {
        const dx = t.clientX - this._lookLast.x;
        const dy = t.clientY - this._lookLast.y;
        this._lookLast = { x: t.clientX, y: t.clientY };
        BR.Input.injectLook(dx * this.lookSensitivity, dy * this.lookSensitivity);
      }
    }
  }

  _onEnd(e) {
    for (const t of e.changedTouches) {
      if (t.identifier === this._joyId) {
        this._joyId = null;
        this.joystick.classList.add("hidden");
        // Auto-run keeps you walking forward after you let go.
        if (this.autoRun) { BR.Input.moveAxis.x = 0; BR.Input.moveAxis.z = 1; }
        else { BR.Input.moveAxis.x = 0; BR.Input.moveAxis.z = 0; }
      } else if (t.identifier === this._lookId) {
        this._lookId = null;
      }
    }
  }

  _moveKnob(dx, dy) {
    this.knob.style.transform = "translate(" + dx + "px," + dy + "px)";
  }
};
