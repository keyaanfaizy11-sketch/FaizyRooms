/* ============================================================
   RemotePlayer.js  (Version 4.5)
   ------------------------------------------------------------
   A visible stand-in for another player in the level.

   Network updates arrive ~15x/second, but we render at 60+. If we
   snapped the avatar straight to each packet it would teleport and
   stutter. So packets only set a TARGET, and update() eases the
   avatar toward it every frame — that's the interpolation that makes
   remote movement look smooth.

   Yaw is interpolated the "short way" around the circle so a player
   turning past north doesn't spin 350° the wrong way.
   ============================================================ */

BR.RemotePlayer = class {
  constructor(scene, id, name, colorIndex) {
    this.scene = scene;
    this.id = id;
    this.name = name || "Player";

    const palette = [0x6fd08c, 0x6aa9ff, 0xffb45e, 0xd98cff];
    this.color = palette[(colorIndex || 0) % palette.length];

    // Where the network says they are (target) vs where we draw them (current).
    this.target = { x: 0, z: 0, yaw: 0 };
    this.pos = { x: 0, z: 0 };
    this.yaw = 0;
    this.flashOn = false;
    this.down = false;

    this._build();
  }

  _build() {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({
      color: this.color, roughness: 0.7,
      emissive: this.color, emissiveIntensity: 0.12,   // faintly visible in the dark
    });
    this._mat = mat;

    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 1.15, 10), mat);
    body.position.y = 0.58;
    body.castShadow = true;
    g.add(body);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 12, 10), mat);
    head.position.y = 1.33;
    head.castShadow = true;
    g.add(head);

    // Their flashlight — no shadow casting (4 shadow-casting spotlights would
    // be far too expensive); it's a visual cue that they have theirs on.
    this.light = new THREE.SpotLight(0xfff2d8, 0, 18, 0.5, 0.7, 1.2);
    this.light.position.set(0, 1.3, 0);
    this._lightTarget = new THREE.Object3D();
    this._lightTarget.position.set(0, 1.2, -1);
    g.add(this.light, this._lightTarget);
    this.light.target = this._lightTarget;

    this.root = g;
    this.scene.add(g);
  }

  /** Apply a network snapshot (sets targets only — never snaps). */
  setState(s) {
    this.target.x = s.x;
    this.target.z = s.z;
    this.target.yaw = s.yaw;
    this.flashOn = !!s.f;
    this.down = !!s.d;
  }

  update(dt) {
    // Exponential smoothing = frame-rate independent interpolation.
    const t = 1 - Math.exp(-12 * dt);
    this.pos.x += (this.target.x - this.pos.x) * t;
    this.pos.z += (this.target.z - this.pos.z) * t;

    // Shortest-path angle interpolation.
    let dy = this.target.yaw - this.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    this.yaw += dy * t;

    this.root.position.set(this.pos.x, 0, this.pos.z);
    this.root.rotation.y = this.yaw;

    // Downed players slump; flashlight follows their state.
    this.root.scale.y = this.down ? 0.45 : 1;
    this.light.intensity += ((this.flashOn && !this.down ? 1.4 : 0) - this.light.intensity) * Math.min(1, dt * 12);
  }

  /** Teleport without interpolation (used on first spawn). */
  snapTo(x, z, yaw) {
    this.pos.x = this.target.x = x;
    this.pos.z = this.target.z = z;
    this.yaw = this.target.yaw = yaw || 0;
    this.root.position.set(x, 0, z);
  }

  dispose() {
    this.scene.remove(this.root);
    this.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    this._mat.dispose();
  }
};
