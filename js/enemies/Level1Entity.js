/* ============================================================
   Level1Entity.js  —  "The Listener"  (HEARING-FOCUSED)
   ------------------------------------------------------------
   In the pitch-black warehouse this creature barely sees, so it
   hunts by SOUND. Walking is fairly quiet; SPRINTING throws a huge
   noise radius it will track from across the level. It investigates
   every disturbance. Move slow in the dark; only run if you must.
   ============================================================ */

BR.Level1Entity = class extends BR.Enemy {
  constructor(level, spawnCell) {
    super(level, spawnCell, {
      patrolSpeed: 2.6,
      chaseSpeed: 4.4,
      searchSpeed: 2.4,
      visionRange: 13,          // short — it's blind out here
      fov: Math.PI * 0.45,
      loseSightTime: 4,
      searchTime: 9,            // stubborn searcher
      useVision: true,
      useHearing: true,         // KEY: it hears you
      hearingSensitivity: 1.2,
      catchDist: 1.1,
      height: 3.2,             // the tallest of the three
      skin: 0x2b2f33,          // dark silhouette
      eyeColor: 0x2a88ff,      // cold blue glow
    });
  }
};
