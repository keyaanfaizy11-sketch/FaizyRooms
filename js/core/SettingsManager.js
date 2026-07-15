/* ============================================================
   SettingsManager.js  (Version 5)
   ------------------------------------------------------------
   One place that owns ALL quality + accessibility settings, so no
   other file has to sprinkle "if low-end device" checks around.

   It does three things:
     1. Holds QUALITY PRESETS (low / medium / high / ultra) that map
        to concrete renderer knobs (pixel ratio, shadows, anisotropy,
        fog distance, active-light radius, anti-aliasing).
     2. AUTO-DETECTS a sensible preset from the device (mobile vs
        desktop, CPU cores, memory) — the player can override it.
     3. Applies ACCESSIBILITY options (sensitivity, UI scale,
        brightness, master volume, left-handed, colorblind slot) and
        PERSISTS everything to localStorage.

   Some knobs (pixel ratio, shadows, light radius, volume, brightness,
   UI scale) apply instantly; a few that are baked when geometry/
   textures are created (anisotropy, fog distance, anti-aliasing) take
   effect on the next level load — apply() handles both cleanly.
   ============================================================ */

BR.SettingsManager = class {
  constructor() {
    this.BASE_SENSITIVITY = 0.0022;   // desktop mouse look baseline

    // preset -> concrete renderer values
    this.presets = {
      low:    { pixelRatio: 0.7, shadows: false, shadowMap: 512,  anisotropy: 1,  fogFarMul: 0.7,  lightRadius: 22, antialias: false, particles: 0.3 },
      medium: { pixelRatio: 1.0, shadows: true,  shadowMap: 512,  anisotropy: 2,  fogFarMul: 0.9,  lightRadius: 26, antialias: false, particles: 0.6 },
      high:   { pixelRatio: 1.5, shadows: true,  shadowMap: 1024, anisotropy: 8,  fogFarMul: 1.0,  lightRadius: 30, antialias: true,  particles: 1.0 },
      ultra:  { pixelRatio: 2.0, shadows: true,  shadowMap: 2048, anisotropy: 16, fogFarMul: 1.15, lightRadius: 36, antialias: true,  particles: 1.0 },
    };

    this.settings = this._load() || this._defaults();
  }

  _defaults() {
    return {
      quality: "auto",       // auto | low | medium | high | ultra
      sensitivity: 1.0,      // look-speed multiplier
      uiScale: 1.0,
      brightness: 1.0,
      masterVolume: 0.6,
      leftHanded: false,
      colorblind: "off",     // placeholder
      autoRun: false,
    };
  }

  _load() {
    try { return Object.assign(this._defaults(), JSON.parse(localStorage.getItem("br_settings"))); }
    catch (e) { return null; }
  }

  save() {
    try { localStorage.setItem("br_settings", JSON.stringify(this.settings)); } catch (e) {}
  }

  /* ---- quality detection ---- */
  detectQuality() {
    const mobile = BR.mobile && BR.mobile.isMobile;
    const cores = navigator.hardwareConcurrency || 4;
    const mem = navigator.deviceMemory || 4;    // GB (Chrome only; falls back)
    if (mobile) return (cores <= 4 || mem <= 3) ? "low" : "medium";
    return cores >= 8 ? "high" : "high";        // desktops default High (Ultra is opt-in)
  }

  effectiveQuality() {
    return this.settings.quality === "auto" ? this.detectQuality() : this.settings.quality;
  }

  preset() { return this.presets[this.effectiveQuality()] || this.presets.high; }

  /* ---- change a single setting from the UI ---- */
  set(key, value) {
    this.settings[key] = value;
    this.save();
    if (BR.game) this.apply(BR.game);
  }

  /**
   * Push every setting into the running game. Safe to call any time.
   */
  apply(game) {
    const p = this.preset();

    // --- renderer / graphics ---
    game.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, p.pixelRatio));
    game.renderer.shadowMap.enabled = p.shadows;
    if (game.player && game.player.flashlight) {
      const sl = game.player.flashlight.light;
      sl.castShadow = p.shadows;
      if (sl.shadow.mapSize.x !== p.shadowMap) {
        sl.shadow.mapSize.set(p.shadowMap, p.shadowMap);
        if (sl.shadow.map) { sl.shadow.map.dispose(); sl.shadow.map = null; }  // force rebuild
      }
    }
    // These are consumed when NEW textures/levels are built:
    BR.qualityAnisotropy = p.anisotropy;
    BR.qualityFogMul = p.fogFarMul;
    BR.qualityParticles = p.particles;
    BR.Config.lights.activeRadius = p.lightRadius;

    // --- input sensitivity ---
    BR.Config.player.mouseSensitivity = this.BASE_SENSITIVITY * this.settings.sensitivity;

    // --- audio ---
    BR.Config.audio.masterVolume = this.settings.masterVolume;
    if (BR.audio && BR.audio.master) BR.audio.master.gain.value = this.settings.masterVolume;

    // --- accessibility (CSS-driven) ---
    const root = document.documentElement;
    root.style.setProperty("--ui-scale", this.settings.uiScale);
    const canvas = document.getElementById("game-canvas");
    if (canvas) canvas.style.filter = "brightness(" + this.settings.brightness + ")";
    document.body.classList.toggle("left-handed", !!this.settings.leftHanded);
    // Scale the HUD + mobile controls + menus.
    for (const id of ["hud", "mobile-controls"]) {
      const el = document.getElementById(id);
      if (el) el.style.zoom = this.settings.uiScale;
    }
  }
};
