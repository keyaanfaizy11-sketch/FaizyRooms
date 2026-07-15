/* ============================================================
   Props.js  (Version 2)
   ------------------------------------------------------------
   A small library of reusable environmental PROPS built from
   geometry. Levels call these to scatter industrial clutter —
   pipes, vents, crates, hanging cables, and broken ceiling
   panels — which is what kills the "empty blocky box" feeling.

   Every builder takes SHARED materials (created once per level)
   so we don't spawn hundreds of materials. Meshes cast/receive
   shadows so the flashlight makes them pop.

   These are purely visual (no collision) and are placed against
   walls / on ceilings so they never block the player or the AI.
   ============================================================ */

BR.Props = {

  /** A horizontal metal pipe of a given length (runs along X by default). */
  pipe(mat, length, radius) {
    const g = new THREE.CylinderGeometry(radius || 0.09, radius || 0.09, length, 10);
    const m = new THREE.Mesh(g, mat);
    m.rotation.z = Math.PI / 2;         // lay it horizontal
    m.castShadow = true;
    return m;
  },

  /** A wall air vent: a recessed metal box with a few dark slats. */
  vent(frameMat, slatMat) {
    const group = new THREE.Group();
    const w = 0.9, h = 0.6, d = 0.08;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), frameMat);
    frame.castShadow = true;
    group.add(frame);
    // Horizontal slats.
    for (let i = -2; i <= 2; i++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(w * 0.86, 0.05, d + 0.02), slatMat);
      slat.position.set(0, i * 0.11, 0.01);
      group.add(slat);
    }
    return group;
  },

  /** A cardboard/wood crate. */
  crate(mat, size) {
    const s = size || 0.9;
    const g = new THREE.BoxGeometry(s, s, s);
    const m = new THREE.Mesh(g, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  },

  /** A stack of a few crates of varying size — good floor clutter. */
  crateStack(mat) {
    const group = new THREE.Group();
    const a = this.crate(mat, 0.9); a.position.y = 0.45; group.add(a);
    const b = this.crate(mat, 0.6); b.position.set(0.2, 0.9 + 0.3, 0.1); b.rotation.y = 0.4; group.add(b);
    return group;
  },

  /** A dangling cable from the ceiling (adds vertical detail). */
  cableDrop(mat, length) {
    const g = new THREE.CylinderGeometry(0.02, 0.02, length, 5);
    const m = new THREE.Mesh(g, mat);
    m.position.y = -length / 2;         // hangs down from its anchor
    return m;
  },

  /**
   * A broken ceiling section: a dark recessed hole plus a tile hanging
   * askew and a cable dangling out of it.
   */
  brokenPanel(holeMat, tileMat, cableMat, cell) {
    const group = new THREE.Group();
    // Dark void where the tile fell out.
    const hole = new THREE.Mesh(new THREE.PlaneGeometry(cell * 0.8, cell * 0.8), holeMat);
    hole.rotation.x = Math.PI / 2;
    group.add(hole);
    // A tile hanging down at an angle.
    const tile = new THREE.Mesh(new THREE.PlaneGeometry(cell * 0.5, cell * 0.5), tileMat);
    tile.rotation.set(Math.PI / 2 + 0.5, 0.2, 0);
    tile.position.set(cell * 0.15, -0.35, cell * 0.1);
    tile.material.side = THREE.DoubleSide;
    group.add(tile);
    // A cable spilling out.
    group.add(this.cableDrop(cableMat, 0.7 + BR.rand() * 0.5));
    return group;
  },

  /** A simple hanging fluorescent fixture housing around a light panel. */
  lightHousing(mat, cell) {
    const group = new THREE.Group();
    const w = cell * 0.78;
    // Thin metal rim around the light.
    const rim = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, w), mat);
    group.add(rim);
    return group;
  },
};
