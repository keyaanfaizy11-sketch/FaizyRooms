/* ============================================================
   Rng.js  (Version 4.5)
   ------------------------------------------------------------
   A SEEDED random number generator.

   Why this exists: in multiplayer every player must walk around the
   EXACT same building. Our levels are generated procedurally with
   random numbers, so if each client used Math.random() they'd each
   build a different maze and nothing would line up.

   The host picks a seed, sends it to everyone, and all clients feed
   it into this generator — so identical calls produce identical
   worlds. Single-player just uses a random seed.

   Algorithm: mulberry32 — tiny, fast, and good enough for level
   layout (it is NOT cryptographically secure, and doesn't need to be).

   USAGE: level generation calls BR.rand() instead of Math.random().
   ============================================================ */

BR.Rng = class {
  constructor(seed) {
    this.seed(seed);
  }

  seed(s) {
    // Accept a number or a string (lobby codes are strings).
    if (typeof s === "string") {
      let h = 2166136261 >>> 0;                 // FNV-1a hash
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      s = h;
    }
    this._s = (s >>> 0) || 1;
  }

  /** Next float in [0, 1). Same contract as Math.random(). */
  next() {
    let t = (this._s += 0x6D2B79F5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
};

// The global generator used by all level generation.
BR.rng = new BR.Rng(Date.now());

/** Drop-in replacement for Math.random() in world generation. */
BR.rand = function () { return BR.rng.next(); };

/** Re-seed the world generator (host broadcasts the seed in multiplayer). */
BR.setSeed = function (s) { BR.rng.seed(s); };
