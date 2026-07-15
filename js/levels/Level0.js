/* ============================================================
   Level0.js  —  "The endless yellow offices"  (Version 3)
   ------------------------------------------------------------
   A MUCH larger, more varied level meant to make you feel lost:
   a big maze of maintenance corridors punctuated by rooms of
   different sizes, cubicle farms, a flooded room, and storage
   areas. Three vertical "zones" have slightly different wallpaper
   so areas feel distinct yet disorientating.

   OBJECTIVE (multi-step, forces exploration):
     1. Find 3 FUSES scattered in distant rooms.
     2. Insert them at the BREAKER to restore power.
     3. The EXIT unlocks — escape.

   MONSTER: BR.Level0Entity ("The Watcher").
   ============================================================ */

BR.Level0 = class extends BR.GridLevel {
  constructor(scene) {
    super(scene);
    this.name = "LEVEL 0";
    this.objectiveText = "Find 3 fuses to restore power.";

    this.theme = {
      wallColor: "#c6ad3f",
      // Slightly different wallpaper per zone (left → middle → right).
      wallZones: ["#c6ad3f", "#bda23a", "#cdb64c"],
      floorKind: "carpet",
      floorColor: "#8a7833",
      ceilingColor: "#d8d2ac",
      fogColor: 0x9c8c33,
      fogNear: 5,
      fogFar: 34,
      ambient: 0.16,           // dark — you NEED the flashlight now
      lightColor: 0xfff4cf,
      lightIntensity: 1.15,
      lightDistance: 16,
      lightSpacing: 5,         // sparser fixtures = more darkness
    };

    this._power = { inserted: 0, on: false };

    this._generate();
    this.build();
    this._placeObjective();
    this._decorateRooms();
    this._spawnLoot();
    this._spawnEntities();
  }

  /* ---------------- generation ---------------- */
  _generate() {
    const S = 49;                                   // odd → clean maze
    const cols = S, rows = S;
    const grid = [];
    for (let z = 0; z < rows; z++) grid.push(new Array(cols).fill(1));

    // 1) Recursive-backtracker maze (tiny maintenance corridors everywhere).
    const stack = [[1, 1]]; grid[1][1] = 0;
    const dirs = [[2, 0], [-2, 0], [0, 2], [0, -2]];
    while (stack.length) {
      const [x, z] = stack[stack.length - 1];
      const opts = [];
      for (const [dx, dz] of dirs) {
        const nx = x + dx, nz = z + dz;
        if (nx > 0 && nz > 0 && nx < cols - 1 && nz < rows - 1 && grid[nz][nx] === 1)
          opts.push([nx, nz, dx, dz]);
      }
      if (!opts.length) { stack.pop(); continue; }
      const [nx, nz, dx, dz] = opts[(BR.rand() * opts.length) | 0];
      grid[z + dz / 2][x + dx / 2] = 0; grid[nz][nx] = 0;
      stack.push([nx, nz]);
    }
    this.grid = grid;

    // 2) Carve rooms of varying sizes.
    this._rooms = [];
    for (let i = 0; i < 13; i++) {
      const w = 3 + (BR.rand() * 6 | 0);
      const h = 3 + (BR.rand() * 5 | 0);
      const x = 1 + (BR.rand() * (cols - w - 2) | 0);
      const z = 1 + (BR.rand() * (rows - h - 2) | 0);
      for (let zz = z; zz < z + h; zz++)
        for (let xx = x; xx < x + w; xx++) grid[zz][xx] = 0;
      this._rooms.push({ x, z, w, h, cx: x + (w >> 1), cz: z + (h >> 1) });
    }

    // 3) Extra openings → loops + shortcuts (less dead-endy, more confusing).
    for (let z = 1; z < rows - 1; z++)
      for (let x = 1; x < cols - 1; x++)
        if (grid[z][x] === 1 && BR.rand() < 0.06) grid[z][x] = 0;

    this.cols = cols; this.rows = rows;

    // 4) Spawn in the first room; pick objective rooms by distance.
    const spawnRoom = this._rooms[0];
    const s = this.cellToWorld(spawnRoom.cx, spawnRoom.cz);
    this.playerSpawn = { x: s.x, z: s.z, yaw: 0 };
    this._spawnRoom = spawnRoom;

    // Sort rooms by distance from spawn.
    const dist = (r) => Math.hypot(r.cx - spawnRoom.cx, r.cz - spawnRoom.cz);
    const sorted = this._rooms.slice(1).sort((a, b) => dist(a) - dist(b));
    this._exitRoom = sorted[sorted.length - 1];                 // farthest
    // Breaker = room nearest the map center.
    const midC = cols / 2, midR = rows / 2;
    this._breakerRoom = this._rooms.reduce((best, r) =>
      (Math.hypot(r.cx - midC, r.cz - midR) < Math.hypot(best.cx - midC, best.cz - midR) ? r : best));
    // Three spread-out fuse rooms from the farther half.
    const pool = sorted.filter((r) => r !== this._exitRoom && r !== this._breakerRoom);
    this._fuseRooms = [pool[pool.length - 2], pool[(pool.length / 2) | 0], pool[1]]
      .filter(Boolean);

    // 5) Cubicles in a couple of large, non-objective rooms.
    const objRooms = new Set([this._spawnRoom, this._exitRoom, this._breakerRoom, ...this._fuseRooms]);
    let cubicled = 0;
    for (const r of this._rooms) {
      if (cubicled >= 2) break;
      if (objRooms.has(r) || r.w < 6 || r.h < 5) continue;
      for (let x = r.x + 1; x < r.x + r.w - 1; x += 2)
        for (let z = r.z; z < r.z + r.h - 1; z++) grid[z][x] = 1;  // leave bottom row = aisle
      cubicled++;
    }

    // 6) Guarantee every objective is reachable from spawn (safety net).
    for (const r of [this._breakerRoom, this._exitRoom, ...this._fuseRooms])
      this._ensureReachable(spawnRoom.cx, spawnRoom.cz, r.cx, r.cz);
    this._floorCells = null;
  }

  /** If `b` isn't reachable from `a`, carve an L-shaped tunnel to it. */
  _ensureReachable(ax, az, bx, bz) {
    const seen = new Set(); const key = (x, z) => z * this.cols + x;
    const q = [[ax, az]]; seen.add(key(ax, az)); let head = 0;
    while (head < q.length) {
      const [x, z] = q[head++];
      if (x === bx && z === bz) return;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= this.cols || nz >= this.rows) continue;
        if (this.grid[nz][nx] === 1 || seen.has(key(nx, nz))) continue;
        seen.add(key(nx, nz)); q.push([nx, nz]);
      }
    }
    // Unreachable — carve a tunnel (keep 1-cell border intact).
    const cl = (v, max) => Math.max(1, Math.min(max - 2, v));
    for (let x = Math.min(ax, bx); x <= Math.max(ax, bx); x++) this.grid[cl(az, this.rows)][cl(x, this.cols)] = 0;
    for (let z = Math.min(az, bz); z <= Math.max(az, bz); z++) this.grid[cl(z, this.rows)][cl(bx, this.cols)] = 0;
  }

  /* ---------------- objective ---------------- */
  _placeObjective() {
    // Fuses.
    for (const r of this._fuseRooms) BR.Items.spawn(this, "fuse", r.cx, r.cz);

    // Breaker (orange beacon + interactable).
    this._breaker = this.addBeacon(this._breakerRoom.cx, this._breakerRoom.cz, 0xffa030, this.wallHeight * 0.6);
    const self = this;
    this.addInteractable({
      x: this._breaker.x, z: this._breaker.z, radius: 2.4,
      prompt() {
        return self._power.on ? "[E] Power restored"
          : "[E] Insert fuse (" + self._power.inserted + "/3)";
      },
      use(player) {
        if (self._power.on) return { message: "Power is already on.", keep: true };
        if (!player.inventory.has("fuse")) return { message: "You need a fuse.", keep: true };
        player.inventory.consume("fuse");
        self._power.inserted++;
        if (BR.audio) BR.audio.powerSwitch();
        if (self._power.inserted >= 3) {
          self._power.on = true;
          self._activateExit();
          self.objectiveText = "Power restored — reach the exit.";
          if (BR.ui) BR.ui.setObjective(self.objectiveText);
          return { message: "The breaker hums to life. Power restored." };
        }
        self.objectiveText = "Fuses: " + self._power.inserted + "/3 inserted.";
        if (BR.ui) BR.ui.setObjective(self.objectiveText);
        return { message: "Fuse inserted (" + self._power.inserted + "/3).", keep: true };
      },
    });

    // Exit (sealed red beacon until power is on).
    this._exit = this.addBeacon(this._exitRoom.cx, this._exitRoom.cz, 0x661111);
    this._exit.light.intensity = 0.3;
    this.addInteractable({
      x: this._exit.x, z: this._exit.z, radius: 2.2,
      prompt() { return self._power.on ? "[E] Escape" : "[E] Exit sealed — restore power"; },
      use(player) {
        if (!self._power.on) return { message: "The exit is sealed. Restore power first.", keep: true };
        self.objectiveComplete = true;
        return { message: "You slip through the door..." };
      },
    });
  }

  _activateExit() {
    this._exit.mat.color.set(0x55ff77);
    this._exit.light.color.set(0x55ff77);
    this._exit.light.intensity = 1.2;
  }

  /* ---------------- room decoration ---------------- */
  _decorateRooms() {
    // Flood one non-objective room.
    const flood = this._rooms.find((r) => r !== this._spawnRoom && r.w >= 4 && r.h >= 4);
    if (flood) this._addRoomWater(flood);

    // Storage clutter in a couple of rooms.
    let storage = 0;
    for (const r of this._rooms) {
      if (storage >= 2) break;
      if (r === this._spawnRoom || r === flood) continue;
      for (let n = 0; n < 3; n++) {
        const cx = r.x + (BR.rand() * r.w | 0), cz = r.z + (BR.rand() * r.h | 0);
        if (this.isWall(cx, cz)) continue;
        const w = this.cellToWorld(cx, cz);
        const stack = BR.Props.crateStack(this.mats.crate);
        stack.position.set(w.x, 0, w.z); stack.rotation.y = BR.rand() * Math.PI;
        this._add(stack);
      }
      storage++;
    }
  }

  _addRoomWater(r) {
    const w = r.w * this.cell, d = r.h * this.cell;
    const cx = (r.x + r.w / 2) * this.cell, cz = (r.z + r.h / 2) * this.cell;
    const tex = BR.Textures.water("#3a5a66");
    tex.repeat.set(r.w, r.h);
    const mat = new THREE.MeshStandardMaterial({
      map: tex, transparent: true, opacity: 0.55, color: 0x50707a, roughness: 0.15,
    });
    const water = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    water.rotation.x = -Math.PI / 2;
    water.position.set(cx, 0.05, cz);
    this._add(water); this._materials.push(mat);
  }

  /* ---------------- loot + storytelling ---------------- */
  _spawnLoot() {
    BR.Items.scatter(this, "battery", 3);            // batteries are scarce now
    const mc = this.randomFloorCell();               // the ONE map, hidden somewhere
    BR.Items.spawn(this, "map", mc.cx, mc.cz);

    const lore = [
      "MISSING PERSON REPORT: 6 staff unaccounted for since the 14th. Do NOT search alone.",
      "Security log 03:12 — motion detected in Sector C. No one is scheduled tonight.",
      "Whiteboard scrawl: IF THE LIGHTS GO OUT, STOP MOVING. It hunts sound.",
      "Maintenance memo: fuses relocated to storage rooms for 'safety'. Breaker is dead without them.",
      "Torn page: '...it was so TALL. It didn't have a face, just—'",
      "Sticky note: the walls all look the same. I've passed this desk four times.",
    ];
    for (const text of lore) {
      const c = this.randomFloorCell();
      BR.Items.spawnNote(this, c.cx, c.cz, text);
    }
  }

  _spawnEntities() {
    // Start the entity far from the player (near the map center).
    let cell = { cx: this.cols >> 1, cz: this.rows >> 1 };
    if (this.isWall(cell.cx, cell.cz)) { const a = this.randomFloorCell(); cell = { cx: a.cx, cz: a.cz }; }
    this.enemies.push(new BR.Level0Entity(this, cell));
  }

  // Objective completion is handled via the EXIT interactable (press E).
  updateObjective() {}
};
