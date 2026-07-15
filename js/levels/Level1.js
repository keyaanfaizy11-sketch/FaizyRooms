/* ============================================================
   Level1.js  —  "The dark warehouse"  (Version 2)
   ------------------------------------------------------------
   A big, dim space of shelving rows and crates. Almost no ambient
   light — the flashlight and the few working fixtures are all you
   have. V2 adds concrete floors, loot, a keycard-locked storeroom,
   and a note.

   OBJECTIVE: restore power by activating all 3 switches.
   MONSTER:   BR.Level1Entity (hearing-focused "Listener").
   ============================================================ */

BR.Level1 = class extends BR.GridLevel {
  constructor(scene) {
    super(scene);
    this.name = "LEVEL 1";
    this.objectiveText = "Restore power: 0 / 3";

    this.theme = {
      wallColor: "#4a4636",
      floorKind: "concrete",
      floorColor: "#3a3a3c",
      ceilingColor: "#33322a",
      fogColor: 0x0b0b0a,
      fogNear: 4,
      fogFar: 24,
      ambient: 0.1,            // near-black
      lightColor: 0xbfc6d0,
      lightIntensity: 0.8,
      lightDistance: 12,
      lightSpacing: 6,
    };

    this._switches = [];
    this._activatedCount = 0;

    this._generate();
    this.build();
    this._placeSwitches();
    this._spawnLoot();
    this._spawnEntities();
  }

  _generate() {
    const cols = 29, rows = 29;
    const grid = [];
    for (let z = 0; z < rows; z++) {
      const row = new Array(cols).fill(0);
      row[0] = 1; row[cols - 1] = 1;
      grid.push(row);
    }
    grid[0].fill(1);
    grid[rows - 1].fill(1);

    for (let x = 3; x < cols - 3; x += 4)
      for (let z = 2; z < rows - 2; z++)
        if (z % 6 !== 0) grid[z][x] = 1;

    for (let z = 2; z < rows - 2; z++)
      for (let x = 2; x < cols - 2; x++)
        if (grid[z][x] === 0 && BR.rand() < 0.03) grid[z][x] = 1;

    this.grid = grid;
    this._clear(2, rows - 2);
    const s = this.cellToWorld(2, rows - 2);
    this.playerSpawn = { x: s.x, z: s.z, yaw: 0 };

    this._switchCells = [
      { cx: cols - 3, cz: rows - 3 },
      { cx: (cols / 2) | 0, cz: 2 },
      { cx: 2, cz: 2 },
    ];
    for (const c of this._switchCells) this._clear(c.cx, c.cz);
  }

  _clear(cx, cz) {
    if (cx > 0 && cz > 0 && cx < this.grid[0].length - 1 && cz < this.grid.length - 1)
      this.grid[cz][cx] = 0;
  }

  _placeSwitches() {
    for (const c of this._switchCells) {
      const beacon = this.addBeacon(c.cx, c.cz, 0xff4433, this.wallHeight * 0.55);
      beacon.on = false;
      this._switches.push(beacon);
    }
  }

  _spawnLoot() {
    BR.Items.scatter(this, "battery", 4);   // you REALLY want batteries here
    const mc = this.randomFloorCell();
    BR.Items.spawn(this, "map", mc.cx, mc.cz);
    const n = this.randomFloorCell();
    BR.Items.spawn(this, "note", n.cx, n.cz);
    const k = this.randomFloorCell();
    BR.Items.spawn(this, "keycard", k.cx, k.cz);
    this.addLockedCloset("keycard", "battery");
  }

  _spawnEntities() {
    const spawn = { cx: (this.cols / 2) | 0, cz: (this.rows / 2) | 0 };
    if (this.isWall(spawn.cx, spawn.cz)) {
      const alt = this.randomFloorCell(); spawn.cx = alt.cx; spawn.cz = alt.cz;
    }
    this.enemies.push(new BR.Level1Entity(this, spawn));
  }

  updateObjective(player) {
    for (const sw of this._switches) {
      if (sw.on) continue;
      if (this.distToWorld(player, sw.x, sw.z) < this.cell * 0.8) {
        sw.on = true;
        sw.mat.color.set(0x55ff77);
        sw.light.color.set(0x55ff77);
        this._activatedCount++;
        this.objectiveText = "Restore power: " + this._activatedCount + " / 3";
        if (BR.ui) BR.ui.setObjective(this.objectiveText);
        if (BR.audio) BR.audio.powerSwitch();
      }
    }
    if (this._activatedCount >= this._switches.length) this.objectiveComplete = true;
  }
};
