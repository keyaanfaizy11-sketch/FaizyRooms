/* ============================================================
   Items.js  (Version 2)
   ------------------------------------------------------------
   Definitions for every pickable item + the code that spawns a
   glowing pickup in the world and applies its effect when taken.

   Adding a new item later = add one entry to DEFS (and, if it
   does something special, one line in applyEffect). Everything
   else — the floating pickup, the [E] prompt, the inventory slot —
   works automatically.
   ============================================================ */

BR.Items = {

  // type -> definition (V4: category, description, weight for the backpack UI)
  DEFS: {
    battery:   { name: "Battery",    icon: "🔋", color: 0x66ff88, verb: "Take", store: false,
                 cat: "Flashlight", weight: 0.5, desc: "A 9V cell. Recharges your flashlight when taken." },
    key:       { name: "Office Key", icon: "🔑", color: 0xffcc33, verb: "Take", store: true,
                 cat: "Quest", weight: 0.1, desc: "A worn brass key. Opens a locked office door." },
    keycard:   { name: "Keycard",    icon: "💳", color: 0x33ccff, verb: "Take", store: true,
                 cat: "Quest", weight: 0.1, desc: "A staff access card. Opens secure doors." },
    fuse:      { name: "Fuse",       icon: "🧯", color: 0xff8844, verb: "Take", store: true,
                 cat: "Quest", weight: 0.6, desc: "A ceramic fuse. The breaker needs three." },
    medkit:    { name: "Medkit",     icon: "➕", color: 0xff5555, verb: "Take", store: true,
                 cat: "Healing", weight: 1.5, desc: "First-aid kit. Revives a downed survivor." },
    note:      { name: "Note",       icon: "📄", color: 0xf0e6c0, verb: "Read", store: true,
                 cat: "Documents", weight: 0.05, desc: "A scrap of paper. Filed in your journal.",
                 lore: "\"They only move when the lights die. Keep one lit. Keep moving.\"" },
    vhs:       { name: "VHS Tape",   icon: "📼", color: 0x8899ff, verb: "Take", store: true,
                 cat: "Documents", weight: 0.3, desc: "An unlabeled tape. No way to play it here." },
    recording: { name: "Audio Tape", icon: "🎙️", color: 0xcc99ff, verb: "Take", store: true,
                 cat: "Documents", weight: 0.2, desc: "A dictaphone tape, half-melted." },
    map:       { name: "Facility Map", icon: "🗺️", color: 0x88ff88, verb: "Take", store: true,
                 cat: "Tools", weight: 0.4, desc: "A floor plan. Press M to read it. Reveals only where you've been." },
  },

  /**
   * Apply an item's effect to the player and return a HUD message.
   * Batteries recharge the flashlight; everything else goes to inventory.
   */
  applyEffect(player, type) {
    const def = this.DEFS[type];
    if (!def) return "";
    if (type === "battery") {
      player.flashlight.addBattery(BR.Config.flashlight.batteryRestore);
      return "Battery +" + BR.Config.flashlight.batteryRestore + "%";
    }
    player.inventory.add(type);
    if (type === "map") { player.hasMap = true; return "Facility map acquired. Press M to read it."; }
    if (type === "note" && def.lore) { player.inventory.addNote(def.lore); return "Note: " + def.lore; }
    return "Picked up " + def.name + ".";
  },

  /**
   * Spawn a floating pickup at a grid cell. Adds a glowing mesh + an
   * interactable so pressing [E] nearby takes it.
   */
  spawn(level, type, cx, cz) {
    const def = this.DEFS[type];
    if (!def) return;
    const w = level.cellToWorld(cx, cz);
    const baseY = 1.0;

    // A small glowing octahedron reads as a "collectible" in any lighting.
    const geo = new THREE.OctahedronGeometry(0.22);
    const mat = new THREE.MeshStandardMaterial({
      color: def.color, emissive: def.color, emissiveIntensity: 0.8, roughness: 0.4,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(w.x, baseY, w.z);
    level._add(mesh);
    level.registerItemMesh(mesh, baseY);

    // A little glow so you can spot it in the dark.
    const light = new THREE.PointLight(def.color, 0.7, 5, 2);
    light.position.set(w.x, baseY, w.z);
    level._add(light);

    level.addInteractable({
      cx, cz, x: w.x, z: w.z, radius: 1.7, object3D: mesh, kind: "item",
      prompt() { return "[E] " + def.verb + " " + def.name; },
      use(player) {
        const msg = BR.Items.applyEffect(player, type);
        level.scene.remove(mesh);
        level.scene.remove(light);
        level.unregisterItemMesh(mesh);
        level.removeInteractable(this);
        if (BR.audio) BR.audio.pickup();
        return { message: msg };
      },
    });
  },

  /**
   * Spawn a readable NOTE with custom lore (security logs, missing-person
   * reports, whiteboard scrawls...). Reading it shows the text as a toast.
   */
  spawnNote(level, cx, cz, text) {
    const w = level.cellToWorld(cx, cz);
    const baseY = 1.1;
    const geo = new THREE.OctahedronGeometry(0.2);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xf0e6c0, emissive: 0xf0e6c0, emissiveIntensity: 0.7, roughness: 0.5,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(w.x, baseY, w.z);
    level._add(mesh);
    level.registerItemMesh(mesh, baseY);
    const light = new THREE.PointLight(0xf0e6c0, 0.5, 4, 2);
    light.position.set(w.x, baseY, w.z);
    level._add(light);

    level.addInteractable({
      cx, cz, x: w.x, z: w.z, radius: 1.7, object3D: mesh, kind: "item",
      prompt() { return "[E] Read note"; },
      use(player) {
        level.scene.remove(mesh); level.scene.remove(light);
        level.unregisterItemMesh(mesh); level.removeInteractable(this);
        if (BR.audio) BR.audio.pickup();
        player.inventory.addNote(text);          // saved to the journal forever
        return { message: text };
      },
    });
  },

  /** Convenience: scatter `count` items of a type on random floor cells. */
  scatter(level, type, count) {
    for (let i = 0; i < count; i++) {
      const c = level.randomFloorCell();
      this.spawn(level, type, c.cx, c.cz);
    }
  },
};
