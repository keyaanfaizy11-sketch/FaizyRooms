/* ============================================================
   Inventory.js  (Version 4)
   ------------------------------------------------------------
   The player's BACKPACK. Still pure data (no 3D / no DOM) so it
   stays testable and networkable later, but V4 adds:
     • a NOTES journal that never loses entries (re-readable),
     • a WEIGHT total (placeholder for a future encumbrance system),
     • an EQUIPPED item slot (flashlight / map / ...),
     • category lookups for the tabbed inventory UI.

   The UI (UIManager) reads this to draw the TAB screen; doors and
   the objective read it to check for keys/fuses.
   ============================================================ */

BR.Inventory = class {
  constructor(slots) {
    this.slots = slots || BR.Config.inventory.slots;
    this.items = [];              // [{ type, count }]
    this.notes = [];              // collected note texts — NEVER removed
    this.equipped = "flashlight"; // what's in-hand (flashlight by default)
    this.maxWeight = BR.Config.inventory.maxWeight;
  }

  /* ---- items ---- */
  add(type) {
    const existing = this.items.find((i) => i.type === type);
    if (existing) existing.count++;
    else {
      if (this.items.length >= this.slots) return false;   // backpack full
      this.items.push({ type, count: 1 });
    }
    if (BR.ui) BR.ui.refreshInventory(this);
    return true;
  }

  has(type) { return this.items.some((i) => i.type === type && i.count > 0); }
  count(type) { const it = this.items.find((i) => i.type === type); return it ? it.count : 0; }

  consume(type) {
    const it = this.items.find((i) => i.type === type);
    if (!it) return false;
    it.count--;
    if (it.count <= 0) this.items = this.items.filter((i) => i !== it);
    if (BR.ui) BR.ui.refreshInventory(this);
    return true;
  }

  /** Total carried weight (placeholder for future encumbrance). */
  weight() {
    let w = 0;
    for (const it of this.items) {
      const def = BR.Items.DEFS[it.type];
      if (def) w += (def.weight || 0) * it.count;
    }
    return Math.round(w * 10) / 10;
  }

  /* ---- notes journal ---- */
  addNote(text) {
    if (!text || this.notes.includes(text)) return;
    this.notes.push(text);
    if (BR.ui) BR.ui.refreshInventory(this);
  }

  /* ---- equip ---- */
  equip(type) {
    this.equipped = type;
    if (BR.ui) BR.ui.refreshInventory(this);
  }

  clear() {
    this.items = [];
    this.notes = [];
    this.equipped = "flashlight";
    if (BR.ui) BR.ui.refreshInventory(this);
  }
};
