/* ============================================================
   Level0Entity.js  —  "The Watcher"  (VISION-FOCUSED)
   ------------------------------------------------------------
   A tall, pale humanoid that hunts almost entirely by SIGHT. Wide
   field of view and long range — the instant it sees you it
   commits to a chase you can only escape by breaking line of
   sight (turn a corner) or sprinting. It is deaf, so you can slip
   behind it quietly.
   ============================================================ */

BR.Level0Entity = class extends BR.Enemy {
  constructor(level, spawnCell) {
    super(level, spawnCell, {
      patrolSpeed: 2.7,
      chaseSpeed: 4.5,          // faster than your walk — sprint or hide
      searchSpeed: 2.3,
      visionRange: 26,
      fov: Math.PI * 0.6,       // wide cone
      loseSightTime: 3.5,
      searchTime: 7,
      useVision: true,
      useHearing: false,
      catchDist: 1.1,
      height: 3.0,
      skin: 0xcabfa6,          // pale, sickly
      eyeColor: 0x1a0a00,      // near-black
    });
  }
};
