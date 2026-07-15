/* ============================================================
   MapSystem.js  (Version 4)
   ------------------------------------------------------------
   A physical, fog-of-war map. There is ONE map item per level; you
   must FIND it (see Items 'map'). Exploration is tracked the whole
   time you play, but you can only SEE the map once you're holding it
   (press M). It reveals ONLY the cells you have walked near — the
   rest stays black — so it never hands you the whole level.

   It renders a top-down minimap onto any <canvas> you pass in.
   ============================================================ */

BR.MapSystem = class {
  constructor(level) {
    this.level = level;
    this.cfg = BR.Config.map;
    this.explored = new Set();     // cell keys the player has discovered
  }

  _key(cx, cz) { return cz * this.level.cols + cx; }

  /** Reveal a disc of cells around the player. Called every frame. */
  explore(pos) {
    const c = this.level.worldToCell(pos.x, pos.z);
    const r = this.cfg.revealRadius;
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.hypot(dx, dz) > r + 0.3) continue;
        const cx = c.cx + dx, cz = c.cz + dz;
        if (cx < 0 || cz < 0 || cx >= this.level.cols || cz >= this.level.rows) continue;
        this.explored.add(this._key(cx, cz));
      }
    }
  }

  /** Draw the fog-of-war map onto a canvas. */
  render(canvas, player) {
    const ctx = canvas.getContext("2d");
    const W = canvas.width, H = canvas.height;
    const lvl = this.level;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#0a0a07";                 // unexplored = black
    ctx.fillRect(0, 0, W, H);

    const s = Math.min(W / lvl.cols, H / lvl.rows);
    const ox = (W - lvl.cols * s) / 2, oy = (H - lvl.rows * s) / 2;

    for (const k of this.explored) {
      const cx = k % lvl.cols, cz = (k / lvl.cols) | 0;
      ctx.fillStyle = lvl.isWall(cx, cz) ? "#4a4020" : "#cbb24a";
      ctx.fillRect(ox + cx * s, oy + cz * s, s + 0.6, s + 0.6);
    }

    // Player marker + facing.
    const pc = lvl.worldToCell(player.position.x, player.position.z);
    const px = ox + (pc.cx + 0.5) * s, py = oy + (pc.cz + 0.5) * s;
    const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    ctx.strokeStyle = "#ff9090"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + fx * s * 2.5, py + fz * s * 2.5); ctx.stroke();
    ctx.fillStyle = "#ff4444";
    ctx.beginPath(); ctx.arc(px, py, Math.max(2.5, s * 0.55), 0, Math.PI * 2); ctx.fill();
  }
};
