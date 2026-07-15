/* ============================================================
   NetworkManager.js  (Version 4.5)
   ------------------------------------------------------------
   The TRANSPORT layer. It knows how to move messages between
   players and nothing about gameplay. Everything above it
   (LobbyManager, GameManager) talks to it through:

       net.host(name)        -> Promise<lobbyCode>
       net.join(code, name)  -> Promise<void>
       net.send(type, data)  -> broadcast (host) / to host (client)
       net.on(type, handler) -> subscribe to a message type
       net.leave()

   TOPOLOGY: host-authoritative star. Every client connects to the
   host; the host relays/owns world state. This keeps the monster,
   items and objectives consistent with one source of truth.

   WHY PeerJS (and not Socket.IO): Socket.IO needs a Node server that
   the host must run AND expose to the internet (port-forward/tunnel).
   PeerJS is browser-to-browser (WebRTC) and only uses a tiny free
   public "broker" to introduce peers — so the game keeps working by
   double-clicking index.html, and a lobby code is all a friend needs.
   Because this file is the only thing that knows about PeerJS, moving
   to a dedicated server later means rewriting THIS FILE ONLY.
   ============================================================ */

BR.NetworkManager = class {
  constructor() {
    this.peer = null;
    this.conns = new Map();     // peerId -> DataConnection
    this.isHost = false;
    this.isOnline = false;
    this.myId = null;
    this.myName = "Player";
    this.lobbyCode = null;
    this.status = "offline";    // offline | connecting | hosting | connected | error
    this.pings = new Map();     // peerId -> round-trip ms
    this._handlers = {};
    this._pingTimer = null;
  }

  /** Is the PeerJS library actually loaded? (It's a CDN script.) */
  static available() { return typeof Peer !== "undefined"; }

  /**
   * ICE SERVERS — how two browsers on different networks find each other.
   *
   * STUN alone only tells each device its own public address. That's enough on
   * the same Wi-Fi, but when one player is on mobile data (or the router uses
   * client isolation / strict NAT) the direct path is blocked and the
   * connection silently never opens.
   *
   * TURN fixes that by RELAYING the traffic through a public server when a
   * direct link is impossible. PeerJS ships with STUN only, which is why
   * PC <-> phone-on-cellular failed. These are free public OpenRelay servers —
   * fine for playing with friends, but they are shared and rate-limited, so for
   * anything serious you'd run your own (coturn) or a paid TURN provider.
   */
  _peerOptions(id) {
    return {
      debug: 0,
      config: {
        iceServers: [
          { urls: "stun:stun.l.google.com:19302" },
          { urls: "stun:openrelay.metered.ca:80" },
          // Relays — port 443/TCP is the most firewall-friendly, so it's last-resort but reliable.
          { urls: "turn:openrelay.metered.ca:80", username: "openrelayproject", credential: "openrelayproject" },
          { urls: "turn:openrelay.metered.ca:443", username: "openrelayproject", credential: "openrelayproject" },
          { urls: "turn:openrelay.metered.ca:443?transport=tcp", username: "openrelayproject", credential: "openrelayproject" },
        ],
      },
    };
  }

  /* ---------- ids ---------- */
  // Unambiguous alphabet (no O/0/I/1) so codes are easy to read aloud.
  _makeCode() {
    const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let s = "";
    for (let i = 0; i < 6; i++) s += abc[Math.floor(Math.random() * abc.length)];
    return s;
  }
  // Namespaced so we never collide with other apps on the public broker.
  _peerIdFor(code) { return "backrooms-v45-" + code; }

  /* ---------- hosting ---------- */
  host(name) {
    this.myName = name || "Host";
    return new Promise((resolve, reject) => {
      if (!BR.NetworkManager.available()) return reject(new Error("Networking library failed to load (are you offline?)"));
      const code = this._makeCode();
      this.status = "connecting";
      this.peer = new Peer(this._peerIdFor(code), this._peerOptions());

      this.peer.on("open", (id) => {
        this.myId = id;
        this.isHost = true;
        this.isOnline = true;
        this.lobbyCode = code;
        this.status = "hosting";
        this._startPingLoop();
        resolve(code);
      });

      // A client is joining us.
      this.peer.on("connection", (conn) => {
        conn.on("open", () => {
          this._wire(conn);
          this._emit("peer-join", { id: conn.peer });
        });
      });

      this.peer.on("error", (err) => {
        this.status = "error";
        this._emit("net-error", { message: this._friendlyError(err) });
        reject(new Error(this._friendlyError(err)));
      });
    });
  }

  /* ---------- joining ---------- */
  join(code, name) {
    this.myName = name || "Player";
    return new Promise((resolve, reject) => {
      if (!BR.NetworkManager.available()) return reject(new Error("Networking library failed to load (are you offline?)"));
      this.status = "connecting";
      this.peer = new Peer(undefined, this._peerOptions());   // random id for clients

      let settled = false;
      // Tracks WHY we failed so we never blame the code for a network problem.
      let sawPeerUnavailable = false;
      const fail = (msg) => {
        if (settled) return;
        settled = true;
        this.status = "error";
        this.lastError = msg;
        reject(new Error(msg));
      };

      this.peer.on("open", () => {
        this.myId = this.peer.id;
        const conn = this.peer.connect(this._peerIdFor(code.toUpperCase().trim()), { reliable: true });

        // Cross-network (especially cellular + TURN relay) handshakes are slow;
        // 9s was far too tight and produced false "not found" errors.
        const timeout = setTimeout(() => {
          if (sawPeerUnavailable) {
            fail("Lobby not found. Double-check the code, and make sure the host is still on the lobby screen.");
          } else {
            // The broker KNEW the lobby — the peer-to-peer link just never formed.
            fail("Found the lobby, but couldn't establish a connection. This is usually a strict/mobile network. Try both devices on the same Wi-Fi.");
          }
        }, 25000);

        conn.on("open", () => {
          clearTimeout(timeout);
          if (settled) return;
          settled = true;
          this._wire(conn);
          this.isHost = false;
          this.isOnline = true;
          this.lobbyCode = code.toUpperCase().trim();
          this.status = "connected";
          this.hostId = conn.peer;
          this._startPingLoop();
          this.send("hello", { name: this.myName });
          resolve();
        });
        conn.on("error", (e) => {
          clearTimeout(timeout);
          fail("Connection to the lobby failed" + (e && e.type ? " (" + e.type + ")" : "") + ".");
        });
      });

      this.peer.on("error", (err) => {
        this.lastErrorType = err && err.type;
        // THIS is the only error that actually means "wrong/expired code".
        if (err && err.type === "peer-unavailable") {
          sawPeerUnavailable = true;
          return fail("Lobby not found. Double-check the code, and make sure the host is still on the lobby screen.");
        }
        fail(this._friendlyError(err));
      });
    });
  }

  _friendlyError(err) {
    if (!err) return "Unknown network error.";
    switch (err.type) {
      case "peer-unavailable": return "Lobby not found. Check the code and try again.";
      case "unavailable-id":   return "That lobby code is already in use — try creating again.";
      case "network":          return "Lost connection to the matchmaking server.";
      case "browser-incompatible": return "This browser doesn't support WebRTC multiplayer.";
      default: return "Network error: " + (err.type || err.message || "unknown");
    }
  }

  /* ---------- connection plumbing ---------- */
  _wire(conn) {
    this.conns.set(conn.peer, conn);
    conn.on("data", (msg) => this._route(conn, msg));
    conn.on("close", () => {
      this.conns.delete(conn.peer);
      this.pings.delete(conn.peer);
      this._emit("peer-leave", { id: conn.peer });
    });
  }

  _route(conn, msg) {
    if (!msg || !msg.t) return;
    // Built-in latency probes.
    if (msg.t === "__ping") { this._raw(conn, "__pong", msg.d); return; }
    if (msg.t === "__pong") { this.pings.set(conn.peer, Math.round(performance.now() - msg.d.ts)); return; }
    this._emit(msg.t, msg.d, conn.peer);
  }

  _raw(conn, t, d) { if (conn && conn.open) conn.send({ t, d }); }

  /* ---------- messaging ---------- */
  /** Host: broadcast to everyone. Client: send to the host. */
  send(type, data) {
    const msg = { t: type, d: data };
    for (const c of this.conns.values()) if (c.open) c.send(msg);
  }

  sendTo(id, type, data) {
    const c = this.conns.get(id);
    if (c && c.open) c.send({ t: type, d: data });
  }

  on(type, fn) {
    (this._handlers[type] = this._handlers[type] || []).push(fn);
  }

  _emit(type, data, from) {
    const hs = this._handlers[type];
    if (hs) for (const h of hs) h(data, from);
  }

  /* ---------- ping ---------- */
  _startPingLoop() {
    clearInterval(this._pingTimer);
    this._pingTimer = setInterval(() => {
      for (const c of this.conns.values()) this._raw(c, "__ping", { ts: performance.now() });
    }, 2000);
  }

  /** Average ping (or to host if client). */
  pingFor(id) { return this.pings.get(id) != null ? this.pings.get(id) : "—"; }

  /**
   * Report everything that commonly breaks multiplayer, so a failure can be
   * diagnosed instead of guessed at. Run BR.net.diagnose() in the console.
   *
   * The big one is `secureContext`: browsers only allow WebRTC on a SECURE
   * origin — that means https://, or localhost, or a file:// page. If a phone
   * loads the game from a PC over plain http://192.168.x.x, WebRTC can be
   * blocked outright (Safari especially) and every join silently times out.
   */
  diagnose() {
    return {
      peerJsLoaded: BR.NetworkManager.available(),
      webRTCSupported: typeof RTCPeerConnection !== "undefined",
      secureContext: window.isSecureContext,
      protocol: location.protocol,
      origin: location.origin,
      online: navigator.onLine,
      status: this.status,
      isHost: this.isHost,
      lobbyCode: this.lobbyCode,
      connections: this.conns.size,
      lastError: this.lastError || null,
      lastErrorType: this.lastErrorType || null,
    };
  }

  /** True if this page can legally use WebRTC at all. */
  static canUseWebRTC() {
    return typeof RTCPeerConnection !== "undefined" && window.isSecureContext;
  }

  /* ---------- teardown ---------- */
  leave() {
    clearInterval(this._pingTimer);
    for (const c of this.conns.values()) { try { c.close(); } catch (e) {} }
    this.conns.clear();
    this.pings.clear();
    if (this.peer) { try { this.peer.destroy(); } catch (e) {} }
    this.peer = null;
    this.isHost = false;
    this.isOnline = false;
    this.lobbyCode = null;
    this.myId = null;
    this.status = "offline";
  }
};
