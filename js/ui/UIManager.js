/* ============================================================
   UIManager.js  (Version 2)
   ------------------------------------------------------------
   Owns every HTML overlay: menus, the HUD, and the fade layer.
   It forwards button clicks to the GameManager (BR.game) and
   exposes simple setters the game calls to update the HUD:
     setStamina, setBattery, setInventory, setObjective,
     setInteractPrompt, showToast, setPlayers.
   It contains no game logic — purely presentation.
   ============================================================ */

BR.UIManager = class {
  constructor() {
    const $ = (id) => document.getElementById(id);

    this.screens = {
      menu: $("main-menu"), pause: $("pause-menu"), settings: $("settings-menu"),
      gameOver: $("game-over"), win: $("win-screen"),
      mp: $("mp-menu"), lobby: $("lobby-screen"),
    };
    this.hud = $("hud");
    this.fade = $("fade-overlay");

    this.levelName = $("level-name");
    this.objectiveText = $("objective-text");
    this.staminaFill = $("stamina-bar-fill");
    this.batteryFill = $("battery-bar-fill");
    this.batteryPct = $("battery-pct");
    this.inventoryBar = $("inventory-bar");
    this.interactPrompt = $("interact-prompt");
    this.toast = $("toast");
    this.playerList = $("player-list");
    this.gameOverReason = $("game-over-reason");

    this._settingsReturn = "menu";
    this._toastTimer = null;

    this.setInventory([]);          // draw empty slots initially
  }

  init() {
    const click = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("click", () => { if (BR.audio) BR.audio.uiClick(); fn(); });
    };
    click("btn-play", () => BR.game.startGame());
    click("btn-settings", () => this.showSettings("menu"));
    click("btn-quit", () => BR.game.quit());
    click("btn-resume", () => BR.game.resume());
    click("btn-restart", () => BR.game.restartLevel());
    click("btn-pause-settings", () => this.showSettings("pause"));
    click("btn-menu", () => BR.game.returnToMenu());
    click("btn-settings-back", () => (this._settingsReturn === "pause" ? this.showPause() : this.showMenu()));
    click("btn-retry", () => BR.game.restartLevel());
    click("btn-gameover-menu", () => BR.game.returnToMenu());
    click("btn-win-menu", () => BR.game.returnToMenu());

    // Inventory tabs.
    this._invTab = "items";
    this._selectedItem = -1;
    document.querySelectorAll(".inv-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (BR.audio) BR.audio.uiClick();
        this.setInventoryTab(btn.dataset.tab);
      });
    });

    /* ---------------- multiplayer flow ---------------- */
    click("btn-multiplayer", () => { this.setMpError(""); this.showMpMenu(); });
    click("btn-mp-back", () => this.showMenu());

    click("btn-create-lobby", async () => {
      const name = this._playerName();
      this.setMpError("");
      this.showLobby();
      this.setLobbyStatus("Creating lobby…");
      this.setLobbyCode("······");
      try {
        const code = await BR.lobby.createLobby(name);
        this.setLobbyCode(code);
        this.setLobbyStatus("Waiting for players — share this code");
      } catch (e) {
        this.showMpMenu();
        this.setMpError(e.message);
      }
    });

    click("btn-join-lobby", async () => {
      const input = document.getElementById("join-code");
      const code = (input.value || "").trim().toUpperCase();
      if (code.length < 4) { this.setMpError("Enter the 6-character lobby code."); return; }
      const name = this._playerName();
      this.setMpError("");
      this.showLobby();
      this.setLobbyCode(code);
      this.setLobbyStatus("Connecting…");
      try {
        await BR.lobby.joinLobby(code, name);
        this.setLobbyStatus("Connected — waiting for the host to start");
      } catch (e) {
        this.showMpMenu();
        this.setMpError(e.message);
      }
    });

    click("btn-copy-code", () => {
      const code = document.getElementById("lobby-code").textContent;
      const done = () => this.setLobbyStatus("Code copied — send it to your friends");
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(done, () => this.setLobbyStatus("Copy failed — type it manually: " + code));
      } else { done(); }
    });

    click("btn-ready", () => BR.lobby.toggleReady());
    click("btn-start", () => BR.lobby.start(0));
    click("btn-leave-lobby", () => { BR.lobby.leave(); this.showMenu(); });

    // Close button on the inventory (needed on touch, where there's no TAB/Esc).
    const invClose = document.getElementById("inv-close");
    if (invClose) invClose.addEventListener("click", () => {
      if (BR.audio) BR.audio.uiClick();
      BR.game.toggleInventory();
    });

    this.buildSettingsMenu();
  }

  /* ---------------- screens ---------------- */
  hideAllScreens() { for (const k in this.screens) this.screens[k].classList.add("hidden"); }
  showMenu() { this.hideAllScreens(); this.showHUD(false); this.screens.menu.classList.remove("hidden"); }
  showPause() { this.hideAllScreens(); this.screens.pause.classList.remove("hidden"); }
  showGameOver(reason) { this.hideAllScreens(); if (reason) this.gameOverReason.textContent = reason; this.screens.gameOver.classList.remove("hidden"); }
  showWin() { this.hideAllScreens(); this.screens.win.classList.remove("hidden"); }
  showSettings(returnTo) { this._settingsReturn = returnTo || "menu"; this.hideAllScreens(); this.screens.settings.classList.remove("hidden"); }
  hideMenus() { this.hideAllScreens(); }

  /* ---------------- HUD ---------------- */
  showHUD(show) { this.hud.classList.toggle("hidden", !show); if (!show) this.setInteractPrompt(null); }

  setLevelName(name) { this.levelName.textContent = name; }
  setObjective(text) { this.objectiveText.textContent = text; }

  setStamina(fraction, locked) {
    this.staminaFill.style.width = (fraction * 100).toFixed(1) + "%";
    this.staminaFill.classList.toggle("depleted", locked);
  }

  setBattery(fraction, low) {
    this.batteryFill.style.width = (fraction * 100).toFixed(1) + "%";
    this.batteryFill.classList.toggle("low", low);
    this.batteryPct.textContent = Math.round(fraction * 100) + "%";
  }

  /** Redraw inventory slots from an array of { type, count }. */
  setInventory(items) {
    const slots = BR.Config.inventory.slots;
    let html = "";
    for (let i = 0; i < slots; i++) {
      const it = items[i];
      if (it) {
        const def = BR.Items.DEFS[it.type] || { icon: "?", name: it.type };
        const count = it.count > 1 ? '<span class="inv-count">' + it.count + "</span>" : "";
        html += '<div class="inv-slot" title="' + def.name + '">' + def.icon + count + "</div>";
      } else {
        html += '<div class="inv-slot empty"></div>';
      }
    }
    this.inventoryBar.innerHTML = html;
  }

  /** Show or clear the "[E] ..." prompt. Pass null to hide. */
  setInteractPrompt(text) {
    if (!text) { this.interactPrompt.classList.add("hidden"); return; }
    this.interactPrompt.textContent = text;
    this.interactPrompt.classList.remove("hidden");
  }

  /** A brief centered message (pickups, notes, door results). */
  showToast(text) {
    this.toast.textContent = text;
    this.toast.classList.remove("hidden");
    this.toast.style.opacity = "1";
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this.toast.style.opacity = "0";
      setTimeout(() => this.toast.classList.add("hidden"), 400);
    }, 3200);
  }

  /** Multiplayer player list (V3). For now just shows "You". */
  setPlayers(players) {
    if (!players) return;
    this.playerList.innerHTML = players
      .map((p) => '<div class="player-row ' + (p.you ? "you" : "") + (p.down ? " down" : "") + '">● ' + p.name + "</div>")
      .join("");
  }

  /* ================= V4: SANITY VIGNETTE ================= */
  setSanityVignette(severity) {
    const el = document.getElementById("sanity-vignette");
    if (el) el.style.opacity = Math.min(0.95, severity).toFixed(2);
  }

  /* ================= V4: MAP OVERLAY (M) ================= */
  showMapOverlay(show) {
    document.getElementById("map-overlay").classList.toggle("hidden", !show);
  }
  renderMap(mapSystem, player) {
    if (mapSystem) mapSystem.render(document.getElementById("map-canvas"), player);
  }

  /* ================= V4: INVENTORY (TAB) ================= */
  /** Called by Inventory whenever it changes; re-renders if the screen is open. */
  refreshInventory(inv) {
    this._inv = inv;
    this.setInventory(inv.items);          // keep the bottom HUD quick-bar synced
    if (!document.getElementById("inventory-screen").classList.contains("hidden")) {
      this._renderInventory();
    }
  }

  openInventory(inv, player) {
    this._inv = inv; this._player = player;
    this._selectedItem = -1; this._selectedNote = -1;
    this.hideAllScreens();
    document.getElementById("inventory-screen").classList.remove("hidden");
    this._renderInventory();
  }
  closeInventory() {
    document.getElementById("inventory-screen").classList.add("hidden");
  }
  isInventoryOpen() {
    return !document.getElementById("inventory-screen").classList.contains("hidden");
  }

  setInventoryTab(tab) {
    this._invTab = tab;
    document.querySelectorAll(".inv-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    document.getElementById("inv-items").classList.toggle("hidden", tab !== "items");
    document.getElementById("inv-notes").classList.toggle("hidden", tab !== "notes");
    document.getElementById("inv-map").classList.toggle("hidden", tab !== "map");
    this._renderInventory();
  }

  _renderInventory() {
    const inv = this._inv; if (!inv) return;
    if (this._invTab === "items") this._renderItems(inv);
    else if (this._invTab === "notes") this._renderNotes(inv);
    else this._renderMapTab();
  }

  _renderItems(inv) {
    // Backpack grid.
    const grid = document.getElementById("inv-grid");
    let html = "";
    for (let i = 0; i < inv.slots; i++) {
      const it = inv.items[i];
      if (it) {
        const def = BR.Items.DEFS[it.type] || { icon: "?" };
        const sel = i === this._selectedItem ? " selected" : "";
        const cnt = it.count > 1 ? '<span class="inv-count">' + it.count + "</span>" : "";
        html += '<div class="inv-slot' + sel + '" data-i="' + i + '">' + def.icon + cnt + "</div>";
      } else {
        html += '<div class="inv-slot" style="opacity:.35"></div>';
      }
    }
    grid.innerHTML = html;
    grid.querySelectorAll(".inv-slot[data-i]").forEach((el) =>
      el.addEventListener("click", () => { this._selectedItem = +el.dataset.i; this._renderItems(inv); }));

    // Detail panel.
    const it = inv.items[this._selectedItem];
    const nameEl = document.getElementById("inv-detail-name");
    const descEl = document.getElementById("inv-detail-desc");
    const actEl = document.getElementById("inv-detail-actions");
    if (it) {
      const def = BR.Items.DEFS[it.type];
      nameEl.textContent = def.name;
      descEl.textContent = def.desc || "";
      // Equip is available for the map / flashlight-like tools.
      actEl.innerHTML = (it.type === "map" ? '<button data-act="readmap">READ MAP</button>' : "") +
        '<button data-act="drop">DROP</button>';
      actEl.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
        if (b.dataset.act === "drop") { inv.consume(it.type); this._selectedItem = -1; }
        else if (b.dataset.act === "readmap") { if (this._player) { this._player.mapOpen = true; } this.closeInventory(); BR.game.resume(); }
        this._renderItems(inv);
      }));
    } else {
      nameEl.textContent = "—"; descEl.textContent = "Select an item."; actEl.innerHTML = "";
    }

    document.getElementById("inv-weight").textContent =
      "Weight: " + inv.weight() + " / " + inv.maxWeight;
  }

  _renderNotes(inv) {
    const list = document.getElementById("notes-list");
    if (!inv.notes.length) {
      list.innerHTML = '<div style="color:#8a7f55">No notes collected yet.</div>';
      document.getElementById("notes-reader").textContent = "Documents you read are kept here forever.";
      return;
    }
    list.innerHTML = inv.notes.map((n, i) =>
      '<div class="note-entry' + (i === this._selectedNote ? " selected" : "") + '" data-i="' + i + '">' +
      "Document #" + (i + 1) + "</div>").join("");
    list.querySelectorAll(".note-entry").forEach((el) => el.addEventListener("click", () => {
      this._selectedNote = +el.dataset.i;
      document.getElementById("notes-reader").textContent = inv.notes[this._selectedNote];
      this._renderNotes(inv);
    }));
    if (this._selectedNote >= 0 && inv.notes[this._selectedNote])
      document.getElementById("notes-reader").textContent = inv.notes[this._selectedNote];
  }

  _renderMapTab() {
    const hint = document.getElementById("inv-map-hint");
    const canvas = document.getElementById("inv-map-canvas");
    if (this._player && this._player.hasMap && BR.game.map) {
      BR.game.map.render(canvas, this._player);
      hint.textContent = "The facility map. It only shows areas you have explored. Press M in-game to read it while moving.";
    } else {
      canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
      hint.textContent = "You haven't found the facility map yet. Look for it somewhere in the level.";
    }
  }

  /* ================= V4.5: MULTIPLAYER UI ================= */
  showMpMenu() {
    this.hideAllScreens();
    this.showHUD(false);
    const nameEl = document.getElementById("player-name");
    if (nameEl && !nameEl.value) nameEl.value = this._playerName();
    this.screens.mp.classList.remove("hidden");

    // Fail LOUDLY and early rather than timing out mysteriously on join.
    if (!BR.NetworkManager.available()) {
      this.setMpError("Networking library didn't load — check your internet connection and refresh.");
    } else if (!BR.NetworkManager.canUseWebRTC()) {
      this.setMpError(
        "This page can't use multiplayer because it isn't a secure origin (" + location.protocol +
        "). Browsers only allow WebRTC over https://, localhost, or file://. " +
        "If you opened this from another device over http://, host it over HTTPS instead (see README)."
      );
    }
  }
  showLobby() { this.hideAllScreens(); this.showHUD(false); this.screens.lobby.classList.remove("hidden"); }

  /** Remembered between sessions so you don't retype it every time. */
  _playerName() {
    const el = document.getElementById("player-name");
    let name = el && el.value ? el.value.trim() : "";
    if (!name) {
      name = (BR.settings && BR.settings.settings.playerName) ||
        "Player-" + Math.floor(1000 + Math.random() * 9000);
    }
    if (BR.settings) { BR.settings.settings.playerName = name; BR.settings.save(); }
    if (el) el.value = name;
    return name;
  }

  setMpError(msg) {
    const el = document.getElementById("mp-error");
    if (el) el.textContent = msg || "";
  }
  setLobbyCode(code) {
    const el = document.getElementById("lobby-code");
    if (el) el.textContent = code;
  }
  setLobbyStatus(msg) {
    const el = document.getElementById("lobby-status");
    if (el) { el.textContent = msg; el.classList.remove("error"); }
  }
  setLobbyError(msg) {
    const el = document.getElementById("lobby-status");
    if (el) { el.textContent = msg; el.classList.add("error"); }
  }

  /** Redraw the player list (host-authoritative data from LobbyManager). */
  renderLobby(lobby) {
    const el = document.getElementById("lobby-players");
    if (!el || !lobby) return;
    el.innerHTML = lobby.players.map((p) => {
      const you = p.id === BR.net.myId ? ' <span class="lp-you">(you)</span>' : "";
      const host = p.isHost ? '<span class="lp-host" title="Host">👑</span> ' : "";
      const ping = p.ping != null && p.ping !== "" ? p.ping + "ms" : "—";
      return '<div class="lobby-player">' +
        '<span class="lp-name">' + host + p.name + you + "</span>" +
        '<span class="lp-ping">' + ping + "</span>" +
        '<span class="lp-ready ' + (p.ready ? "on" : "") + '">' + (p.ready ? "READY" : "NOT READY") + "</span>" +
        "</div>";
    }).join("") +
      '<div class="lobby-count">' + lobby.players.length + " / " + lobby.maxPlayers + " players</div>";

    // Host sees START (enabled only when everyone's ready); clients see READY.
    const start = document.getElementById("btn-start");
    const ready = document.getElementById("btn-ready");
    if (start) {
      start.classList.toggle("hidden", !BR.net.isHost);
      start.disabled = !lobby.canStart();
    }
    if (ready) ready.classList.toggle("hidden", !!BR.net.isHost);
  }

  /* ================= V5: LOADING SCREEN ================= */
  showLoading(text) {
    document.getElementById("loading-text").textContent = text || "Loading…";
    document.getElementById("loading-bar-fill").style.width = "12%";
    document.getElementById("loading-screen").classList.remove("hidden");
  }
  setLoadingProgress(p) {
    document.getElementById("loading-bar-fill").style.width = Math.round(p * 100) + "%";
  }
  hideLoading() {
    document.getElementById("loading-bar-fill").style.width = "100%";
    setTimeout(() => document.getElementById("loading-screen").classList.add("hidden"), 150);
  }

  /* ================= V5: SETTINGS MENU ================= */
  buildSettingsMenu() {
    const s = BR.settings; if (!s) return;
    const st = s.settings;
    const c = document.getElementById("settings-controls");

    const seg = (id, key, options) =>
      '<div class="set-row"><label>' + key.label + '</label><div class="seg" id="' + id + '">' +
      options.map((o) => '<button data-v="' + o + '" class="' + (st[key.name] === o ? "active" : "") + '">' +
        o.toUpperCase() + "</button>").join("") + "</div></div>";

    const slider = (name, label, min, max, step) =>
      '<div class="set-row"><label>' + label + '</label>' +
      '<input type="range" data-k="' + name + '" min="' + min + '" max="' + max + '" step="' + step +
      '" value="' + st[name] + '"><span class="set-val" id="val-' + name + '">' + (+st[name]).toFixed(2) + "</span></div>";

    const toggle = (name, label) =>
      '<div class="set-row"><label>' + label + '</label><button class="set-toggle ' +
      (st[name] ? "active" : "") + '" data-t="' + name + '">' + (st[name] ? "ON" : "OFF") + "</button></div>";

    c.innerHTML =
      seg("set-quality", { name: "quality", label: "Graphics" }, ["auto", "low", "medium", "high", "ultra"]) +
      slider("sensitivity", "Look sensitivity", 0.3, 2.5, 0.1) +
      slider("uiScale", "UI scale", 0.7, 1.6, 0.05) +
      slider("brightness", "Brightness", 0.6, 1.6, 0.05) +
      slider("masterVolume", "Master volume", 0, 1, 0.05) +
      toggle("leftHanded", "Left-handed") +
      toggle("autoRun", "Auto-run") +
      seg("set-cb", { name: "colorblind", label: "Colorblind" }, ["off", "protan", "deutan", "tritan"]);

    // Wire segmented buttons (quality + colorblind).
    const wireSeg = (id, key) => c.querySelectorAll("#" + id + " button").forEach((b) =>
      b.addEventListener("click", () => {
        s.set(key, b.dataset.v);
        c.querySelectorAll("#" + id + " button").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        if (BR.audio) BR.audio.uiClick();
      }));
    wireSeg("set-quality", "quality");
    wireSeg("set-cb", "colorblind");

    // Sliders.
    c.querySelectorAll("input[type=range]").forEach((inp) => inp.addEventListener("input", () => {
      const v = parseFloat(inp.value);
      s.set(inp.dataset.k, v);
      document.getElementById("val-" + inp.dataset.k).textContent = v.toFixed(2);
    }));

    // Toggles.
    c.querySelectorAll(".set-toggle").forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.t, nv = !s.settings[k];
      s.set(k, nv);
      b.classList.toggle("active", nv);
      b.textContent = nv ? "ON" : "OFF";
      if (k === "autoRun" && BR.mobile) BR.mobile.autoRun = nv;
      if (BR.audio) BR.audio.uiClick();
    }));
  }

  /* ---------------- fade ---------------- */
  fadeToBlack(callback) { this.fade.classList.add("active"); if (callback) setTimeout(callback, 1150); }
  clearFade() { this.fade.classList.remove("active"); }
};
