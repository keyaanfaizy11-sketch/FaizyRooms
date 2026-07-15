/* ============================================================
   PoolroomsEntity.js  —  "The Stalker"  (HIGHLY INTELLIGENT)
   ------------------------------------------------------------
   Slow and patient on the surface, but the cleverest of the three.
   It patrols a methodical circuit, and when it hunts it:
     • PREDICTS where you're going (leads its aim), and
     • FLANKS — cutting ahead to intercept instead of trailing you, and
     • checks likely HIDING SPOTS while searching.
   Because it patrols a route rather than teleporting to you, it
   genuinely doesn't always know where you are — which is what makes
   it feel unpredictable rather than scripted.
   ============================================================ */

BR.PoolroomsEntity = class extends BR.Enemy {
  constructor(level, spawnCell) {
    super(level, spawnCell, {
      patrolSpeed: 2.0,         // slow, deliberate
      chaseSpeed: 4.3,          // still faster than your walk
      searchSpeed: 2.2,
      visionRange: 20,
      fov: Math.PI * 0.6,
      loseSightTime: 5,
      searchTime: 11,           // extremely persistent
      useVision: true,
      useHearing: true,
      hearingSensitivity: 1.0,
      smart: true,              // enables prediction + flanking + hiding checks
      predictLead: 0.7,
      flankChance: 0.45,
      catchDist: 1.1,
      height: 3.1,
      skin: 0xd8d2c4,          // very pale
      eyeColor: 0x0a1418,      // black, wet-looking
    });

    // Build a methodical patrol circuit across all open rooms.
    this._circuit = this._buildCircuit();
    this._circuitIndex = 0;
  }

  _buildCircuit() {
    const points = [];
    const step = 5;
    for (let z = 2; z < this.level.rows; z += step)
      for (let x = 2; x < this.level.cols; x += step)
        if (!this.level.isWall(x, z)) points.push({ cx: x, cz: z });
    return points;
  }

  /** Sweep the circuit in order instead of wandering randomly. */
  _pickPatrolTarget() {
    if (this._circuit.length === 0) return this.level.randomFloorCell();
    const target = this._circuit[this._circuitIndex];
    this._circuitIndex = (this._circuitIndex + 1) % this._circuit.length;
    return target;
  }
};
