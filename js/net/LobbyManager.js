/* ============================================================
   LobbyManager.js  (Version 4.5)
   ------------------------------------------------------------
   Owns the pre-match LOBBY: who's in it, who's ready, who's host,
   and starting the match together. It sits on top of NetworkManager
   and knows nothing about WebRTC.

   AUTHORITY: the host owns the player list. Clients just receive a
   'lobby' snapshot and render it — that keeps everyone consistent
   with no merge conflicts.

   MATCH START: the host generates a numeric SEED and broadcasts it
   with the level index. Every client feeds that seed into BR.setSeed()
   so all of them procedurally generate the identical building.
   ============================================================ */

BR.LobbyManager = class {
  constructor(net) {
    this.net = net;
    this.players = [];      // [{ id, name, ready, isHost, ping }]
    this.inLobby = false;
    this.maxPlayers = 4;
    this._wire();
  }

  /* ---------- lifecycle ---------- */
  async createLobby(name) {
    const code = await this.net.host(name);
    this.players = [{ id: this.net.myId, name, ready: true, isHost: true }];
    this.inLobby = true;
    this._refresh();
    return code;
  }

  async joinLobby(code, name) {
    await this.net.join(code, name);
    this.inLobby = true;
    // The host will send us the authoritative 'lobby' list shortly.
    this._refresh();
  }

  leave() {
    if (this.net.isHost) this.net.send("lobby-closed", {});
    this.net.leave();
    this.players = [];
    this.inLobby = false;
    this._refresh();
  }

  /* ---------- ready / start ---------- */
  toggleReady() {
    const me = this.players.find((p) => p.id === this.net.myId);
    const ready = me ? !me.ready : true;
    if (this.net.isHost) {
      if (me) me.ready = ready;
      this._broadcast();
    } else {
      this.net.send("ready", { ready });
    }
    this._refresh();
  }

  canStart() {
    return this.net.isHost && this.players.length > 0 &&
      this.players.every((p) => p.ready || p.isHost);
  }

  /** HOST ONLY: pick a seed, tell everyone, then load together. */
  start(levelIndex) {
    if (!this.net.isHost) return;
    const seed = Math.floor(Math.random() * 1e9);
    const li = levelIndex || 0;
    this.net.send("start", { seed, level: li });
    BR.setSeed(seed);
    BR.game.startMultiplayerMatch(li, this.players);
  }

  /* ---------- network handlers ---------- */
  _wire() {
    const net = this.net;

    // --- HOST side ---
    net.on("hello", (d, from) => {
      if (!net.isHost) return;
      if (this.players.length >= this.maxPlayers) { net.sendTo(from, "lobby-full", {}); return; }
      if (!this.players.find((p) => p.id === from))
        this.players.push({ id: from, name: (d && d.name) || "Player", ready: false, isHost: false });
      this._broadcast();
      this._refresh();
    });

    net.on("ready", (d, from) => {
      if (!net.isHost) return;
      const p = this.players.find((x) => x.id === from);
      if (p) p.ready = !!(d && d.ready);
      this._broadcast();
      this._refresh();
    });

    net.on("peer-leave", (d) => {
      if (net.isHost) {
        this.players = this.players.filter((p) => p.id !== d.id);
        this._broadcast();
      }
      this._refresh();
      if (BR.game && BR.game.onPeerLeave) BR.game.onPeerLeave(d.id);
    });

    // --- CLIENT side ---
    net.on("lobby", (d) => {
      if (net.isHost) return;
      this.players = d.players || [];
      this._refresh();
    });

    net.on("lobby-full", () => {
      if (BR.ui) BR.ui.setLobbyError("That lobby is full (4 players max).");
      this.leave();
    });

    net.on("lobby-closed", () => {
      if (BR.ui) BR.ui.setLobbyError("The host closed the lobby.");
      this.leave();
      if (BR.game) BR.game.returnToMenu();
    });

    // Everyone: the host said go.
    net.on("start", (d) => {
      if (net.isHost) return;
      BR.setSeed(d.seed);                       // identical world for everyone
      BR.game.startMultiplayerMatch(d.level || 0, this.players);
    });
  }

  /** HOST: push the authoritative player list (with live pings). */
  _broadcast() {
    if (!this.net.isHost) return;
    const players = this.players.map((p) => ({
      id: p.id, name: p.name, ready: p.ready, isHost: p.isHost,
      ping: p.isHost ? 0 : this.net.pings.get(p.id),
    }));
    this.net.send("lobby", { players });
  }

  _refresh() {
    // Keep pings fresh locally too.
    for (const p of this.players) {
      if (p.id === this.net.myId) p.ping = 0;
      else if (this.net.pings.has(p.id)) p.ping = this.net.pings.get(p.id);
    }
    if (BR.ui && BR.ui.renderLobby) BR.ui.renderLobby(this);
  }

  /** Called on a timer so pings/status stay live while sitting in the lobby. */
  tick() {
    if (!this.inLobby) return;
    if (this.net.isHost) this._broadcast();
    this._refresh();
  }
};
