/* ============================================================
   Config.js  (Version 2)
   ------------------------------------------------------------
   Every "magic number" in the game lives here so you can tune the
   feel of the game in ONE place. New V2 blocks: flashlight,
   inventory, ai, and expanded audio.

   `BR` is our single global namespace. Every file attaches its
   pieces to it (BR.Config, BR.Player, BR.game, ...).
   ============================================================ */

window.BR = window.BR || {};

BR.Config = {

  /* ---- PLAYER MOVEMENT ---------------------------------- */
  player: {
    walkSpeed: 4.0,
    sprintSpeed: 6.6,
    radius: 0.35,
    eyeHeight: 1.7,
    mouseSensitivity: 0.0022,
    maxPitch: 1.45,
    accel: 12,
    interactRange: 2.4,      // how close you must be to pick things up / use doors
  },

  /* ---- STAMINA / SPRINT --------------------------------- */
  stamina: {
    max: 100,
    drainRate: 26,
    regenRate: 16,
    regenDelay: 0.6,
    minToSprint: 20,
  },

  /* ---- WORLD / GRID ------------------------------------- */
  world: {
    cellSize: 4,
    wallHeight: 3.2,
  },

  /* ---- FLASHLIGHT --------------------------------------- */
  flashlight: {
    batteryMax: 100,
    drainPerSec: 3.0,        // % battery used per second while on
    lowThreshold: 15,        // below this %, the light starts to flicker
    color: 0xfff2d8,
    intensity: 1.7,          // tuned so it lights the way without blowing out
    distance: 24,
    angle: 0.5,              // cone half-angle (radians)
    penumbra: 0.7,           // very soft edge
    batteryRestore: 40,      // % restored per battery pickup (batteries are rarer now)
    coneOpacity: 0.06,       // faint visible volumetric beam
  },

  /* ---- INVENTORY ---------------------------------------- */
  inventory: {
    slots: 12,               // backpack size
    maxWeight: 30,           // weight placeholder (for a future encumbrance system)
  },

  /* ---- SANITY / HALLUCINATIONS -------------------------- */
  sanity: {
    max: 100,
    darkDrain: 4,            // sanity/sec lost in darkness with no flashlight
    monsterDrain: 9,         // extra sanity/sec lost when a monster is near
    regen: 6,               // sanity/sec recovered while safe + lit
    hallucinationThreshold: 60,  // below this %, hallucinations begin
  },

  /* ---- MAP --------------------------------------------- */
  map: {
    revealRadius: 3,         // cells around you revealed as you explore
    readSpeedMultiplier: 0.5,// you move slower while reading the map
  },

  /* ---- AI (shared defaults; entities override per-type) -- */
  ai: {
    repathInterval: 0.35,    // seconds between path recomputes while chasing
    updateFar: 0.2,          // far-away enemies think less often (perf)
    stuckTime: 0.6,          // seconds of no progress before "unstick" kicks in
    burstMultiplier: 1.5,    // sudden sprint burst speed multiplier
    burstDuration: 1.1,      // how long a burst lasts
    freezeChance: 0.18,      // chance to stand dead still after reaching a patrol point
    monsterStepInterval: 0.5,// how often the monster's footstep sound plays while moving
  },

  /* ---- LIGHTING PERFORMANCE + HORROR -------------------- */
  lights: {
    activeRadius: 30,        // only lights within this distance of you stay lit (perf + darkness)
    dreadFlickerRange: 16,   // lights within this range of a monster flicker much faster
  },

  /* ---- FEAR DIRECTOR (random psychological events) ------ */
  director: {
    minInterval: 14,         // shortest gap between events (seconds)
    maxInterval: 40,         // longest gap between events
    warmup: 12,              // grace period after (re)spawn before events start
  },

  /* ---- AUDIO -------------------------------------------- */
  audio: {
    masterVolume: 0.6,
    footstepWalkInterval: 0.52,
    footstepSprintInterval: 0.34,
  },

  /* ---- PLAYER NOISE (for monster hearing) --------------- */
  noise: {
    idle: 1.5,
    walk: 7,
    sprint: 17,
  },
};
