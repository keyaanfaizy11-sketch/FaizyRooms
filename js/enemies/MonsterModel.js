/* ============================================================
   MonsterModel.js  (Version 2)
   ------------------------------------------------------------
   Builds a physical, unsettling HUMANOID out of geometry — tall,
   with unnaturally long limbs, a small head, and dark eyes. It
   is animated so it feels alive rather than a floating prop:

     • BREATHING     — the torso swells and the body bobs slightly.
     • WALK SWAY      — arms and legs swing (opposite) while moving.
     • SLOW HEAD TURNS— the head drifts to look around; snaps to
                        face forward (at you) while chasing.
     • JERKY MOTION   — small stepped jitter so it never looks smooth.

   Real downloaded creature models (GLB) can replace this later by
   swapping build()/update() — the rest of the Enemy code is agnostic.
   ============================================================ */

BR.MonsterModel = class {
  constructor(opts) {
    opts = opts || {};
    this.H = opts.height || 2.9;
    this.skin = opts.skin != null ? opts.skin : 0xc9c3b4;   // pale by default
    this.eyeColor = opts.eyeColor != null ? opts.eyeColor : 0x110000;
    this._t = Math.random() * 10;
    this._headYaw = 0;
    this._headTarget = 0;
    this._headTimer = 0;
    this.chasing = false;

    this._build();
  }

  _build() {
    const H = this.H;
    const root = new THREE.Group();

    const skinMat = new THREE.MeshStandardMaterial({
      color: this.skin, roughness: 0.85, metalness: 0.0,
      emissive: this.skin, emissiveIntensity: 0.06,   // faint so silhouette reads in the dark
    });
    this._skinMat = skinMat;

    const legLen = H * 0.42, torsoLen = H * 0.38, armLen = H * 0.5;
    const hipY = legLen, shoulderY = legLen + torsoLen * 0.88;

    // --- Legs (pivot at the hip so they can swing) ---
    this.legL = this._limb(skinMat, legLen, 0.09, 0.07);
    this.legL.position.set(-0.14, hipY, 0);
    this.legR = this._limb(skinMat, legLen, 0.09, 0.07);
    this.legR.position.set(0.14, hipY, 0);
    root.add(this.legL, this.legR);

    // --- Torso (tapered, leaning slightly = "twisted") ---
    const torsoGeo = new THREE.CylinderGeometry(0.16, 0.22, torsoLen, 10);
    const torso = new THREE.Mesh(torsoGeo, skinMat);
    torso.position.y = legLen + torsoLen / 2;
    torso.castShadow = true;
    this.torso = torso;
    root.add(torso);

    // --- Arms (very long, pivot at the shoulder) ---
    this.armL = this._limb(skinMat, armLen, 0.07, 0.05);
    this.armL.position.set(-0.22, shoulderY, 0);
    this.armL.rotation.z = 0.12;          // splayed slightly outward = uncanny
    this.armR = this._limb(skinMat, armLen, 0.07, 0.05);
    this.armR.position.set(0.22, shoulderY, 0);
    this.armR.rotation.z = -0.12;
    root.add(this.armL, this.armR);

    // --- Head (small) on a neck, with dark eyes ---
    const head = new THREE.Group();
    head.position.y = legLen + torsoLen + H * 0.06;
    const skullGeo = new THREE.SphereGeometry(H * 0.075, 12, 10);
    const skull = new THREE.Mesh(skullGeo, skinMat);
    skull.scale.set(0.9, 1.15, 0.9);       // slightly elongated
    skull.castShadow = true;
    head.add(skull);

    const eyeMat = new THREE.MeshStandardMaterial({
      color: this.eyeColor, emissive: this.eyeColor, emissiveIntensity: 0.5, roughness: 0.3,
    });
    this._eyeMat = eyeMat;
    const eyeGeo = new THREE.SphereGeometry(H * 0.018, 8, 8);
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(sx * H * 0.03, H * 0.01, H * 0.06);
      head.add(eye);
    }
    this.head = head;
    root.add(head);

    this.root = root;
  }

  /** A limb = a group pivoting at its top, with the bone hanging below. */
  _limb(mat, length, rTop, rBot) {
    const group = new THREE.Group();
    const geo = new THREE.CylinderGeometry(rBot, rTop, length, 7);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = -length / 2;         // hang down from the pivot
    mesh.castShadow = true;
    group.add(mesh);
    return group;
  }

  /**
   * Animate the creature.
   * @param {number} dt
   * @param {number} speed01  0 (still) .. 1 (moving fast)
   * @param {boolean} chasing
   */
  update(dt, speed01, chasing) {
    this._t += dt;
    this.chasing = chasing;

    // Breathing: torso swell + whole-body bob.
    const breath = Math.sin(this._t * 1.6);
    this.torso.scale.set(1, 1 + breath * 0.04, 1);
    this.root.position.y = breath * 0.02;

    // Walk sway (arms/legs swing opposite). Jerky = a stepped component.
    const swing = Math.sin(this._t * 8) * 0.5 * speed01;
    const jerk = (Math.round(Math.sin(this._t * 8) * 3) / 3) * 0.15 * speed01;
    this.armL.rotation.x = swing + jerk;
    this.armR.rotation.x = -swing - jerk;
    this.legL.rotation.x = -swing;
    this.legR.rotation.x = swing;

    // Head: chase = lock forward (toward you); otherwise drift slowly.
    if (chasing) {
      this._headTarget = 0;
    } else {
      this._headTimer -= dt;
      if (this._headTimer <= 0) {
        this._headTarget = (Math.random() - 0.5) * 1.4;   // look around
        this._headTimer = 1.5 + Math.random() * 3;
      }
    }
    // Slow, deliberate head movement.
    this._headYaw += (this._headTarget - this._headYaw) * Math.min(1, dt * 1.5);
    this.head.rotation.y = this._headYaw;
    // A tiny constant tremor in the eyes' glow while hunting.
    this._eyeMat.emissiveIntensity = chasing ? 0.9 : 0.5;
  }

  dispose() {
    this.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    this._skinMat.dispose();
    this._eyeMat.dispose();
  }
};
