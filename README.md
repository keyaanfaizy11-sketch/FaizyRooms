# The Backrooms — Version 5

A first-person Backrooms **psychological horror** game built with **Three.js**
(JavaScript). It runs in any modern browser — **desktop and mobile** — with **no
install and no build step**.

---

## How to play

**Double-click `index.html`.** (Be online the first time so the browser can
fetch Three.js from its CDN; after that it's cached. See "Fully offline" below.)

### Controls
| Action | Input |
|---|---|
| Move | **W A S D** / arrows |
| Look | **Mouse** |
| Sprint | **Hold Left Shift** (drains stamina, makes noise) |
| Flashlight | **F** (drains battery — batteries are scarce, use it wisely) |
| Interact / pick up | **E** |
| Inventory (backpack) | **TAB** |
| Read map (once found) | **M** |
| Pause | **Esc** |
| Re-grab mouse | **Click** the game |

**On mobile** the game auto-switches to touch: a floating **joystick** (left) to
move, **swipe** (right) to look, and on-screen buttons for flashlight, interact,
map, inventory, sprint, auto-run, and pause. Adjust sensitivity / UI scale /
graphics / left-handed in **Settings**.

### Objectives
- **Level 0 – Endless Offices:** a huge maze. Find **3 fuses**, insert them at the
  **breaker** to restore power, then reach the exit. Monster: *The Watcher* (sight).
- **Level 1 – Dark Warehouse:** activate all 3 power switches. Monster: *The Listener* (sound).
- **The Poolrooms:** collect all 3 keys. Monster: *The Stalker* (smart — predicts & flanks).

Read the **notes, logs, and reports** scattered around for lore — and warnings.

### V3 survival tips
- **Darkness is the default.** Most of the map is unlit; your flashlight is a
  lifeline, but batteries are rare — decide when it's worth the drain.
- **You'll hear it before you see it.** Distant footsteps and breathing mean it's
  near. If the lights start flickering hard, it's *very* near.
- The world will try to spook you — blackouts, whispers, phones, a figure across a
  hall. **Most of it can't hurt you.** The monster can.

---

## Multiplayer (Version 4.5)

**No server setup. No install.** One player creates a lobby, reads out a 6-character
code, friends type it in. That's it — you still just double-click `index.html`.

### ⚠️ Playing across devices (PC ↔ phone): READ THIS FIRST
Browsers only allow the multiplayer tech (WebRTC) on a **secure origin**:
`https://`, `localhost`, or a `file://` page. **A phone loading the game from your
PC over `http://192.168.x.x` is NOT secure**, so the browser blocks the
connection and every join fails.

**Both devices must open the game from the same `https://` address.** The easiest
way, with no install and no account:

1. Go to **<https://app.netlify.com/drop>**
2. **Drag the whole `Backrooms` folder** into the page.
3. You get an instant public **https://…** link.
4. Open that link on **both** the PC and the phone → create/join the lobby.

That single step fixes it: both devices are secure origins, and they no longer
need to be on the same Wi-Fi. (GitHub Pages or any static HTTPS host works too.)

> Playing on **two PCs on the same Wi-Fi**? `file://` works on both — just copy
> the folder to each machine.

### How to play together
1. Everyone opens the game from the **same https:// link** (see above).
2. Host: **MULTIPLAYER → CREATE LOBBY** → a code appears (e.g. `A7K9PX`) → **COPY** it.
3. Friends: **MULTIPLAYER** → type the code → **JOIN**.
4. Players press **READY**; the host presses **START MATCH** (enabled once everyone's ready).
5. Everyone loads into the **same** building and spawns together. Max **4 players**.

### Troubleshooting
Open the browser console and run **`BR.net.diagnose()`** — it reports the real cause:

| Symptom | Meaning / fix |
|---|---|
| `secureContext: false` | **The usual cause.** You're on `http://`. Host it over HTTPS (Netlify Drop above). |
| `peerJsLoaded: false` | No internet, or the CDN is blocked. |
| *"Lobby not found"* | The code is wrong/expired, or the host left the lobby screen. Codes never use `O/0/I/1` to avoid misreads. |
| *"Found the lobby, but couldn't establish a connection"* | The lobby exists but the P2P link failed — strict/mobile NAT. The bundled **TURN relays** normally fix this; if it persists, put both devices on the same Wi-Fi. |

**TURN relays:** direct connections don't work across many networks (e.g. phone on
mobile data), so the game ships with free public **OpenRelay TURN** servers that
relay the traffic when a direct link is impossible. They're shared and
rate-limited — for anything serious, run your own (coturn) or use a paid provider.

### The scripts
| File | Role |
|---|---|
| `js/core/Rng.js` | **Seeded** random generator. The host broadcasts a seed so every client procedurally generates the **identical** maze. Without this, multiplayer is impossible. |
| `js/net/NetworkManager.js` | The **transport**. Host/join, message routing, ping. The *only* file that knows about PeerJS — swap it to a dedicated server later without touching gameplay. |
| `js/net/LobbyManager.js` | Lobby state: players, ready, host, ping, and the synchronized match start. |
| `js/net/RemotePlayer.js` | Other players' avatars, with **interpolation** (packets set a target; the avatar eases toward it, so nobody teleports). |

### Architecture
**Host-authoritative star.** Clients connect to the host; the host simulates the
**monster** and confirms **item pickups**, then broadcasts snapshots ~15×/sec.
Clients send only their own transform. This means the creature can never disagree
between screens, and two players can't grab the same battery. Each client still
decides its **own** death locally so dying feels instant. The monster targets the
**nearest** player, not just the host.

**Gameplay code is shared** with single-player — multiplayer only changes *which
parts of the update loop run*, so there's no duplicated logic.

### Why PeerJS and not Socket.IO
Socket.IO is a **Node server** library: you'd have to install Node, run
`node server.js`, and port-forward/tunnel it before a friend could connect. PeerJS
is browser-to-browser (WebRTC) using a free public broker purely to introduce
peers — which is what makes "share a code and play" actually true here. Because
`NetworkManager` is the only networking-aware file, moving to a dedicated server
later is a **one-file change**.

### Verified vs. not
**Verified here:** lobby codes generate + validate; a real host↔client connection
through the live broker with **messages flowing both ways**; "Lobby not found"
error path; **same seed → identical grid, spawn and items**; single-player fully
unaffected.
**Not verified (needs 2 machines):** real cross-network NAT traversal and latency.
Test that with a friend.
**Not yet synced:** doors/breaker state and revives — objective *text* and level
completion sync from the host, but per-client beacon visuals can drift. Next up.

---

## What's new in Version 4.5 (Environment overhaul — killing the tiling)

The level used to read as **stacked cubes**: you could count identical wallpaper
panels, and the carpet showed big repeating squares. Root causes and fixes:

**Walls — every cube showed an identical texture.** Each grid cell is its own box
with its own 0..1 UVs, so the *same* wallpaper (including the same stain) landed
on every panel, with a visible seam between cubes.
→ **Fixed with world-space (triplanar) UV projection** (`BR.Textures.applyWorldUV`,
injected via `onBeforeCompile`). UVs are now derived from **world position**, with
the projection plane picked from the face normal — exact here because all faces
are axis-aligned. Wallpaper and carpet now flow **continuously across every cube
and mesh boundary**: no per-cube repeat, no corner seams. Because it overwrites
`vUv` in the vertex shader, the `map`, `normalMap` *and* `roughnessMap` all
inherit it for free, and full PBR lighting/shadows are preserved.

**Floor — big repeating squares (my V4 regression, owned).** In V4 I baked large
"macro" blotches *into* the tiling carpet texture to break up fine repetition. It
fixed the small grid but made the texture repeat as **huge** blobs instead.
→ The baked blotches are **removed**. Broad variation now comes from a
**detail × macro** pass in the shader: the same texture sampled twice at very
different scales and multiplied, which varies tone without ever repeating visibly.

**Geometry — cube junctions.** Added **skirting boards** along every wall/floor
junction (one InstancedMesh = one draw call). This is the cheapest, highest-impact
cue that reads as a real building — the eye follows the trim line instead of the
cube seams.

**Ceiling.** Now uses realistic ~1.2u drop-ceiling tiles instead of one 4u tile
per cell.

**Performance:** unchanged — measured **0.5–0.6 ms/frame** after the change (the
extra texture sample is free at this scale).

> Still to come in the V4.5 spec: multiplayer (PeerJS lobby — see note below),
> plus pillars/conduits/alcoves and further procedural room variation.

---

## What's new in Version 5 (Mobile + performance)

Two dedicated managers keep all device/quality logic in one place (no checks
sprinkled through the game code):

**MobileManager** (`js/mobile/MobileManager.js`) — auto-detects touch devices and
builds the on-screen controls: a **floating virtual joystick** (left), **swipe to
look** (right), and large action **buttons** (flashlight, interact, map,
inventory, sprint, auto-run, pause). It pushes into the *same* input channels the
keyboard/mouse use (`moveAxis`, `injectLook`, `queueTap`), so the game stays
device-agnostic. Everything lives behind one `body.mobile` class.

**SettingsManager** (`js/core/SettingsManager.js`) — quality **presets**
(Low/Medium/High/Ultra) plus **Auto-detect**, mapping to real renderer knobs
(pixel ratio, shadows on/off + shadow-map size, anisotropy, fog draw-distance,
active-light budget, anti-aliasing). Plus **accessibility**: look sensitivity, UI
scale, brightness, master volume, left-handed, and a colorblind slot — all saved
to `localStorage`. A full **settings menu** exposes them.

**Performance & battery** — pixel-ratio + shadow scaling by preset, a shorter
mobile draw distance, the existing per-frame **light budget** and pooled effects,
and an **auto-pause when the tab is hidden/backgrounded** so phones don't cook.

**Loading screen** with a progress bar; the heavy level build + shader warm-up
happen behind it so you enter quickly.

**Responsive UI** — menus and HUD scale for portrait/landscape, phones and
tablets; on mobile the bars move out of the thumbs' way and the desktop-only
panels hide.

### How mobile detection works
`MobileManager._detect()` returns true if the device reports a phone/tablet
user-agent, **or** it has touch points **and** a coarse pointer
(`matchMedia('(pointer: coarse)')`). On desktop it's false and `init()` is a
no-op — pointer-lock mouse-look stays exactly as before.

### How graphics scaling works
`SettingsManager.detectQuality()` picks a preset from `navigator.hardwareConcurrency`
+ `deviceMemory` + mobile/desktop. `apply()` pushes it into the renderer live
(pixel ratio, shadows, light radius, volume, brightness, UI scale); the few baked
knobs (anisotropy, fog distance, anti-aliasing) take effect on the next level
load. Players can override the preset any time in Settings.

---

## What's new in Version 4 (Survival systems)

**Redesigned inventory + backpack** (`js/player/Inventory.js`, TAB) — a proper
tabbed screen: an Items grid with icons, descriptions and a **weight** total; a
**Notes journal** that keeps every document you read (re-readable forever); and a
Map tab. The bottom HUD keeps a quick-bar in sync.

**Physical map + fog of war** (`js/map/MapSystem.js`, M) — there's **one map per
level** and you must FIND it. It reveals **only the cells you've walked near** —
the rest stays black — and you move slower while reading it.

**Sanity + Hallucinations** (`js/player/Sanity.js`) — your sanity drains in the
**dark** and faster **near the monster**, and recovers when you're safe and lit.
As it falls you start to **see and hear things that aren't there** (phantom
figures, whispers, breathing) and a **vignette** creeps in around the screen.
None of it can hurt you — it just makes you doubt everything.

**Seamless surfaces** — the floor no longer shows a grid of squares. Textures are
now higher-res (512px) with **macro tonal variation**, and the floor scale is
deliberately **not aligned to the cell grid**, so it reads as one continuous
surface. Walls and concrete got the same treatment.

> Deferred to a dedicated follow-up (told you straight): true **multiplayer**
> (can't be verified without 2+ machines — it's its own session), plus a
> first-person body, swinging-cable physics, and enter-able hiding spots.

---

## What's new in Version 3 (Terror overhaul)

**The Fear Director** (`js/core/Director.js`) — a horror-pacing system that fires
rare, randomized events so you never feel safe: blackouts, distant footsteps,
whispers, banging behind walls, a phone ringing, lights exploding, sudden
silence, and a **silhouette that darts across a far hallway**. Most can't hurt
you — that's the point. It stays quiet during an actual chase.

**A much larger, disorientating map** — Level 0 is now a 49×49 maze (~4× bigger)
with rooms of varying sizes, **cubicle farms**, a **flooded room**, storage
areas, dead ends, and shortcuts. Three **zones** have slightly different
wallpaper. A safety pass guarantees every objective stays reachable.

**Multi-step objective** — no more "walk to the exit". Find **3 fuses** across the
map → insert them at the **breaker** → the exit unlocks. You're forced to explore
the dark.

**Hear-it-before-you-see-it monster** — the entity now emits **positional
footsteps and breathing**, stops to **listen**, stands **dead still**, and has
**sudden speed bursts**. Lights **flicker faster the closer it gets**.

**Darkness as the main horror** — a per-frame **light budget** keeps only fixtures
near you lit (most of the map is black), and a **volumetric flashlight beam** you
can see hanging in the dark. Batteries are rarer.

**More audio** — whispers, screams, phone rings, banging, monster footsteps and
breathing, plus "sudden silence" that ducks the ambience.

**Environmental storytelling** — security logs, missing-person reports, and
whiteboard scrawls scattered as readable notes.

**Performance** — the light budget + automatic frustum culling + a pooled
silhouette keep it running fast (verified: steady ~0.7–2 ms/frame, 400+ FPS on
a mid GPU, even on the bigger map).

---

## What's new in Version 2

**Graphics**
- Full **PBR materials** — every surface now has an albedo + **normal map** +
  **roughness map**, all generated procedurally in `Textures.js` (a Sobel filter
  turns height maps into normals). Surfaces react realistically to light.
- **Real-time shadows** cast by the flashlight (soft PCF).
- A procedurally generated **environment map** for reflections (wet poolroom
  tiles, metal pipes).
- **Props & clutter:** pipes, air vents, crates, hanging cables, and **broken
  ceiling panels** (`Props.js`), plus grime/leak/dirt **decals** on walls.

**Lighting**
- Darker ambient so the **flashlight matters**; heavier fluorescent flicker with
  buzzing; **dark sections** with red **emergency lights**.

**AI (`Enemy.js`) — the big fixes**
- **Chase speed now exceeds your walk speed** — the monster can actually catch
  you (you must sprint or break line of sight). This was the #1 V1 problem.
- **Final-approach steering** so it closes the last gap instead of stopping ~2m
  away, and **stuck-recovery** so it never freezes.
- Full **8-state FSM**: idle · patrol · listening · investigating · searching ·
  chasing · lostTarget · returning.
- Three **personalities**: vision-focused, hearing-focused, and a **smart** one
  that predicts your movement, **flanks**, and checks **hiding spots**.

**New systems**
- **Flashlight** with battery %, low-battery flicker, and pickups (`Flashlight.js`).
- **Inventory** + **item pickups** — batteries, keys, keycards, fuses, medkits,
  notes, VHS, recordings (`Inventory.js`, `items/Items.js`).
- **Lockable doors** gated by keys (locked supply closets with loot).
- **Physical humanoid monsters** — tall, long-limbed, breathing, with slow head
  turns and jerky motion (`MonsterModel.js`). No more floating shapes.
- **Audio overhaul** — surface-aware footsteps (carpet/concrete/tile/water),
  a **heartbeat + chase drone** that rises with threat, ambient dripping, air
  vents, door creaks, flashlight clicks, and directional monster sound.
- **Modern HUD** — stamina + flashlight bars, inventory slots, objective panel,
  interaction prompt, toasts, and a survivors panel (multiplayer-ready).

---

## Project structure — where every file belongs

```
Backrooms/
├── index.html                  ← open this to play (loads all scripts in order)
├── README.md
├── css/style.css               ← all UI / HUD styling
└── js/
    ├── Config.js               ← ALL tunable numbers (player, stamina, flashlight, ai, audio)
    ├── Textures.js             ← procedural PBR materials + decals
    ├── main.js                 ← bootstrap
    ├── core/
    │   ├── Input.js            ← keyboard + mouse + touch bridge (moveAxis / taps)
    │   ├── Director.js         ← the Fear Director (random horror events)   ◀ v3
    │   ├── SettingsManager.js  ← quality presets + accessibility (persisted) ◀ NEW v5
    │   └── GameManager.js      ← render loop, state machine, shadows, loading
    ├── mobile/MobileManager.js ← device detection + on-screen touch controls ◀ NEW v5
    ├── audio/AudioManager.js   ← all sound (synthesized, no files)
    ├── ui/UIManager.js         ← menus + HUD updates
    ├── items/Items.js          ← item definitions, pickups, effects
    ├── map/MapSystem.js        ← fog-of-war exploration map           ◀ NEW v4
    ├── player/
    │   ├── Stamina.js          ← sprint battery
    │   ├── Sanity.js           ← sanity meter → hallucinations        ◀ NEW v4
    │   ├── Inventory.js        ← backpack + notes journal + weight (v4 redesign)
    │   ├── Flashlight.js       ← battery flashlight (SpotLight)
    │   └── Player.js           ← movement, look, collision, gear
    ├── levels/
    │   ├── Props.js            ← pipes / vents / crates / broken panels ◀ NEW
    │   ├── GridLevel.js        ← BASE: geometry, PBR, lights, doors, interactables
    │   ├── Level0.js  Level1.js  Poolrooms.js
    └── enemies/
        ├── MonsterModel.js     ← humanoid creature mesh + animation    ◀ NEW
        ├── Enemy.js            ← BASE: 8-state FSM, senses, pathfinding
        └── Level0Entity.js  Level1Entity.js  PoolroomsEntity.js
```

**To add a new item:** one entry in `js/items/Items.js` `DEFS`.
**To add a new level or monster:** a small subclass of `GridLevel` / `Enemy`,
then register the level in `GameManager.levelClasses`.

---

## Downloaded assets

**None.** Per the chosen "zero-install, double-click-to-play" design, every
texture, sound, and model is **generated procedurally in code** (original work,
effectively CC0). This keeps the game a single self-contained folder with no
files to lose and no server required.

If you later add a build toolchain, ideal free PBR sources are **AmbientCG**,
**Poly Haven**, **Quaternius**, and **Kenney** (all CC0). See "V3 ideas".

---

## Fully offline (optional)

1. Download `three.min.js` (r128) from the CDN URL in `index.html`.
2. Save it as `js/lib/three.min.js`.
3. Point the Three.js `<script src>` at `js/lib/three.min.js`.

---

## Ideas for Version 4
- **Multiplayer** (1–4 players) via PeerJS/WebRTC or a small Colyseus server —
  the HUD already has a survivors panel + revive placeholder.
- Swap procedural assets for **downloaded GLB models + PBR textures** (needs a
  dev server / bundler like Vite).
- **Hiding mechanics** (lockers/under desks) so you can break a chase by hiding.
- A **sanity** meter that distorts the screen/audio the longer you're in the dark.
- Stairwells connecting multi-floor levels; elevator-repair puzzle.
- Save/load, a settings menu (sensitivity/volume), and a bestiary/lore log.
```
