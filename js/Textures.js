/* ============================================================
   Textures.js  (Version 2 — PBR)
   ------------------------------------------------------------
   In V1 we painted a single flat color texture per surface. V2
   generates a full PBR MATERIAL for each surface, entirely in
   code (still zero asset files, still works from file://):

       • ALBEDO    — the base color (what color the surface is)
       • NORMAL    — fake surface bumps so light catches relief
       • ROUGHNESS — which parts are shiny vs. matte

   The normal map is derived from a grayscale HEIGHT map using a
   Sobel filter (heightToNormal). This is why walls, carpet and
   wet tiles now react realistically to the flashlight instead of
   looking like flat cardboard.

   Public API:
       BR.Textures.material(kind, hex, opts)  -> THREE.MeshStandardMaterial
       BR.Textures.water(hex)                 -> plain map (poolroom water)
       BR.Textures.decal(kind)                -> transparent grime texture
   ============================================================ */

BR.Textures = (function () {

  const setCache = {};   // cached canvas SETS, keyed by "kind_hex"

  /* ---------- low-level canvas helpers ---------- */

  function makeCanvas(size) {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    return c;
  }

  function grain(ctx, size, amount) {
    const img = ctx.getImageData(0, 0, size, size);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (Math.random() - 0.5) * amount;
      d[i] += n; d[i + 1] += n; d[i + 2] += n;
    }
    ctx.putImageData(img, 0, 0);
  }

  function stains(ctx, size, count, color) {
    for (let i = 0; i < count; i++) {
      const x = Math.random() * size, y = Math.random() * size;
      const r = size * (0.05 + Math.random() * 0.18);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, color);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
  }

  /** A grayscale noise canvas used as a HEIGHT map. */
  function heightNoise(size, base, variance) {
    const c = makeCanvas(size);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "rgb(" + base + "," + base + "," + base + ")";
    ctx.fillRect(0, 0, size, size);
    grain(ctx, size, variance);
    return c;
  }

  /** Sobel filter: convert a height map into a tangent-space normal map. */
  function heightToNormal(heightCanvas, strength) {
    const w = heightCanvas.width, h = heightCanvas.height;
    const src = heightCanvas.getContext("2d").getImageData(0, 0, w, h).data;
    const out = makeCanvas(w);
    const octx = out.getContext("2d");
    const img = octx.createImageData(w, h);
    const d = img.data;
    const at = (x, y) => src[(((y + h) % h) * w + ((x + w) % w)) * 4]; // red = height
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = (at(x - 1, y) - at(x + 1, y)) / 255 * strength;
        const dy = (at(x, y - 1) - at(x, y + 1)) / 255 * strength;
        let nx = dx, ny = dy, nz = 1;
        const inv = 1 / Math.hypot(nx, ny, nz);
        nx *= inv; ny *= inv; nz *= inv;
        const i = (y * w + x) * 4;
        d[i] = (nx * 0.5 + 0.5) * 255;
        d[i + 1] = (ny * 0.5 + 0.5) * 255;
        d[i + 2] = (nz * 0.5 + 0.5) * 255;
        d[i + 3] = 255;
      }
    }
    octx.putImageData(img, 0, 0);
    return out;
  }

  /** A flat grayscale canvas used as a ROUGHNESS map (grey = target roughness). */
  function roughFlat(size, level, variance) {
    const c = makeCanvas(size);
    const ctx = c.getContext("2d");
    const v = Math.round(level * 255);
    ctx.fillStyle = "rgb(" + v + "," + v + "," + v + ")";
    ctx.fillRect(0, 0, size, size);
    if (variance) grain(ctx, size, variance);
    return c;
  }

  /* ---------- per-surface SET builders ----------
     Each returns { albedo, height, rough, metalness } canvases/scalars. */

  const builders = {
    wall(hex) {
      const size = 512, c = makeCanvas(size), ctx = c.getContext("2d");
      ctx.fillStyle = hex; ctx.fillRect(0, 0, size, size);
      for (let y = 0; y < size; y += 4) {           // faint wallpaper streaks
        ctx.fillStyle = "rgba(0,0,0," + (Math.random() * 0.04) + ")";
        ctx.fillRect(0, y, size, 2);
      }
      // Subtle, small-scale grime only — no big blobs (they made every wall
      // panel look identical). Broad damage comes from the shader macro pass.
      stains(ctx, size, 18, "rgba(60,45,10,0.09)");
      grain(ctx, size, 20);
      return { albedo: c, height: heightNoise(size, 128, 26), rough: roughFlat(size, 0.82, 20), metalness: 0 };
    },

    carpet(hex) {
      const size = 512, c = makeCanvas(size), ctx = c.getContext("2d");
      ctx.fillStyle = hex; ctx.fillRect(0, 0, size, size);
      grain(ctx, size, 34);
      // Fine, dense wear only. Large blotches are DELIBERATELY not baked in —
      // they used to repeat as huge squares. Broad variation now comes from the
      // shader's macro pass (applyWorldUV) at a non-repeating scale.
      stains(ctx, size, 46, "rgba(30,20,5,0.16)");
      stains(ctx, size, 18, "rgba(0,0,0,0.12)");
      return { albedo: c, height: heightNoise(size, 128, 48), rough: roughFlat(size, 0.96, 0), metalness: 0 };
    },

    ceiling(hex) {
      const size = 256, c = makeCanvas(size), ctx = c.getContext("2d");
      ctx.fillStyle = hex; ctx.fillRect(0, 0, size, size);
      ctx.strokeStyle = "rgba(0,0,0,0.30)"; ctx.lineWidth = 5;
      ctx.strokeRect(0, 0, size, size);
      ctx.fillStyle = "rgba(0,0,0,0.10)";
      for (let i = 0; i < 220; i++) ctx.fillRect(Math.random() * size, Math.random() * size, 2, 2);
      stains(ctx, size, 4, "rgba(40,35,10,0.14)");
      grain(ctx, size, 10);
      // Height: recessed seams (dark border = lower) for a real tile edge.
      const hc = makeCanvas(size), hx = hc.getContext("2d");
      hx.fillStyle = "rgb(150,150,150)"; hx.fillRect(0, 0, size, size);
      hx.strokeStyle = "rgb(60,60,60)"; hx.lineWidth = 8; hx.strokeRect(0, 0, size, size);
      grain(hx, size, 8);
      return { albedo: c, height: hc, rough: roughFlat(size, 0.85, 10), metalness: 0 };
    },

    tile(hex) {
      const size = 256, c = makeCanvas(size), ctx = c.getContext("2d");
      ctx.fillStyle = hex; ctx.fillRect(0, 0, size, size);
      const tiles = 4, step = size / tiles;
      ctx.strokeStyle = "rgba(0,0,0,0.22)"; ctx.lineWidth = 3;
      for (let i = 0; i <= tiles; i++) {
        ctx.beginPath(); ctx.moveTo(i * step, 0); ctx.lineTo(i * step, size); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i * step); ctx.lineTo(size, i * step); ctx.stroke();
      }
      stains(ctx, size, 4, "rgba(40,70,90,0.10)");
      grain(ctx, size, 8);
      // Height: grout grooves between glossy tiles.
      const hc = makeCanvas(size), hx = hc.getContext("2d");
      hx.fillStyle = "rgb(180,180,180)"; hx.fillRect(0, 0, size, size);
      hx.strokeStyle = "rgb(40,40,40)"; hx.lineWidth = 6;
      for (let i = 0; i <= tiles; i++) {
        hx.beginPath(); hx.moveTo(i * step, 0); hx.lineTo(i * step, size); hx.stroke();
        hx.beginPath(); hx.moveTo(0, i * step); hx.lineTo(size, i * step); hx.stroke();
      }
      return { albedo: c, height: hc, rough: roughFlat(size, 0.32, 12), metalness: 0 };
    },

    concrete(hex) {
      const size = 512, c = makeCanvas(size), ctx = c.getContext("2d");
      ctx.fillStyle = hex; ctx.fillRect(0, 0, size, size);
      stains(ctx, size, 24, "rgba(0,0,0,0.12)");
      stains(ctx, size, 12, "rgba(255,255,255,0.05)");
      grain(ctx, size, 26);
      // A couple of hairline cracks.
      ctx.strokeStyle = "rgba(0,0,0,0.25)"; ctx.lineWidth = 1;
      for (let k = 0; k < 3; k++) {
        ctx.beginPath(); let x = Math.random() * size, y = Math.random() * size; ctx.moveTo(x, y);
        for (let s = 0; s < 8; s++) { x += (Math.random() - 0.5) * 40; y += (Math.random() - 0.5) * 40; ctx.lineTo(x, y); }
        ctx.stroke();
      }
      return { albedo: c, height: heightNoise(size, 128, 34), rough: roughFlat(size, 0.9, 16), metalness: 0 };
    },

    metal(hex) {
      const size = 128, c = makeCanvas(size), ctx = c.getContext("2d");
      ctx.fillStyle = hex; ctx.fillRect(0, 0, size, size);
      for (let y = 0; y < size; y++) {              // brushed-metal streaks
        ctx.fillStyle = "rgba(255,255,255," + (Math.random() * 0.04) + ")";
        ctx.fillRect(0, y, size, 1);
      }
      stains(ctx, size, 5, "rgba(40,25,10,0.20)");  // rust
      return { albedo: c, height: heightNoise(size, 128, 10), rough: roughFlat(size, 0.4, 20), metalness: 0.85 };
    },
  };

  function getSet(kind, hex) {
    const key = kind + "_" + hex;
    if (setCache[key]) return setCache[key];
    const set = builders[kind](hex);
    set.normal = heightToNormal(set.height, kind === "carpet" ? 2.4 : 1.6);
    setCache[key] = set;
    return set;
  }

  /* ---------- texture + material factories ---------- */

  function tex(canvas, repeat, srgb) {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (repeat) t.repeat.set(repeat, repeat);
    // Anisotropy is capped by the current quality preset (SettingsManager).
    t.anisotropy = Math.min(BR.maxAnisotropy || 1, BR.qualityAnisotropy || BR.maxAnisotropy || 1);
    // Albedo is a COLOR (sRGB); normal/roughness are DATA (linear).
    t.encoding = srgb ? THREE.sRGBEncoding : THREE.LinearEncoding;
    return t;
  }

  return {
    /**
     * ============================================================
     * WORLD-SPACE (TRIPLANAR) UV MAPPING  — the anti-tiling fix
     * ------------------------------------------------------------
     * PROBLEM: every wall cell is its own box with its own 0..1 UVs, so
     * EVERY cube showed an identical copy of the wallpaper (you could count
     * the panels), and the floor's baked-in blotches repeated as big squares.
     *
     * FIX: ignore the mesh's UVs entirely and derive them from WORLD POSITION,
     * picking the projection plane from the face normal (a "hard" triplanar —
     * exact here because all our faces are axis-aligned). The texture then
     * flows continuously across every cube and mesh boundary: no per-cube
     * repeat, no seams at corners.
     *
     * Then we sample the SAME texture twice at very different scales and
     * multiply them (detail x macro). That produces broad, non-repeating
     * tonal variation instead of a visibly repeating blob pattern.
     *
     * This runs via onBeforeCompile, so we keep the full PBR lighting,
     * shadows and normal/roughness maps of MeshStandardMaterial.
     * ============================================================
     * @param {THREE.Material} material
     * @param {object} opts { scale, macroScale, macroStrength }
     *        scale: world-units -> UV (tile size = 1/scale)
     */
    applyWorldUV(material, opts) {
      opts = opts || {};
      const scale = (opts.scale || 0.4).toFixed(4);
      const macroScale = (opts.macroScale != null ? opts.macroScale : 0.137).toFixed(4);
      const macroStrength = (opts.macroStrength != null ? opts.macroStrength : 0.45).toFixed(3);

      material.onBeforeCompile = (shader) => {
        // --- VERTEX: overwrite vUv with a world-space, normal-picked UV.
        // Doing it here means map + normalMap + roughnessMap ALL inherit it.
        shader.vertexShader = shader.vertexShader.replace(
          "#include <uv_vertex>",
          `#include <uv_vertex>
          {
            vec3 brWN = normalize( mat3( modelMatrix ) * normal );
            vec4 brP = vec4( position, 1.0 );
            #ifdef USE_INSTANCING
              brP = instanceMatrix * brP;      // walls are an InstancedMesh
            #endif
            vec3 brWP = ( modelMatrix * brP ).xyz;
            vec3 an = abs( brWN );
            vec2 brUV;
            if ( an.y > 0.5 )      brUV = brWP.xz;   // floors / ceilings
            else if ( an.x > 0.5 ) brUV = brWP.zy;   // walls facing X
            else                   brUV = brWP.xy;   // walls facing Z
            vUv = brUV * ${scale};
          }`
        );

        // --- FRAGMENT: detail x macro de-tiling on the albedo.
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <map_fragment>",
          `#ifdef USE_MAP
            vec4 texelColor = texture2D( map, vUv );
            vec4 brMacro = texture2D( map, vUv * ${macroScale} );
            texelColor.rgb *= mix( vec3( 1.0 ), brMacro.rgb * 1.7, ${macroStrength} );
            texelColor = mapTexelToLinear( texelColor );
            diffuseColor *= texelColor;
          #endif`
        );
      };
      // Distinct cache key so Three doesn't reuse a non-triplanar program.
      material.customProgramCacheKey = () => "brWorldUV" + scale + macroScale + macroStrength;
      material.needsUpdate = true;
      return material;
    },

    /**
     * Build a ready-to-use PBR material for a surface.
     * @param {string} kind  wall|carpet|ceiling|tile|concrete|metal
     * @param {string} hex   base color, e.g. "#c6ad3f"
     * @param {object} opts  { repeat, roughness, metalness, normalScale }
     */
    material(kind, hex, opts) {
      opts = opts || {};
      const set = getSet(kind, hex);
      const repeat = opts.repeat || 1;
      const m = new THREE.MeshStandardMaterial({
        map: tex(set.albedo, repeat, true),
        normalMap: tex(set.normal, repeat, false),
        roughnessMap: tex(set.rough, repeat, false),
        // roughnessMap MULTIPLIES roughness, so keep this at 1 and let the map decide.
        roughness: opts.roughness != null ? opts.roughness : 1.0,
        metalness: opts.metalness != null ? opts.metalness : set.metalness,
        envMapIntensity: opts.envMapIntensity != null ? opts.envMapIntensity : 0.6,
      });
      const ns = opts.normalScale != null ? opts.normalScale : 1;
      m.normalScale = new THREE.Vector2(ns, ns);
      return m;
    },

    /** Simple animated-looking water map for the poolrooms surface. */
    water(hex) {
      const size = 256, c = makeCanvas(size), ctx = c.getContext("2d");
      ctx.fillStyle = hex; ctx.fillRect(0, 0, size, size);
      ctx.strokeStyle = "rgba(255,255,255,0.10)"; ctx.lineWidth = 2;
      for (let i = 0; i < 40; i++) {
        ctx.beginPath(); const y = Math.random() * size; ctx.moveTo(0, y);
        for (let x = 0; x <= size; x += 16) ctx.lineTo(x, y + Math.sin(x * 0.08 + i) * 6);
        ctx.stroke();
      }
      grain(ctx, size, 8);
      return tex(c, 3, true);
    },

    /**
     * A transparent grime/stain/leak texture for wall & floor DECALS.
     * @param {string} kind  stain|leak|dirt
     */
    decal(kind) {
      const size = 128, c = makeCanvas(size), ctx = c.getContext("2d");
      ctx.clearRect(0, 0, size, size);
      if (kind === "leak") {
        // A dark vertical water streak.
        const g = ctx.createLinearGradient(size / 2, 0, size / 2, size);
        g.addColorStop(0, "rgba(20,15,5,0.0)");
        g.addColorStop(0.15, "rgba(20,15,5,0.55)");
        g.addColorStop(1, "rgba(10,8,3,0.0)");
        ctx.fillStyle = g;
        ctx.fillRect(size * 0.4, 0, size * 0.2, size);
        stains(ctx, size, 4, "rgba(15,12,4,0.4)");
      } else if (kind === "dirt") {
        stains(ctx, size, 10, "rgba(25,18,8,0.4)");
      } else { // stain
        stains(ctx, size, 6, "rgba(30,20,6,0.5)");
        stains(ctx, size, 3, "rgba(0,0,0,0.4)");
      }
      const t = new THREE.CanvasTexture(c);
      t.encoding = THREE.sRGBEncoding;
      t.anisotropy = BR.maxAnisotropy || 1;
      return t;
    },
  };
})();
