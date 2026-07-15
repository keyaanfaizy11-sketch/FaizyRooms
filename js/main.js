/* ============================================================
   main.js  —  BOOTSTRAP
   ------------------------------------------------------------
   The entry point. It creates the three global singletons and
   wires them together, then shows the main menu. Everything else
   is driven by button clicks and the game loop.

   Load order (see index.html) guarantees every class exists by
   the time this file runs.
   ============================================================ */

window.addEventListener("DOMContentLoaded", () => {
  // Safety check: if Three.js failed to load (e.g. offline + no CDN),
  // tell the player clearly instead of silently showing a black screen.
  if (typeof THREE === "undefined") {
    document.body.innerHTML =
      '<div style="color:#f0d54a;font-family:monospace;padding:40px;line-height:1.6">' +
      "<h2>Could not load the 3D engine (Three.js).</h2>" +
      "<p>You appear to be offline. Connect to the internet once so the " +
      "CDN copy of Three.js can load, or download three.min.js into " +
      "<code>js/lib/</code> and point index.html at it.</p></div>";
    return;
  }

  // Create the global singletons. Order matters:
  //   mobile + settings first (settings' auto-detect asks mobile; the renderer
  //   reads the quality preset), then audio/ui, then the game.
  BR.mobile = new BR.MobileManager();     // device detection (no DOM yet)
  BR.settings = new BR.SettingsManager(); // quality preset + accessibility
  BR.audio = new BR.AudioManager();
  BR.net = new BR.NetworkManager();       // transport (PeerJS) — gameplay never touches it
  BR.lobby = new BR.LobbyManager(BR.net); // lobby state on top of the transport
  BR.ui = new BR.UIManager();
  BR.game = new BR.GameManager();         // renderer reads BR.settings.preset()

  BR.ui.init();          // hook up menu buttons + build the settings menu
  BR.game.init();        // start input + the render loop
  BR.mobile.init();      // build the on-screen touch controls (only if mobile)
  BR.settings.apply(BR.game);  // push saved/auto settings into the game

  // Keep lobby pings/status live while players wait.
  setInterval(() => BR.lobby.tick(), 1000);

  BR.ui.showMenu();      // begin at the main menu
});
