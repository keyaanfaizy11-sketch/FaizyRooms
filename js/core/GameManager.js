/* ============================================================
   GameManager.js
   ------------------------------------------------------------
   The conductor. It owns the renderer, scene, camera, and the
   game loop, and it coordinates every other system:

       Player  ·  Levels  ·  Enemies  ·  Audio  ·  UI

   It also runs the top-level GAME STATE machine:

       MENU → PLAYING ⇄ PAUSED
                 │
                 ├─► GAMEOVER   (caught)
                 └─► WIN        (finished the last level)

   The render loop always runs, but gameplay only advances while
   the state is PLAYING, so pausing simply freezes the simulation.
   ============================================================ */

BR.GameManager = class {
  constructor() {
    this.canvas = document.getElementById("game-canvas");

    // --- Three.js core objects ---
    // Anti-aliasing is a construction-time flag, so we read it from the quality
    // preset up front (it's off on mobile/low for performance).
    const aa = BR.settings ? BR.settings.preset().antialias : true;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: aa, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);

    // --- Realism settings ---
    // sRGB output + filmic tone mapping make lighting and colors read the way
    // your eye expects (instead of the flat, washed-out default). Textures are
    // tagged sRGB in Textures.js so their colors stay accurate through this.
    this.renderer.outputEncoding = THREE.sRGBEncoding;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    // Sharpest possible textures at grazing angles (floors/ceilings especially).
    BR.maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();

    // Real dynamic shadows (the flashlight casts them). Soft PCF = less jagged.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // Click-to-look safety net: if the mouse ever isn't captured while playing,
    // clicking the game re-grabs it so mouse-look always works.
    this.canvas.addEventListener("click", () => {
      if (this.state === "playing" && !BR.Input.pointerLocked) BR.Input.lock();
    });

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x000000);

    // A procedurally generated environment map gives PBR surfaces (wet tiles,
    // metal pipes) believable reflections without shipping an HDRI file.
    this._buildEnv();

    this.camera = new THREE.PerspectiveCamera(
      75, window.innerWidth / window.innerHeight, 0.1, 200
    );
    // The camera must be in the scene graph so the flashlight (which is
    // parented to the camera) actually contributes light to the render.
    this.scene.add(this.camera);

    // Edge-detection for single-press actions (F flashlight, E interact).
    this._keyDown = {};

    this.clock = new THREE.Clock();

    // --- Game objects ---
    this.player = null;
    this.level = null;
    this.currentLevelIndex = 0;

    // The ordered list of levels the player progresses through.
    this.levelClasses = [BR.Level0, BR.Level1, BR.Poolrooms];

    this.state = "menu"; // menu | playing | paused | transition | gameover | win

    // The Fear Director orchestrates random psychological horror events.
    this.director = new BR.Director(this);

    // --- V4.5 multiplayer state ---
    this.isMultiplayer = false;
    this.remotePlayers = new Map();   // peerId -> BR.RemotePlayer
    this._netAccum = 0;               // throttles outgoing state to ~15Hz
    this._netWired = false;

    // Keep the view correct when the window resizes.
    window.addEventListener("resize", () => this._onResize());
  }

  /** Called once at startup. Begins the endless render loop. */
  init() {
    BR.Input.init(this.canvas);

    // BATTERY/IDLE: when the tab is hidden or backgrounded, auto-pause so the
    // phone isn't simulating + rendering a game nobody is looking at.
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && this.state === "playing") this.pause();
    });

    this._loop();
  }

  /**
   * Build a soft equirectangular gradient (ceiling-light → wall → floor) and
   * convert it to a prefiltered environment map with PMREMGenerator.
   */
  _buildEnv() {
    const c = document.createElement("canvas");
    c.width = 128; c.height = 64;
    const ctx = c.getContext("2d");
    const g = ctx.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0, "#5a5344");     // "sky" = bright ceiling
    g.addColorStop(0.5, "#2a2820");   // walls
    g.addColorStop(1, "#0c0b08");     // dark floor
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromEquirectangular(tex).texture;
      pmrem.dispose();
    } catch (e) {
      console.warn("Environment map unavailable; continuing without reflections.", e);
    }
    tex.dispose();
  }

  /** True on the frame a key goes up→down, OR a touch button queued a tap. */
  _edge(code) {
    const down = BR.Input.isDown(code);
    const was = this._keyDown[code];
    this._keyDown[code] = down;
    const tapped = BR.Input.consumeTap(code);
    return (down && !was) || tapped;
  }

  /* ==========================================================
     STATE TRANSITIONS
     ========================================================== */

  /** Start a brand-new game from Level 0. Triggered by PLAY. */
  startGame() {
    BR.audio.resume();          // create audio on this real user gesture
    BR.Input.lock();            // MUST run inside the click gesture (no-op on mobile)
    BR.ui.showLoading("Descending into the Backrooms…");

    // Defer the heavy work (level build + shader compile) by two frames so the
    // loading screen actually paints first — this is the "loading system".
    requestAnimationFrame(() => requestAnimationFrame(() => {
      this.currentLevelIndex = 0;
      this._loadLevel(0);
      if (BR.settings) BR.settings.apply(this);   // player/flashlight now exist
      this.renderer.render(this.scene, this.camera); // warm shaders behind the loader
      BR.ui.hideLoading();
      this.state = "playing";
      BR.ui.hideMenus();
      BR.ui.showHUD(true);
      BR.ui.clearFade();
      BR.audio.startAmbient();
      this.clock.getDelta();    // discard the big first delta
    }));
  }

  /**
   * Tear down the current level and build the level at `index`.
   * The player is created once and simply re-homed into each level.
   */
  _loadLevel(index) {
    if (this.level) this.level.dispose();

    const LevelClass = this.levelClasses[index];
    this.level = new LevelClass(this.scene);

    if (!this.player) {
      this.player = new BR.Player(this.camera, this.level);
    } else {
      this.player.setLevel(this.level);
    }
    this.player.spawnAt(this.level.playerSpawn);
    this.director.reset();

    // Fresh fog-of-war map + cleared horror overlays for the new level.
    this.map = new BR.MapSystem(this.level);
    BR.ui.showMapOverlay(false);
    BR.ui.setSanityVignette(0);
    BR.ui.closeInventory();

    BR.ui.setLevelName(this.level.name);
    BR.ui.setObjective(this.level.objectiveText);
  }

  /* ==========================================================
     MULTIPLAYER
     ==========================================================
     Design: HOST-AUTHORITATIVE. The host runs the monster AI and owns
     item/objective state; clients send their own transform and render
     what the host tells them. Gameplay code is shared with single-player —
     the only difference is which parts of _updatePlaying() we skip.
     ========================================================== */

  /** Everyone enters here after the host presses Start (seed already applied). */
  startMultiplayerMatch(levelIndex, players) {
    BR.audio.resume();
    BR.Input.lock();
    this.isMultiplayer = true;
    this._wireNet();
    BR.ui.showLoading("Connecting to the Backrooms…");

    requestAnimationFrame(() => requestAnimationFrame(() => {
      this.currentLevelIndex = levelIndex || 0;
      this._loadLevel(this.currentLevelIndex);
      if (BR.settings) BR.settings.apply(this);

      // Spawn an avatar for every other player. Everyone starts together.
      this._clearRemotePlayers();
      let ci = 1;
      for (const p of (players || [])) {
        if (p.id === BR.net.myId) continue;
        const rp = new BR.RemotePlayer(this.scene, p.id, p.name, ci++);
        rp.snapTo(this.level.playerSpawn.x, this.level.playerSpawn.z, 0);
        this.remotePlayers.set(p.id, rp);
      }
      BR.ui.setPlayers(this._playerListForHud());

      this.renderer.render(this.scene, this.camera);
      BR.ui.hideLoading();
      this.state = "playing";
      BR.ui.hideMenus();
      BR.ui.showHUD(true);
      BR.ui.clearFade();
      BR.audio.startAmbient();
      this.clock.getDelta();
    }));
  }

  _clearRemotePlayers() {
    for (const rp of this.remotePlayers.values()) rp.dispose();
    this.remotePlayers.clear();
  }

  _playerListForHud() {
    const list = [{ name: BR.net.myName + " (you)", you: true }];
    for (const rp of this.remotePlayers.values()) list.push({ name: rp.name, down: rp.down });
    return list;
  }

  /** Subscribe to gameplay messages exactly once. */
  _wireNet() {
    if (this._netWired) return;
    this._netWired = true;
    const net = BR.net;

    // HOST: a client told us where they are.
    net.on("st", (d, from) => {
      const rp = this.remotePlayers.get(from);
      if (rp) rp.setState(d);
    });

    // CLIENT: the host's authoritative world snapshot.
    net.on("snap", (d) => {
      if (net.isHost) return;
      for (const p of d.p || []) {
        if (p.id === net.myId) continue;
        const rp = this.remotePlayers.get(p.id);
        if (rp) rp.setState(p);
      }
      // Monster transforms come from the host — clients never run the AI,
      // so the creature can't disagree between screens.
      if (this.level && d.m) {
        for (let i = 0; i < d.m.length && i < this.level.enemies.length; i++) {
          const e = this.level.enemies[i], s = d.m[i];
          e.pos.x = s.x; e.pos.z = s.z;
          e.mesh.position.set(s.x, 0, s.z);
          e.mesh.rotation.y = s.yaw;
          e.state = s.s;
        }
      }
    });

    // An item was taken (host-confirmed). Everyone removes it from the world;
    // only the player who took it receives the effect.
    net.on("used", (d) => {
      if (!this.level) return;
      const it = this.level.interactables.find((x) => x.nid === d.nid);
      if (!it) return;
      if (d.by === net.myId) {
        const res = it.use(this.player);
        if (res && res.message) BR.ui.showToast(res.message);
      } else if (it.object3D) {
        it.object3D.visible = false;
        this.level.removeInteractable(it);
      }
    });

    // CLIENT asked to use something — host validates and confirms to all.
    net.on("use-req", (d, from) => {
      if (!net.isHost || !this.level) return;
      const it = this.level.interactables.find((x) => x.nid === d.nid);
      if (!it) return;
      net.send("used", { nid: d.nid, by: from });
      if (it.object3D) it.object3D.visible = false;
      this.level.removeInteractable(it);
    });

    // Objective text/completion is host-owned so everyone progresses together.
    net.on("obj", (d) => {
      if (net.isHost || !this.level) return;
      this.level.objectiveText = d.text;
      BR.ui.setObjective(d.text);
      if (d.complete) this.onObjectiveComplete();
    });

    net.on("peer-leave", (d) => {
      const rp = this.remotePlayers.get(d.id);
      if (rp) { rp.dispose(); this.remotePlayers.delete(d.id); }
      BR.ui.setPlayers(this._playerListForHud());
    });
  }

  /** Per-frame networking: interpolate everyone, and emit state at ~15Hz. */
  _netUpdate(dt) {
    for (const rp of this.remotePlayers.values()) rp.update(dt);

    this._netAccum += dt;
    if (this._netAccum < 1 / 15) return;
    this._netAccum = 0;
    const net = BR.net;
    const p = this.player;

    if (net.isHost) {
      // Broadcast the world: all players (incl. host) + monsters.
      const list = [{ id: net.myId, x: p.position.x, z: p.position.z, yaw: p.yaw, f: p.flashlight.on }];
      for (const [id, rp] of this.remotePlayers)
        list.push({ id, x: rp.target.x, z: rp.target.z, yaw: rp.target.yaw, f: rp.flashOn, d: rp.down });
      const mobs = this.level.enemies.map((e) => ({ x: e.pos.x, z: e.pos.z, yaw: e._yaw, s: e.state }));
      net.send("snap", { p: list, m: mobs });

      // Keep clients' objective text in step.
      net.send("obj", { text: this.level.objectiveText, complete: this.level.objectiveComplete });
    } else {
      net.send("st", { x: p.position.x, z: p.position.z, yaw: p.yaw, f: p.flashlight.on, sp: p.isSprinting });
    }
  }

  /** TAB: open/close the backpack. Freezes the sim like a pause. */
  toggleInventory() {
    if (this.state === "playing") {
      this.state = "inventory";
      BR.Input.clear();
      BR.Input.unlock();
      BR.ui.showHUD(false);
      BR.ui.openInventory(this.player.inventory, this.player);
    } else if (this.state === "inventory") {
      this.state = "playing";
      BR.ui.closeInventory();
      BR.ui.showHUD(true);
      this.clock.getDelta();
      BR.Input.lock();
    }
  }

  /** Objective met → advance to the next level, or win if this was the last. */
  onObjectiveComplete() {
    if (this.state !== "playing") return;
    this.state = "transition";              // freeze gameplay during the fade

    BR.ui.fadeToBlack(() => {
      const next = this.currentLevelIndex + 1;
      if (next >= this.levelClasses.length) {
        this._win();
      } else {
        this.currentLevelIndex = next;
        this._loadLevel(next);
        BR.ui.clearFade();
        BR.audio.startAmbient();
        this.clock.getDelta();
        this.state = "playing";
      }
    });
  }

  /** Pause the game (also triggered automatically if pointer lock is lost). */
  pause() {
    if (this.state !== "playing") return;
    this.state = "paused";
    BR.Input.clear();
    BR.Input.unlock();
    if (BR.audio.ctx) BR.audio.ctx.suspend();
    BR.ui.showPause();
  }

  /** Resume from pause. */
  resume() {
    if (this.state !== "paused") return;
    this.state = "playing";
    BR.ui.hideMenus();
    BR.ui.showHUD(true);
    if (BR.audio.ctx) BR.audio.ctx.resume();
    this.clock.getDelta();      // avoid a huge dt jump after being paused
    BR.Input.lock();
  }

  /** Rebuild the current level from scratch. */
  restartLevel() {
    this._loadLevel(this.currentLevelIndex);
    this.state = "playing";
    BR.ui.hideMenus();
    BR.ui.showHUD(true);
    BR.ui.clearFade();
    if (BR.audio.ctx) BR.audio.ctx.resume();
    BR.audio.startAmbient();
    this.clock.getDelta();
    BR.Input.lock();
  }

  /** Give up / lose → back to the main menu. */
  returnToMenu() {
    if (this.level) { this.level.dispose(); this.level = null; }
    this.state = "menu";
    BR.audio.stopAmbient();
    if (BR.audio.ctx) BR.audio.ctx.resume(); // keep menu click sounds working
    BR.Input.unlock();
    BR.ui.showMenu();
    BR.ui.clearFade();
    BR.ui.closeInventory();
    BR.ui.showMapOverlay(false);
    BR.ui.setSanityVignette(0);
    this.scene.background = new THREE.Color(0x000000);
  }

  /** The monster reached the player. */
  onPlayerCaught() {
    if (this.state !== "playing") return;
    this.state = "gameover";
    BR.Input.unlock();
    BR.audio.gameOver();
    BR.audio.stopAmbient();
    // Fade to black, THEN reveal the Game Over screen.
    BR.ui.fadeToBlack(() => BR.ui.showGameOver("It found you."));
  }

  /** Finished the final level. */
  _win() {
    this.state = "win";
    if (this.level) { this.level.dispose(); this.level = null; }
    BR.audio.stopAmbient();
    BR.Input.unlock();
    BR.ui.showWin();
    BR.ui.clearFade();
  }

  /** Quit button — fade out and thank the player (browsers can't force-close). */
  quit() {
    BR.audio.stopAmbient();
    BR.Input.unlock();
    BR.ui.hideMenus();
    BR.ui.fadeToBlack(() => {
      this.fade = document.getElementById("fade-overlay");
      this.fade.style.pointerEvents = "auto";
      this.fade.innerHTML =
        '<div style="display:flex;height:100%;align-items:center;' +
        'justify-content:center;color:#8a7f55;letter-spacing:3px;font-size:18px;">' +
        "THANKS FOR PLAYING — YOU MAY CLOSE THIS TAB.</div>";
    });
  }

  /** The browser tells us pointer lock changed (e.g. user pressed Esc). */
  onPointerLockChange(locked) {
    if (!locked && this.state === "playing") this.pause();
  }

  /* ==========================================================
     MAIN LOOP
     ========================================================== */
  _loop() {
    // Bind once so requestAnimationFrame keeps calling this method.
    requestAnimationFrame(() => this._loop());

    // Delta time, clamped so a lag spike or tab-switch can't teleport
    // the player through a wall.
    let dt = this.clock.getDelta();
    if (dt > 0.05) dt = 0.05;

    this._handleGlobalKeys();
    if (this.state === "playing") this._updatePlaying(dt);

    this.renderer.render(this.scene, this.camera);
  }

  /** Keys that work outside the normal play update (open/close inventory). */
  _handleGlobalKeys() {
    if ((this.state === "playing" || this.state === "inventory") && this._edge("Tab"))
      this.toggleInventory();
    if (this.state === "inventory" && this._edge("Escape"))
      this.toggleInventory();
  }

  /** Advance the whole simulation by one frame. */
  _updatePlaying(dt) {
    // Single-press actions (edge-detected so holding doesn't spam).
    if (this._edge("KeyF")) this.player.toggleFlashlight();
    if (this._edge("KeyM")) { this.player.toggleMap(); BR.ui.showMapOverlay(this.player.mapOpen); }

    // 1) Player (movement, look, stamina, flashlight, noise).
    this.player.update(dt);

    // 2) Level (light flicker, item bob, objective check).
    this.level.update(dt, this.player);

    // 3) Enemies (AI). In multiplayer ONLY the host simulates them — clients
    //    receive positions in the host's snapshot, so the monster can never
    //    disagree between screens. Each client still decides its OWN death,
    //    which keeps dying feel instant instead of waiting on a round-trip.
    const mp = this.isMultiplayer;
    const runAI = !mp || BR.net.isHost;
    for (const enemy of this.level.enemies) {
      if (runAI) {
        enemy.update(dt, mp ? this._nearestTargetFor(enemy) : this.player);
        if (mp) enemy.hasCaughtPlayer = false;   // catch is decided per-player below
      }
      if (mp) {
        // Keep distance fresh for audio/sanity even when we don't run the AI.
        enemy.distanceToPlayer = Math.hypot(
          this.player.position.x - enemy.pos.x, this.player.position.z - enemy.pos.z
        );
        if (enemy.distanceToPlayer < enemy.cfg.catchDist) { this.onPlayerCaught(); return; }
      } else if (enemy.hasCaughtPlayer) { this.onPlayerCaught(); return; }
    }
    if (mp) this._netUpdate(dt);

    // 4) HUD: stamina + flashlight battery.
    BR.ui.setStamina(this.player.stamina.fraction(), this.player.stamina.locked);
    const fl = this.player.flashlight;
    BR.ui.setBattery(fl.fraction(), fl.battery < BR.Config.flashlight.lowThreshold);

    // 5) Interaction prompt + [E] to use the nearest item/door.
    this._handleInteraction();

    // 6) Threat audio: directional drone + heartbeat / chase music.
    this._updateThreatAudio(dt);

    // 7) Fear Director (random events) + performance light budget.
    this.director.update(dt);
    this.level.updateActiveLights(this.player.position);

    // 8) Map exploration (fog of war) + live map render while reading it.
    this.map.explore(this.player.position);
    if (this.player.mapOpen) BR.ui.renderMap(this.map, this.player);

    // 9) Sanity: drains in the dark / near the monster, recovers when safe + lit.
    //    Low sanity → the Director shows you things that aren't there + a vignette.
    const lit = this.player.flashlight.on || this.level.isLitAt(this.player.position);
    let monsterNear = 0;
    for (const e of this.level.enemies)
      monsterNear = Math.max(monsterNear, 1 - e.distanceToPlayer / 12);
    monsterNear = Math.max(0, Math.min(1, monsterNear));
    this.player.sanity.update(dt, lit, monsterNear);
    const sev = this.player.sanity.severity();
    BR.ui.setSanityVignette(sev);
    this.director.updateHallucination(dt, sev);

    // 10) Objective complete?
    if (this.level.objectiveComplete) this.onObjectiveComplete();
  }

  /**
   * The monster should hunt whoever is closest — not just the host. We hand the
   * AI a lightweight "player-like" object for remote survivors so all the
   * existing vision/hearing code works unchanged.
   */
  _nearestTargetFor(enemy) {
    let best = this.player;
    let bd = Math.hypot(this.player.position.x - enemy.pos.x, this.player.position.z - enemy.pos.z);
    for (const rp of this.remotePlayers.values()) {
      if (rp.down) continue;
      const d = Math.hypot(rp.pos.x - enemy.pos.x, rp.pos.z - enemy.pos.z);
      if (d < bd) {
        bd = d;
        best = {
          position: { x: rp.pos.x, y: BR.Config.player.eyeHeight, z: rp.pos.z },
          yaw: rp.yaw,
          velocity: { x: 0, z: 0 },
          noiseRadius: BR.Config.noise.walk,
        };
      }
    }
    return best;
  }

  /** Show the nearest interactable's prompt; use it when E is pressed. */
  _handleInteraction() {
    const near = this.level.nearestInteractable(this.player);
    BR.ui.setInteractPrompt(near ? near.prompt() : null);
    if (!near || !this._edge("KeyE")) return;

    // Multiplayer: world PICKUPS must be host-confirmed so two players can't
    // both grab the same battery. The client asks; the host decides.
    if (this.isMultiplayer && !BR.net.isHost && near.kind === "item") {
      BR.net.send("use-req", { nid: near.nid });
      return;
    }

    const res = near.use(this.player);
    if (res && res.message) BR.ui.showToast(res.message);
    // Host: tell everyone this pickup is gone.
    if (this.isMultiplayer && BR.net.isHost && near.kind === "item" && res && !res.keep)
      BR.net.send("used", { nid: near.nid, by: BR.net.myId });
  }

  /**
   * Drive all threat audio from the NEAREST enemy:
   *   • a stereo-panned drone that rises as it nears, and
   *   • a heartbeat + dissonant chase drone while it's actually hunting you.
   */
  _updateThreatAudio(dt) {
    let nearest = null;
    for (const e of this.level.enemies)
      if (!nearest || e.distanceToPlayer < nearest.distanceToPlayer) nearest = e;
    if (!nearest) { BR.audio.updateMonster(0, 0); BR.audio.updateChase(0, dt); this.level.setDread(0); return; }

    const dist = nearest.distanceToPlayer;
    const chasing = nearest.state === "chasing";

    // Dread: lights near the monster flicker faster the closer it is.
    this.level.setDread(Math.max(0, 1 - dist / BR.Config.lights.dreadFlickerRange));
    const proximity = Math.max(0, 1 - dist / 20);
    const droneIntensity = chasing ? Math.max(proximity, 0.55) : proximity;

    // Stereo pan: project the direction-to-monster onto the camera's right axis.
    const dx = nearest.pos.x - this.player.position.x;
    const dz = nearest.pos.z - this.player.position.z;
    const len = Math.hypot(dx, dz) || 1;
    const yaw = this.player.yaw;
    const pan = (dx / len) * Math.cos(yaw) + (dz / len) * (-Math.sin(yaw));
    BR.audio.updateMonster(droneIntensity, pan);

    let chaseIntensity = 0;
    if (chasing) chaseIntensity = Math.max(0.5, 1 - dist / 16);
    else if (proximity > 0.7) chaseIntensity = 0.35;
    BR.audio.updateChase(chaseIntensity, dt);
  }

  _onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }
};
