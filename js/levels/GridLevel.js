/* ============================================================
   GridLevel.js  —  BASE CLASS for every level  (Version 2)
   ------------------------------------------------------------
   Still built from a 2D grid (0 = floor, 1 = wall), but V2 adds a
   lot of realism and systems on top of the shared foundation:

     • PBR materials (albedo + normal + roughness) on every surface
     • Shadow-ready geometry (the flashlight casts real shadows)
     • Environmental PROPS + grime DECALS (Props.js)
     • Dark sections + red EMERGENCY lighting + heavier flicker
     • A unified INTERACTABLE system (items, doors, switches)
     • Lockable DOORS gated by inventory keys

   Public API used by levels/enemies is unchanged from V1:
     cellToWorld, worldToCell, isWall, floorCells, randomFloorCell,
     resolveCollision, hasLineOfSight, findPath, distToWorld,
     addBeacon, update, updateObjective, dispose
   ============================================================ */

BR.GridLevel = class {
  constructor(scene) {
    this.scene = scene;
    this.cell = BR.Config.world.cellSize;
    this.wallHeight = BR.Config.world.wallHeight;

    this.grid = [];
    this.cols = 0;
    this.rows = 0;

    this.enemies = [];
    this.interactables = [];      // items, doors, switches you can walk to / press E
    this.items = [];              // floating pickup meshes we bob/rotate each frame
    this._blackout = 0;           // seconds of forced darkness remaining (Director)
    this._dread = 0;              // 0..1 — how close the monster is (flicker faster)
    this.objectiveComplete = false;
    this.name = "LEVEL";
    this.objectiveText = "";

    this.playerSpawn = { x: 0, z: 0, yaw: 0 };

    this._objects = [];           // every top-level THREE object we added
    this._materials = [];         // shared materials to dispose
    this._lights = [];            // flickering fixtures
    this._floorCells = null;
  }

  /* ==========================================================
     GRID <-> WORLD
     ========================================================== */
  cellToWorld(cx, cz) { return { x: (cx + 0.5) * this.cell, z: (cz + 0.5) * this.cell }; }
  worldToCell(x, z) { return { cx: Math.floor(x / this.cell), cz: Math.floor(z / this.cell) }; }
  isWall(cx, cz) {
    if (cx < 0 || cz < 0 || cx >= this.cols || cz >= this.rows) return true;
    return this.grid[cz][cx] === 1;
  }

  floorCells() {
    if (this._floorCells) return this._floorCells;
    const list = [];
    for (let z = 0; z < this.rows; z++)
      for (let x = 0; x < this.cols; x++)
        if (this.grid[z][x] === 0) list.push({ cx: x, cz: z });
    this._floorCells = list;
    return list;
  }
  randomFloorCell() {
    const cells = this.floorCells();
    return cells[(BR.rand() * cells.length) | 0];
  }

  /* ==========================================================
     BUILD
     ========================================================== */
  build() {
    this.cols = this.grid[0].length;
    this.rows = this.grid.length;
    const t = this.theme;
    const cell = this.cell;
    const H = this.wallHeight;

    // Fog + background fade the far end of every hallway away. The far plane
    // is scaled by the quality preset (shorter draw distance = faster on mobile).
    const fogFar = t.fogFar * (BR.qualityFogMul || 1);
    this.scene.fog = new THREE.Fog(t.fogColor, t.fogNear, fogFar);
    this.scene.background = new THREE.Color(t.fogColor);

    // Very low ambient — V2 leans on the fixtures + your flashlight, so the
    // dark actually feels dark. (Was too flat in V1.)
    const ambient = new THREE.AmbientLight(0xffffff, t.ambient);
    this._add(ambient);
    const hemi = new THREE.HemisphereLight(t.fogColor, 0x080808, t.ambient * 0.6);
    this._add(hemi);

    const worldW = this.cols * cell, worldD = this.rows * cell;

    // --- Shared materials (built once, reused across many meshes) ---
    // V4.5: every big surface now uses WORLD-SPACE (triplanar) UVs, so the
    // texture flows continuously across meshes/cubes instead of restarting on
    // each one. `repeat` is irrelevant now — scale is set in the shader.
    this.mats = {
      floor: BR.Textures.material(t.floorKind, t.floorColor, { repeat: 1, normalScale: 1.2 }),
      ceil:  BR.Textures.material("ceiling", t.ceilingColor, { repeat: 1 }),
      wall:  BR.Textures.material("wall", t.wallColor, { repeat: 1, normalScale: 1.0 }),
      metal: BR.Textures.material("metal", "#6a6a70", { repeat: 1 }),
      dark:  new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 1 }),
      crate: BR.Textures.material("concrete", "#7a6a4a", { repeat: 1 }),
    };
    for (const k in this.mats) this._materials.push(this.mats[k]);

    // Project the big surfaces in world space. Tile size = 1/scale (in units).
    // Ceiling tiles are small (≈1.2u) like real drop-ceiling panels; carpet and
    // wallpaper are broad so their weave/pattern never reads as a grid.
    BR.Textures.applyWorldUV(this.mats.floor, { scale: 0.4, macroScale: 0.11, macroStrength: 0.5 });
    BR.Textures.applyWorldUV(this.mats.ceil, { scale: 0.82, macroScale: 0.09, macroStrength: 0.25 });

    // --- Floor ---
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(worldW, worldD), this.mats.floor);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(worldW / 2, 0, worldD / 2);
    floor.receiveShadow = true;
    this._add(floor);

    // --- Ceiling ---
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(worldW, worldD), this.mats.ceil);
    ceil.rotation.x = Math.PI / 2;
    ceil.position.set(worldW / 2, H, worldD / 2);
    ceil.receiveShadow = true;
    this._add(ceil);

    // --- Walls (instanced, shadow-casting) ---
    this._buildWalls();

    // --- Skirting boards where every wall meets the floor ---
    this._buildSkirting();

    // --- Lights (with dark sections + emergency lights) ---
    this._buildLights();

    // --- Props + decals ---
    this._buildProps();
    this._buildDecals();
  }

  _buildWalls() {
    const cell = this.cell, H = this.wallHeight;

    // ZONES: a level can define theme.wallZones = [hex, hex, ...] to give
    // different areas slightly different wallpaper. We split the map into
    // vertical bands, one InstancedMesh per zone. Default = one zone.
    const zones = this.theme.wallZones || [this.theme.wallColor];
    const zn = zones.length;
    const zoneOf = (cx) => Math.min(zn - 1, Math.floor((cx / this.cols) * zn));

    const counts = new Array(zn).fill(0);
    for (let z = 0; z < this.rows; z++)
      for (let x = 0; x < this.cols; x++)
        if (this.grid[z][x] === 1) counts[zoneOf(x)]++;

    const geo = new THREE.BoxGeometry(cell, H, cell);
    const meshes = [];
    for (let zi = 0; zi < zn; zi++) {
      if (counts[zi] === 0) { meshes[zi] = null; continue; }
      const mat = BR.Textures.material("wall", zones[zi], { repeat: 1 });
      // World-space UVs: wallpaper now runs CONTINUOUSLY across every wall cube
      // (previously each cube restarted the texture, so you could count panels).
      BR.Textures.applyWorldUV(mat, { scale: 0.34, macroScale: 0.12, macroStrength: 0.55 });
      this._materials.push(mat);
      const mesh = new THREE.InstancedMesh(geo, mat, counts[zi]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      meshes[zi] = mesh;
      this._add(mesh);
    }

    const dummy = new THREE.Object3D();
    const idx = new Array(zn).fill(0);
    for (let z = 0; z < this.rows; z++) {
      for (let x = 0; x < this.cols; x++) {
        if (this.grid[z][x] !== 1) continue;
        const zi = zoneOf(x);
        const w = this.cellToWorld(x, z);
        dummy.position.set(w.x, H / 2, w.z);
        dummy.updateMatrix();
        meshes[zi].setMatrixAt(idx[zi]++, dummy.matrix);
      }
    }
    for (const m of meshes) if (m) m.instanceMatrix.needsUpdate = true;
  }

  /**
   * SKIRTING BOARDS (baseboards) along every wall/floor junction.
   * This is the cheapest, highest-impact way to stop the level reading as
   * stacked cubes: real rooms have a trim line where wall meets floor, and the
   * eye latches onto it instead of the cube seams. One InstancedMesh = 1 draw call.
   */
  _buildSkirting() {
    const faces = [];
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let z = 0; z < this.rows; z++) {
      for (let x = 0; x < this.cols; x++) {
        if (this.grid[z][x] !== 0) continue;              // stand on floor cells
        for (const [dx, dz] of dirs)
          if (this.isWall(x + dx, z + dz)) faces.push({ x, z, dx, dz });
      }
    }
    if (!faces.length) return;

    const h = 0.16;
    const geo = new THREE.BoxGeometry(this.cell, h, 0.05);
    const mat = new THREE.MeshStandardMaterial({ color: 0x4a3f26, roughness: 0.75, metalness: 0.05 });
    const mesh = new THREE.InstancedMesh(geo, mat, faces.length);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const dummy = new THREE.Object3D();
    faces.forEach((f, i) => {
      const w = this.cellToWorld(f.x, f.z);
      dummy.position.set(
        w.x + f.dx * (this.cell / 2 - 0.025), h / 2, w.z + f.dz * (this.cell / 2 - 0.025)
      );
      dummy.rotation.y = f.dx !== 0 ? Math.PI / 2 : 0;    // face the wall
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    this._add(mesh);
    this._materials.push(mat);
  }

  _buildLights() {
    const t = this.theme, H = this.wallHeight;
    const spacing = t.lightSpacing;
    const maxLights = 46;
    const panelGeo = new THREE.PlaneGeometry(this.cell * 0.7, this.cell * 0.7);
    this._panelGeo = panelGeo;

    for (let z = 1; z < this.rows; z += spacing) {
      for (let x = 1; x < this.cols; x += spacing) {
        if (this.grid[z][x] !== 0) continue;
        if (this._lights.length >= maxLights) break;
        const w = this.cellToWorld(x, z);

        // DARK SECTIONS: ~28% of fixtures are dead. Some get a red emergency
        // light instead, which is where the game gets genuinely tense.
        const dead = BR.rand() < 0.28;
        if (dead) {
          if (BR.rand() < 0.45) this._addEmergencyLight(w.x, w.z);
          continue;
        }

        // Working fluorescent: a bright panel + a metal housing + a point light.
        const panelMat = new THREE.MeshBasicMaterial({ color: t.lightColor });
        const panel = new THREE.Mesh(panelGeo, panelMat);
        panel.rotation.x = Math.PI / 2;
        panel.position.set(w.x, H - 0.02, w.z);
        this._add(panel);
        this._materials.push(panelMat);

        const housing = BR.Props.lightHousing(this.mats.metal, this.cell);
        housing.position.set(w.x, H - 0.05, w.z);
        this._add(housing);

        const light = new THREE.PointLight(t.lightColor, t.lightIntensity, t.lightDistance, 2);
        light.position.set(w.x, H - 0.3, w.z);
        this._add(light);

        this._lights.push({
          light, panelMat,
          base: t.lightIntensity,
          baseColor: new THREE.Color(t.lightColor),
          nextEvent: 1 + BR.rand() * 6,
          flickerLeft: 0,
        });
      }
    }
  }

  _addEmergencyLight(x, z) {
    const H = this.wallHeight;
    const mat = new THREE.MeshBasicMaterial({ color: 0xff2a1a });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), mat);
    bulb.position.set(x, H - 0.25, z);
    this._add(bulb);
    this._materials.push(mat);
    const light = new THREE.PointLight(0xff3020, 0.5, 9, 2);
    light.position.set(x, H - 0.35, z);
    this._add(light);
    // Slow pulsing rather than flicker.
    this._lights.push({ light, panelMat: mat, base: 0.5,
      baseColor: new THREE.Color(0xff3020), emergency: true, phase: BR.rand() * 6 });
  }

  /* ---- Props: pipes, vents, clutter, broken ceiling panels ---- */
  _buildProps() {
    const H = this.wallHeight, cell = this.cell;
    const cableMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 1 });
    this._materials.push(cableMat);

    for (let z = 1; z < this.rows - 1; z++) {
      for (let x = 1; x < this.cols - 1; x++) {
        if (this.grid[z][x] !== 0) continue;
        const w = this.cellToWorld(x, z);

        // Ceiling PIPES run along corridors (cells open north-south).
        if (!this.isWall(x, z - 1) && !this.isWall(x, z + 1) && BR.rand() < 0.10) {
          const pipe = BR.Props.pipe(this.mats.metal, cell);
          pipe.rotation.z = 0;                    // orient along Z
          pipe.rotation.y = Math.PI / 2;
          pipe.position.set(w.x + 1.2, H - 0.35, w.z);
          this._add(pipe);
        }

        // BROKEN ceiling panels.
        if (BR.rand() < 0.05) {
          const bp = BR.Props.brokenPanel(this.mats.dark, this.mats.ceil, cableMat, cell);
          bp.position.set(w.x, H - 0.03, w.z);
          this._add(bp);
        }

        // Floor CLUTTER pushed against a wall so it never blocks movement.
        if (BR.rand() < 0.06) {
          const nearWall = this._adjacentWallOffset(x, z);
          if (nearWall) {
            const stack = BR.Props.crateStack(this.mats.crate);
            stack.position.set(w.x + nearWall.x * 1.2, 0, w.z + nearWall.z * 1.2);
            stack.rotation.y = BR.rand() * Math.PI;
            this._add(stack);
          }
        }

        // Wall VENTS.
        if (BR.rand() < 0.04) {
          const side = this._adjacentWallOffset(x, z);
          if (side) {
            const vent = BR.Props.vent(this.mats.metal, this.mats.dark);
            vent.position.set(w.x + side.x * (cell / 2 - 0.05), 1.7, w.z + side.z * (cell / 2 - 0.05));
            if (side.x !== 0) vent.rotation.y = Math.PI / 2;
            this._add(vent);
          }
        }
      }
    }
  }

  /* ---- Grime decals on walls + floor ---- */
  _buildDecals() {
    const kinds = ["stain", "leak", "dirt"];
    const geo = new THREE.PlaneGeometry(1.4, 1.8);
    for (let n = 0; n < 40; n++) {
      const c = this.randomFloorCell();
      const side = this._adjacentWallOffset(c.cx, c.cz);
      if (!side) continue;
      const w = this.cellToWorld(c.cx, c.cz);
      const kind = kinds[(BR.rand() * kinds.length) | 0];
      const mat = new THREE.MeshBasicMaterial({
        map: BR.Textures.decal(kind), transparent: true, depthWrite: false, opacity: 0.85,
      });
      this._materials.push(mat);
      const decal = new THREE.Mesh(geo, mat);
      const h = kind === "dirt" ? 0.05 : 1.2;
      decal.position.set(
        w.x + side.x * (this.cell / 2 - 0.03), h, w.z + side.z * (this.cell / 2 - 0.03)
      );
      if (kind === "dirt") decal.rotation.x = -Math.PI / 2;         // on the floor
      else if (side.x !== 0) decal.rotation.y = side.x > 0 ? -Math.PI / 2 : Math.PI / 2;
      else decal.rotation.y = side.z > 0 ? Math.PI : 0;
      this._add(decal);
    }
  }

  /** If an adjacent cell is a wall, return a unit offset toward it. */
  _adjacentWallOffset(cx, cz) {
    if (this.isWall(cx + 1, cz)) return { x: 1, z: 0 };
    if (this.isWall(cx - 1, cz)) return { x: -1, z: 0 };
    if (this.isWall(cx, cz + 1)) return { x: 0, z: 1 };
    if (this.isWall(cx, cz - 1)) return { x: 0, z: -1 };
    return null;
  }

  /* ==========================================================
     DOORS  (lockable, gated by an inventory key type)
     ========================================================== */
  /**
   * Turn a floor cell into a door. If `keyType` is given the door is LOCKED
   * until the player has that item; otherwise it just opens on use.
   */
  addDoor(cx, cz, keyType, reward) {
    this.grid[cz][cx] = 1;                       // solid until opened
    const w = this.cellToWorld(cx, cz);
    const doorMat = BR.Textures.material("metal", "#584b33", { repeat: 1 });
    this._materials.push(doorMat);
    const door = new THREE.Mesh(
      new THREE.BoxGeometry(this.cell * 0.9, this.wallHeight * 0.95, 0.16), doorMat
    );
    door.position.set(w.x, this.wallHeight * 0.475, w.z);
    door.castShadow = true;
    this._add(door);

    const self = this;
    this.addInteractable({
      cx, cz, x: w.x, z: w.z, radius: 2.2, object3D: door, once: false,
      prompt() {
        const kn = keyType && BR.Items.DEFS[keyType] ? BR.Items.DEFS[keyType].name : keyType;
        return keyType ? "[E] Locked — need " + kn : "[E] Open door";
      },
      use(player) {
        if (keyType && !player.inventory.has(keyType)) {
          const kn = BR.Items.DEFS[keyType] ? BR.Items.DEFS[keyType].name : keyType;
          return { message: "The door is locked. You need a " + kn + ".", keep: true };
        }
        if (keyType) player.inventory.consume(keyType);
        self.grid[cz][cx] = 0;                   // now walkable
        self._floorCells = null;
        door.visible = false;
        if (BR.audio) BR.audio.doorOpen();
        self.removeInteractable(this);
        // Opening a stocked closet hands you the loot inside.
        let msg = "The door creaks open.";
        if (reward) msg += " " + BR.Items.applyEffect(player, reward);
        return { message: msg };
      },
    });
  }

  /* ==========================================================
     INTERACTABLES
     ========================================================== */
  /**
   * Every interactable gets a stable NETWORK ID. Because all clients generate
   * the level from the same seed in the same order, nid N refers to the same
   * object on every machine — that's how "player 2 took the battery" syncs.
   */
  addInteractable(obj) {
    obj.nid = this._nidCounter = (this._nidCounter || 0) + 1;
    this.interactables.push(obj);
  }
  removeInteractable(obj) {
    const i = this.interactables.indexOf(obj);
    if (i >= 0) this.interactables.splice(i, 1);
  }
  /** Nearest interactable within its own radius of the player, or null. */
  nearestInteractable(player) {
    let best = null, bestD = Infinity;
    for (const it of this.interactables) {
      const d = Math.hypot(player.position.x - it.x, player.position.z - it.z);
      if (d <= it.radius && d < bestD) { best = it; bestD = d; }
    }
    return best;
  }

  /* ==========================================================
     PER-FRAME UPDATE
     ========================================================== */
  update(dt, player) {
    this._updateFlicker(dt);
    this._animateItems(dt);
    if (player && !this.objectiveComplete) this.updateObjective(player);
  }

  /** Bob + spin floating pickups so they read as "grab me". */
  _animateItems(dt) {
    for (const it of this.items) {
      it.phase += dt * 2;
      it.mesh.position.y = it.baseY + Math.sin(it.phase) * 0.12;
      it.mesh.rotation.y += dt * 1.5;
    }
  }

  /** Register a pickup mesh for animation (called by BR.Items). */
  registerItemMesh(mesh, baseY) {
    this.items.push({ mesh, baseY, phase: BR.rand() * 6 });
  }
  unregisterItemMesh(mesh) {
    this.items = this.items.filter((i) => i.mesh !== mesh);
  }

  /**
   * Carve a safe 1-cell LOOT CLOSET behind a locked door. It looks for a
   * dead-end wall pocket (a wall cell surrounded by walls on 3 sides) next to
   * an open corridor, so locking it can never block the main objective.
   * Returns true if one was created.
   */
  addLockedCloset(keyType, lootType) {
    for (let tries = 0; tries < 400; tries++) {
      const cx = 1 + ((BR.rand() * (this.cols - 2)) | 0);
      const cz = 1 + ((BR.rand() * (this.rows - 2)) | 0);
      if (this.grid[cz][cx] !== 1) continue;                 // must be a wall cell
      // Count open neighbours — we want exactly one (a pocket off a corridor).
      const nb = [[1,0],[-1,0],[0,1],[0,-1]];
      let open = 0, entry = null;
      for (const [dx, dz] of nb) {
        if (!this.isWall(cx + dx, cz + dz)) { open++; entry = { dx, dz }; }
      }
      if (open !== 1) continue;
      // Turn this pocket into a locked door whose reward is the loot inside.
      this.addDoor(cx, cz, keyType, lootType);
      return true;
    }
    return false;
  }

  _updateFlicker(dt) {
    // BLACKOUT: the Director can plunge everything into darkness for a beat.
    if (this._blackout > 0) {
      this._blackout -= dt;
      const dark = this._blackout > 0;
      for (const L of this._lights) {
        if (L.dead) continue;
        L.light.intensity = dark ? 0 : L.base;
        if (L.panelMat) {
          if (dark) L.panelMat.color.setRGB(0, 0, 0);
          else L.panelMat.color.copy(L.baseColor);
        }
      }
      return;
    }

    const dread = this._dread;                 // 0..1, higher = flicker faster
    for (const L of this._lights) {
      if (L.dead) { L.light.intensity = 0; continue; }   // exploded / permanently out
      if (L.emergency) {
        L.phase += dt * 2.2;
        L.light.intensity = L.base * (0.55 + 0.45 * (0.5 + 0.5 * Math.sin(L.phase)));
        continue;
      }
      if (L.flickerLeft > 0) {
        L.flickerLeft -= dt;
        const on = BR.rand() > 0.45;
        L.light.intensity = on ? L.base : L.base * 0.1;
        L.panelMat.color.copy(L.baseColor).multiplyScalar(on ? 1 : 0.18);
      } else {
        // Lights near the monster stutter far more often (dread).
        L.nextEvent -= dt * (1 + dread * 4);
        if (L.nextEvent <= 0) {
          if (BR.rand() < 0.7 + dread * 0.25) {
            L.flickerLeft = 0.1 + BR.rand() * 0.55;
            if (BR.audio) BR.audio.lightBuzz();
          }
          L.nextEvent = (1.2 + BR.rand() * 4.5) / (1 + dread * 2);
        }
        L.light.intensity = L.base;
        L.panelMat.color.copy(L.baseColor);
      }
    }
  }

  /* ---- Horror light hooks (called by the Fear Director) ---- */
  setDread(d) { this._dread = Math.max(0, Math.min(1, d)); }
  forceBlackout(sec) { this._blackout = Math.max(this._blackout, sec); }

  /** Make a bunch of lights stutter at once. */
  flickerBurst() {
    for (const L of this._lights)
      if (!L.emergency && !L.dead && BR.rand() < 0.7) L.flickerLeft = 0.3 + BR.rand() * 0.7;
    if (BR.audio) BR.audio.lightBuzz();
  }

  /** Overload + kill the nearest working fixture with a flash and a smash. */
  explodeNearestLight(pos) {
    let best = null, bd = Infinity;
    for (const L of this._lights) {
      if (L.dead || L.emergency) continue;
      const lp = L.light.position;
      const d = Math.hypot(lp.x - pos.x, lp.z - pos.z);
      if (d < bd) { bd = d; best = L; }
    }
    if (BR.audio) BR.audio.glassBreak(0);
    if (!best || bd > 28) return;
    best.light.intensity = best.base * 3;           // bright pop...
    if (best.panelMat) best.panelMat.color.copy(best.baseColor).multiplyScalar(2.5);
    setTimeout(() => {                               // ...then dead forever
      best.dead = true;
      best.light.intensity = 0;
      if (best.panelMat) best.panelMat.color.setRGB(0, 0, 0);
    }, 90);
  }

  /**
   * PERFORMANCE: only keep lights near the player switched on. On a huge map
   * this keeps the shader's light count low (and the far map pitch black).
   */
  updateActiveLights(pos) {
    const r = BR.Config.lights.activeRadius;
    for (const L of this._lights) {
      const lp = L.light.position;
      const d = Math.hypot(lp.x - pos.x, lp.z - pos.z);
      L.light.visible = d < r && !L.dead;
    }
  }

  /** Is a world point standing under/near a working fixture? (drives sanity) */
  isLitAt(pos) {
    if (this._blackout > 0) return false;
    for (const L of this._lights) {
      if (L.dead || !L.light.visible || L.light.intensity < 0.1) continue;
      if (Math.hypot(L.light.position.x - pos.x, L.light.position.z - pos.z) < 7) return true;
    }
    return false;
  }

  updateObjective(/* player */) {}

  /* ==========================================================
     A glowing marker pillar + light (exits, switches, keys)
     ========================================================== */
  addBeacon(cx, cz, colorHex, height) {
    const w = this.cellToWorld(cx, cz);
    const h = height || this.wallHeight * 0.8;
    const geo = new THREE.CylinderGeometry(0.18, 0.18, h, 10);
    const mat = new THREE.MeshBasicMaterial({ color: colorHex });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(w.x, h / 2, w.z);
    this._add(mesh);
    const light = new THREE.PointLight(colorHex, 1.1, 11, 2);
    light.position.set(w.x, h * 0.7, w.z);
    this._add(light);
    this._materials.push(mat);
    return { x: w.x, z: w.z, cx, cz, mesh, light, mat, active: true };
  }

  /* ==========================================================
     COLLISION (circle vs wall cells)
     ========================================================== */
  resolveCollision(pos, radius) {
    for (let pass = 0; pass < 2; pass++) {
      const c = this.worldToCell(pos.x, pos.z);
      for (let cz = c.cz - 1; cz <= c.cz + 1; cz++) {
        for (let cx = c.cx - 1; cx <= c.cx + 1; cx++) {
          if (!this.isWall(cx, cz)) continue;
          const minX = cx * this.cell, maxX = minX + this.cell;
          const minZ = cz * this.cell, maxZ = minZ + this.cell;
          const nx = Math.max(minX, Math.min(pos.x, maxX));
          const nz = Math.max(minZ, Math.min(pos.z, maxZ));
          let dx = pos.x - nx, dz = pos.z - nz;
          let d2 = dx * dx + dz * dz;
          if (d2 < radius * radius) {
            if (d2 > 1e-8) {
              const d = Math.sqrt(d2), push = radius - d;
              pos.x += (dx / d) * push; pos.z += (dz / d) * push;
            } else {
              const left = pos.x - minX, right = maxX - pos.x;
              const up = pos.z - minZ, down = maxZ - pos.z;
              const m = Math.min(left, right, up, down);
              if (m === left) pos.x = minX - radius;
              else if (m === right) pos.x = maxX + radius;
              else if (m === up) pos.z = minZ - radius;
              else pos.z = maxZ + radius;
            }
          }
        }
      }
    }
  }

  /* ==========================================================
     LINE OF SIGHT
     ========================================================== */
  hasLineOfSight(ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az;
    const dist = Math.hypot(dx, dz);
    const steps = Math.ceil(dist / (this.cell * 0.25));
    for (let i = 1; i < steps; i++) {
      const s = i / steps;
      const c = this.worldToCell(ax + dx * s, az + dz * s);
      if (this.isWall(c.cx, c.cz)) return false;
    }
    return true;
  }

  /* ==========================================================
     PATHFINDING (BFS over floor cells)
     ========================================================== */
  findPath(scx, scz, gcx, gcz) {
    if (this.isWall(gcx, gcz) || this.isWall(scx, scz)) return null;
    if (scx === gcx && scz === gcz) return [];
    const cols = this.cols;
    const key = (x, z) => z * cols + x;
    const queue = [{ cx: scx, cz: scz }];
    const cameFrom = new Map();
    cameFrom.set(key(scx, scz), null);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      if (cur.cx === gcx && cur.cz === gcz) {
        const path = [];
        let node = cur;
        while (node) {
          const k = key(node.cx, node.cz);
          if (cameFrom.get(k) === null) break;
          path.push(node); node = cameFrom.get(k);
        }
        path.reverse();
        return path;
      }
      for (const [dx, dz] of dirs) {
        const nx = cur.cx + dx, nz = cur.cz + dz;
        if (this.isWall(nx, nz)) continue;
        const k = key(nx, nz);
        if (cameFrom.has(k)) continue;
        cameFrom.set(k, cur);
        queue.push({ cx: nx, cz: nz });
      }
    }
    return null;
  }

  distToWorld(player, x, z) {
    return Math.hypot(player.position.x - x, player.position.z - z);
  }

  /* ==========================================================
     BOOKKEEPING + CLEANUP
     ========================================================== */
  _add(obj) { this.scene.add(obj); this._objects.push(obj); }

  dispose() {
    for (const enemy of this.enemies) enemy.dispose();
    this.enemies.length = 0;
    this.interactables.length = 0;

    // Traverse everything we added and free GPU memory.
    const geos = new Set();
    for (const obj of this._objects) {
      obj.traverse && obj.traverse((o) => { if (o.geometry) geos.add(o.geometry); });
      if (obj.geometry) geos.add(obj.geometry);
      this.scene.remove(obj);
    }
    geos.forEach((g) => g.dispose());
    for (const m of this._materials) m.dispose();
    if (this._panelGeo) this._panelGeo.dispose();

    this._objects.length = 0;
    this._materials.length = 0;
    this._lights.length = 0;
    this.scene.fog = null;
  }
};
