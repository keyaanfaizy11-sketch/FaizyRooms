/* ============================================================
   Flashlight.js  (Version 2)
   ------------------------------------------------------------
   A battery-powered flashlight built from a Three.js SpotLight
   that is parented to the camera, so it always points where you
   look and casts REAL dynamic shadows.

   Behavior (from the brief):
     • Toggle with F.
     • Battery drains while on.
     • Below 15% it flickers.
     • At 0% it dies (and can't turn on until you find a battery).
     • Batteries found in the world restore charge.
   ============================================================ */

BR.Flashlight = class {
  constructor(camera) {
    this.cfg = BR.Config.flashlight;
    this.camera = camera;
    this.on = false;
    this.battery = this.cfg.batteryMax;

    // The SpotLight lives slightly in front of the camera and aims forward.
    this.light = new THREE.SpotLight(
      this.cfg.color, 0, this.cfg.distance, this.cfg.angle, this.cfg.penumbra, 1.2
    );
    this.light.castShadow = true;
    // Keep shadow maps small-ish for performance; still looks great.
    this.light.shadow.mapSize.set(1024, 1024);
    this.light.shadow.camera.near = 0.3;
    this.light.shadow.camera.far = this.cfg.distance;
    this.light.shadow.bias = -0.0008;

    // Parent the light + its target to the camera so they move/turn with us.
    this.light.position.set(0.15, -0.15, 0);   // slightly to the side, hip-ish
    this.target = new THREE.Object3D();
    this.target.position.set(0, 0, -1);        // one unit ahead
    camera.add(this.light);
    camera.add(this.target);
    this.light.target = this.target;

    // A faint additive CONE fakes a volumetric beam you can see hanging in the
    // fog/dark. Its opacity tracks the light, so it flickers + fades with it.
    const h = this.cfg.distance * 0.85;
    const rad = Math.tan(this.cfg.angle) * h * 0.9;
    const coneGeo = new THREE.ConeGeometry(rad, h, 24, 1, true);
    this._coneMat = new THREE.MeshBasicMaterial({
      color: this.cfg.color, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    this.cone = new THREE.Mesh(coneGeo, this._coneMat);
    this.cone.rotation.x = Math.PI / 2;            // point the beam forward (-z)
    this.cone.position.set(0.12, -0.12, -h / 2);   // tip near the camera
    camera.add(this.cone);

    this._baseIntensity = this.cfg.intensity;
  }

  /** Toggle on/off. Won't turn on with a dead battery. */
  toggle() {
    if (!this.on && this.battery <= 0) {
      if (BR.audio) BR.audio.flashlightClick(false);
      return;
    }
    this.on = !this.on;
    if (BR.audio) BR.audio.flashlightClick(this.on);
  }

  /** Restore charge from a battery pickup. */
  addBattery(amount) {
    this.battery = Math.min(this.cfg.batteryMax, this.battery + amount);
  }

  update(dt) {
    if (this.on) {
      this.battery -= this.cfg.drainPerSec * dt;
      if (this.battery <= 0) { this.battery = 0; this.on = false; }
    }

    // Compute the light intensity, flickering when the battery is low.
    let intensity = 0;
    if (this.on) {
      intensity = this._baseIntensity;
      if (this.battery < this.cfg.lowThreshold) {
        // Dying-battery stutter.
        intensity *= (Math.random() < 0.35) ? 0.15 : 1.0;
      }
    }
    // Smoothly approach the target intensity so on/off isn't a hard pop.
    this.light.intensity += (intensity - this.light.intensity) * Math.min(1, dt * 18);

    // The visible beam tracks the actual light level (so it flickers too).
    this._coneMat.opacity = (this.light.intensity / this._baseIntensity) * this.cfg.coneOpacity;
  }

  /** 0..1 battery fraction for the HUD. */
  fraction() { return this.battery / this.cfg.batteryMax; }

  reset() {
    this.battery = this.cfg.batteryMax;
    this.on = false;
    this.light.intensity = 0;
  }
};
