/* ============================================================
   Poolrooms.js  —  "Quiet, calm, and deeply wrong"  (Version 2)
   ------------------------------------------------------------
   Endless white-tiled halls flooded with shallow, still water, lit
   an unnatural blue. V2 uses glossy PBR tiles (wet reflections),
   adds loot and a locked room, and pairs it with the smartest
   monster of the three.

   OBJECTIVE: collect all 3 key items.
   MONSTER:   BR.PoolroomsEntity (intelligent "Stalker").
   ============================================================ */

BR.Poolrooms = class extends BR.GridLevel {
  constructor(scene) {
    super(scene);
    this.name = "THE POOLROOMS";
    this.objectiveText = "Collect the keys: 0 / 3";

    this.theme = {
      wallColor: "#cfe3e8",
      floorKind: "tile",
      floorColor: "#d8ecef",
      ceilingColor: "#cfe0e6",
      fogColor: 0x8fc8dc,
      fogNear: 8,
      fogFar: 40,
      ambient: 0.42,
      lightColor: 0xbfe6ff,
      lightIntensity: 0.9,
      lightDistance: 16,
      lightSpacing: 5,
    };

    this._keys = [];
    this._collected = 0;

    this._generate();
    this.build();
    this._addWater();
    this._placeKeys();
    this._spawnLoot();
    this._spawnEntities();
  }

  _generate() {
    const cols = 27, rows = 27;
    const grid = [];
    for (let z = 0; z < rows; z++) {
      const row = new Array(cols).fill(0);
      row[0] = 1; row[cols - 1] = 1;
      grid.push(row);
    }
    grid[0].fill(1);
    grid[rows - 1].fill(1);

    // Lattice of pillars.
    for (let z = 4; z < rows - 2; z += 4)
      for (let x = 4; x < cols - 2; x += 4)
        grid[z][x] = 1;

    // Short dividing walls → distinct rooms.
    for (let r = 0; r < 6; r++) {
      const zx = 3 + ((BR.rand() * (rows - 6)) | 0);
      const startX = 2 + ((BR.rand() * (cols - 8)) | 0);
      const len = 3 + ((BR.rand() * 4) | 0);
      for (let x = startX; x < startX + len && x < cols - 1; x++)
        if (BR.rand() < 0.8) grid[zx][x] = 1;
    }

    this.grid = grid;
    this._clear(2, 2);
    const s = this.cellToWorld(2, 2);
    this.playerSpawn = { x: s.x, z: s.z, yaw: Math.PI };

    this._keyCells = [
      { cx: cols - 3, cz: 2 },
      { cx: cols - 3, cz: rows - 3 },
      { cx: 2, cz: rows - 3 },
    ];
    for (const c of this._keyCells) this._clear(c.cx, c.cz);
  }

  _clear(cx, cz) {
    if (cx > 0 && cz > 0 && cx < this.grid[0].length - 1 && cz < this.grid.length - 1)
      this.grid[cz][cx] = 0;
  }

  /** A translucent blue plane just above the tiles = shallow water. */
  _addWater() {
    const worldW = this.cols * this.cell, worldD = this.rows * this.cell;
    const tex = BR.Textures.water("#4aa6c8");
    tex.repeat.set(this.cols * 0.5, this.rows * 0.5);
    const mat = new THREE.MeshStandardMaterial({
      map: tex, transparent: true, opacity: 0.5, color: 0x8fd6ec,
      roughness: 0.12, metalness: 0.0, envMapIntensity: 1.0,
    });
    const water = new THREE.Mesh(new THREE.PlaneGeometry(worldW, worldD), mat);
    water.rotation.x = -Math.PI / 2;
    water.position.set(worldW / 2, 0.08, worldD / 2);
    this._add(water);
    this._materials.push(mat);
  }

  _placeKeys() {
    for (const c of this._keyCells) {
      const beacon = this.addBeacon(c.cx, c.cz, 0x66f0ff, this.wallHeight * 0.4);
      beacon.collected = false;
      this._keys.push(beacon);
    }
  }

  _spawnLoot() {
    BR.Items.scatter(this, "battery", 2);
    const mc = this.randomFloorCell();
    BR.Items.spawn(this, "map", mc.cx, mc.cz);
    const n = this.randomFloorCell();
    BR.Items.spawn(this, "note", n.cx, n.cz);
    const k = this.randomFloorCell();
    BR.Items.spawn(this, "key", k.cx, k.cz);
    this.addLockedCloset("key", "vhs");
  }

  _spawnEntities() {
    const spawn = { cx: (this.cols / 2) | 0, cz: (this.rows / 2) | 0 };
    if (this.isWall(spawn.cx, spawn.cz)) {
      const alt = this.randomFloorCell(); spawn.cx = alt.cx; spawn.cz = alt.cz;
    }
    this.enemies.push(new BR.PoolroomsEntity(this, spawn));
  }

  updateObjective(player) {
    for (const key of this._keys) {
      if (key.collected) continue;
      if (this.distToWorld(player, key.x, key.z) < this.cell * 0.7) {
        key.collected = true;
        key.mesh.visible = false;
        key.light.intensity = 0;
        this._collected++;
        this.objectiveText = "Collect the keys: " + this._collected + " / 3";
        if (BR.ui) BR.ui.setObjective(this.objectiveText);
        if (BR.audio) BR.audio.pickup();
      }
    }
    if (this._collected >= this._keys.length) this.objectiveComplete = true;
  }
};
