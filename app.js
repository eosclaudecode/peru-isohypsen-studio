/* ==========================================================================
   PERU — 3D Isohypsen Cover Studio
   Interactive 3D terrain (real Peru elevation tiles) + vertically extruded
   3D text with seamless topographic intersections + print-ready SVG export.
   Zero external dependencies.
   ========================================================================== */

(() => {
  "use strict";

  // ------------------------------------------------------------------------
  // Constants & Presets
  // ------------------------------------------------------------------------
  const COVER_W = 297.0; // A4 Landscape single cover width (mm)
  const COVER_H = 210.0; // A4 Landscape height (mm)

  const PRESETS = {
    machu:     { name: "Machu Picchu",   lat: -13.1631, lon: -72.5450, zoom: 11.4 },
    huascaran: { name: "Huascarán",      lat: -9.1220,  lon: -77.6040, zoom: 10.7 },
    ausangate: { name: "Ausangate",      lat: -13.7880, lon: -71.2280, zoom: 11.0 },
    colca:     { name: "Colca Canyon",   lat: -15.6120, lon: -71.9080, zoom: 10.8 },
    cusco:     { name: "Heiliges Tal",   lat: -13.3300, lon: -72.0900, zoom: 10.9 },
    titicaca:  { name: "Titicacasee",    lat: -15.8400, lon: -69.9200, zoom: 9.6  },
  };

  const PALETTES = {
    sand:  { bg: "#F4EFE6", line: "#2E2C2A", accent: "#B35B3D" },
    night: { bg: "#1A1D21", line: "#D8CCB8", accent: "#C87D55" },
    terra: { bg: "#8E4A36", line: "#F4ECE1", accent: "#E6C29F" },
    mono:  { bg: "#FFFFFF", line: "#181818", accent: "#181818" },
  };

  const FONT_FAMILIES = {
    geometric: '"Futura", "Avenir Next", "Century Gothic", "Montserrat", sans-serif',
    grotesk:   '"Helvetica Neue", "SF Pro Display", Helvetica, Arial, sans-serif',
    serif:     '"Didot", "Bodoni 72", "Playfair Display", Georgia, serif',
    condensed: '"DIN Condensed", "Avenir Next Condensed", "Arial Narrow", sans-serif',
  };

  // ------------------------------------------------------------------------
  // Application State
  // ------------------------------------------------------------------------
  const state = {
    view: "split", // 'split' | '2d' | '3d'
    lat: PRESETS.machu.lat,
    lon: PRESETS.machu.lon,
    zoom: PRESETS.machu.zoom,
    terrainSmooth: 3,
    exag3d: 1.6,

    spineMm: 18,
    bleedMm: 15,
    showGuides: true,
    exportGuides: false,

    levels: 14,
    roundness: 55,
    strokeMm: 0.38,
    lineStyle: "smooth", // 'smooth' | 'terrace'
    terraPct: 15,
    colorBg: PALETTES.sand.bg,
    colorLine: PALETTES.sand.line,
    colorAccent: PALETTES.sand.accent,

    show3dContours: true,
    show3dGhost: true,

    activeSlot: "front",
    texts: {
      front: {
        enabled: true,
        text: "PERU",
        xMm: 478.5,
        yMm: 120.0,
        zPct: 60,
        blendMode: "cleancut", // 'cleancut' | 'union' | 'terrace' | 'additive' | 'overlay'
        showOutline: true,
        padMm: 0.8,
        sharpText: false,
        overlayStyle: "solid", // 'solid' | 'accent' | 'bg' | 'bg-outline' | 'outline'
        overlayOpacity: 100,
        blendPct: 14,
        slopeMm: 4.0,
        sizeMm: 44,
        trackMm: 12,
        font: "geometric",
        weight: "700",
      },
      back: {
        enabled: true,
        text: "2026",
        xMm: 163.5,
        yMm: 120.0,
        zPct: 54,
        blendMode: "cleancut",
        showOutline: true,
        padMm: 0.8,
        sharpText: false,
        overlayStyle: "solid",
        overlayOpacity: 100,
        blendPct: 14,
        slopeMm: 3.5,
        sizeMm: 34,
        trackMm: 9,
        font: "geometric",
        weight: "700",
      },
    },

    // 3D Camera
    camYaw: -0.42,
    camPitch: 0.72,
    camDist: 2.35,
  };

  function getTotalW() {
    return state.bleedMm * 2 + COVER_W * 2 + state.spineMm;
  }
  function getTotalH() {
    return state.bleedMm * 2 + COVER_H;
  }
  function getFrontCenterX() {
    return state.bleedMm + COVER_W + state.spineMm + COVER_W / 2;
  }
  function getBackCenterX() {
    return state.bleedMm + COVER_W / 2;
  }

  // ------------------------------------------------------------------------
  // Interactive Field Buffers (high-res crisp interactive grid)
  // ------------------------------------------------------------------------
  const GRID_W = 420;
  const GRID_H = 158;

  let terrainRaw = new Float32Array(GRID_W * GRID_H);
  let terrainNorm = new Float32Array(GRID_W * GRID_H);
  let terrainRounded = new Float32Array(GRID_W * GRID_H);
  let contourField = new Float32Array(GRID_W * GRID_H); // Terrain + non-cleancut texts (for 2D/SVG contours)
  let combinedField = new Float32Array(GRID_W * GRID_H); // Full 3D mesh heightfield (incl. crisp cleancut prism)
  let textMaskField = new Float32Array(GRID_W * GRID_H); // 0..1 indicator for 3D highlight
  let elevMin = 1500;
  let elevMax = 4500;
  let usingLiveTiles = false;
  let anyTileFailed = false;

  // Cached SDFs per slot at interactive grid resolution
  const sdfCache = {
    front: { key: "", data: null, bbox: null },
    back:  { key: "", data: null, bbox: null },
  };

  // ------------------------------------------------------------------------
  // Deterministic Fallback Andean Procedural Terrain (for offline/loading)
  // ------------------------------------------------------------------------
  const PERM = (() => {
    const p = new Uint8Array(512);
    const base = new Uint8Array(256);
    for (let i = 0; i < 256; i++) base[i] = i;
    let s = 1337;
    for (let i = 255; i > 0; i--) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      const j = s % (i + 1);
      const tmp = base[i];
      base[i] = base[j];
      base[j] = tmp;
    }
    for (let i = 0; i < 512; i++) p[i] = base[i & 255];
    return p;
  })();

  function fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
  function grad2(h, x, y) {
    const u = (h & 1) ? -x : x;
    const v = (h & 2) ? -y : y;
    return u + v;
  }
  function noise2(x, y) {
    const xi = Math.floor(x) & 255;
    const yi = Math.floor(y) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const u = fade(xf);
    const v = fade(yf);
    const aa = PERM[PERM[xi] + yi];
    const ab = PERM[PERM[xi] + yi + 1];
    const ba = PERM[PERM[xi + 1] + yi];
    const bb = PERM[PERM[xi + 1] + yi + 1];
    const x1 = grad2(aa, xf, yf) * (1 - u) + grad2(ba, xf - 1, yf) * u;
    const x2 = grad2(ab, xf, yf - 1) * (1 - u) + grad2(bb, xf - 1, yf - 1) * u;
    return x1 * (1 - v) + x2 * v;
  }
  function proceduralAndesMeters(lon, lat) {
    const x = lon * 8.5;
    const y = lat * 8.5;
    const wx = x + 0.65 * noise2(x * 0.45, y * 0.45);
    const wy = y + 0.65 * noise2(x * 0.45 + 9.2, y * 0.45 + 4.1);
    let ridge = 0;
    let amp = 1.0;
    let freq = 0.85;
    for (let o = 0; o < 4; o++) {
      const n = 1.0 - Math.abs(noise2(wx * freq, wy * freq));
      ridge += n * n * amp;
      amp *= 0.48;
      freq *= 2.08;
    }
    return 1900 + ridge * 1750;
  }

  // ------------------------------------------------------------------------
  // Real Peru Elevation Tile Fetcher (AWS Open Data Mapzen Terrarium)
  // ------------------------------------------------------------------------
  const TILE_SIZE = 256;
  const tileCache = new Map(); // key -> { status: 'loading'|'ok'|'err', data: Float32Array }
  let pendingTileFetches = 0;

  function lonToTileX(lon, z) {
    return ((lon + 180) / 360) * Math.pow(2, z);
  }
  function latToTileY(lat, z) {
    const rad = (lat * Math.PI) / 180;
    return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, z);
  }
  function tileXToLon(tx, z) {
    return (tx / Math.pow(2, z)) * 360 - 180;
  }
  function tileYToLat(ty, z) {
    const n = Math.PI - (2 * Math.PI * ty) / Math.pow(2, z);
    return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  }

  const tileDecodeCanvas = document.createElement("canvas");
  tileDecodeCanvas.width = TILE_SIZE;
  tileDecodeCanvas.height = TILE_SIZE;
  const tileDecodeCtx = tileDecodeCanvas.getContext("2d", { willReadFrequently: true });

  function requestElevationTile(z, tx, ty) {
    const maxT = Math.pow(2, z);
    const wrappedX = ((tx % maxT) + maxT) % maxT;
    if (ty < 0 || ty >= maxT) return null;
    const key = `${z}/${wrappedX}/${ty}`;
    const existing = tileCache.get(key);
    if (existing) return existing;

    const entry = { status: "loading", data: null };
    tileCache.set(key, entry);
    pendingTileFetches++;
    updateStatusBadge();

    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        tileDecodeCtx.clearRect(0, 0, TILE_SIZE, TILE_SIZE);
        tileDecodeCtx.drawImage(img, 0, 0, TILE_SIZE, TILE_SIZE);
        const rgba = tileDecodeCtx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
        const elev = new Float32Array(TILE_SIZE * TILE_SIZE);
        for (let i = 0, j = 0; i < elev.length; i++, j += 4) {
          elev[i] = rgba[j] * 256 + rgba[j + 1] + rgba[j + 2] / 256 - 32768;
        }
        entry.data = elev;
        entry.status = "ok";
        usingLiveTiles = true;
      } catch (err) {
        entry.status = "err";
        anyTileFailed = true;
      }
      pendingTileFetches = Math.max(0, pendingTileFetches - 1);
      updateStatusBadge();
      scheduleFullRecompute();
    };
    img.onerror = () => {
      entry.status = "err";
      anyTileFailed = true;
      pendingTileFetches = Math.max(0, pendingTileFetches - 1);
      updateStatusBadge();
      scheduleFullRecompute();
    };
    img.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${wrappedX}/${ty}.png`;
    return entry;
  }

  function sampleTileElevation(z, fx, fy) {
    const maxT = Math.pow(2, z);
    const tx = Math.floor(fx);
    const ty = Math.floor(fy);
    const entry = requestElevationTile(z, tx, ty);
    if (entry && entry.status === "ok" && entry.data) {
      const px = Math.min(TILE_SIZE - 1, Math.max(0, (fx - tx) * (TILE_SIZE - 1)));
      const py = Math.min(TILE_SIZE - 1, Math.max(0, (fy - ty) * (TILE_SIZE - 1)));
      const x0 = Math.floor(px), y0 = Math.floor(py);
      const x1 = Math.min(TILE_SIZE - 1, x0 + 1), y1 = Math.min(TILE_SIZE - 1, y0 + 1);
      const dx = px - x0, dy = py - y0;
      const d = entry.data;
      const v00 = d[y0 * TILE_SIZE + x0];
      const v10 = d[y0 * TILE_SIZE + x1];
      const v01 = d[y1 * TILE_SIZE + x0];
      const v11 = d[y1 * TILE_SIZE + x1];
      return (v00 * (1 - dx) + v10 * dx) * (1 - dy) + (v01 * (1 - dx) + v11 * dx) * dy;
    }
    // Fallback to lower zoom cached tile if available
    for (let tz = z - 1; tz >= 6; tz--) {
      const scale = Math.pow(2, tz - z);
      const sfx = fx * scale;
      const sfy = fy * scale;
      const stx = Math.floor(sfx);
      const sty = Math.floor(sfy);
      const smax = Math.pow(2, tz);
      const key = `${tz}/${((stx % smax) + smax) % smax}/${sty}`;
      const fallback = tileCache.get(key);
      if (fallback && fallback.status === "ok" && fallback.data) {
        const px = Math.min(TILE_SIZE - 1, Math.max(0, Math.floor((sfx - stx) * TILE_SIZE)));
        const py = Math.min(TILE_SIZE - 1, Math.max(0, Math.floor((sfy - sty) * TILE_SIZE)));
        return fallback.data[py * TILE_SIZE + px];
      }
    }
    return null;
  }

  function sampleTerrainGrid(outArr, w, h, smoothPasses) {
    const tileZ = Math.max(6, Math.min(12, Math.round(state.zoom)));
    const cx = lonToTileX(state.lon, tileZ);
    const cy = latToTileY(state.lat, tileZ);

    // Viewport span in tile coordinates matching exact cover aspect ratio
    const totalW = getTotalW();
    const totalH = getTotalH();
    const aspect = totalW / totalH;
    const zoomScale = Math.pow(2, tileZ - state.zoom);
    const spanX = 2.2 * zoomScale;
    const spanY = spanX / aspect;

    const x0 = cx - spanX / 2;
    const y0 = cy - spanY / 2;

    let liveHits = 0;
    for (let j = 0; j < h; j++) {
      const fy = y0 + (j / (h - 1)) * spanY;
      for (let i = 0; i < w; i++) {
        const fx = x0 + (i / (w - 1)) * spanX;
        const val = sampleTileElevation(tileZ, fx, fy);
        if (val !== null) {
          outArr[j * w + i] = val;
          liveHits++;
        } else {
          outArr[j * w + i] = proceduralAndesMeters(tileXToLon(fx, tileZ), tileYToLat(fy, tileZ));
        }
      }
    }

    if (liveHits > w * h * 0.5) usingLiveTiles = true;

    // Fast separable box blur for clean minimalist cartographic terrain smoothing
    if (smoothPasses > 0) {
      const tmp = new Float32Array(w * h);
      const radius = Math.max(1, Math.round(w / 140));
      for (let p = 0; p < smoothPasses; p++) {
        // Horizontal
        for (let j = 0; j < h; j++) {
          const row = j * w;
          for (let i = 0; i < w; i++) {
            let sum = 0, cnt = 0;
            const i0 = Math.max(0, i - radius);
            const i1 = Math.min(w - 1, i + radius);
            for (let k = i0; k <= i1; k++) { sum += outArr[row + k]; cnt++; }
            tmp[row + i] = sum / cnt;
          }
        }
        // Vertical
        for (let j = 0; j < h; j++) {
          const j0 = Math.max(0, j - radius);
          const j1 = Math.min(h - 1, j + radius);
          for (let i = 0; i < w; i++) {
            let sum = 0, cnt = 0;
            for (let k = j0; k <= j1; k++) { sum += tmp[k * w + i]; cnt++; }
            outArr[j * w + i] = sum / cnt;
          }
        }
      }
    }

    let mn = Infinity, mx = -Infinity;
    for (let i = 0; i < outArr.length; i++) {
      const v = outArr[i];
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    if (mx - mn < 10) mx = mn + 100;
    return { min: mn, max: mx };
  }

  // ------------------------------------------------------------------------
  // Exact 2D Euclidean Distance Transform (Felzenszwalb & Huttenlocher, O(W*H))
  // Builds an exact Signed Distance Field (SDF) for ANY font & text string!
  // ------------------------------------------------------------------------
  const INF = 1e15;

  function edt1d(f, n, d, v, z) {
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      const dq = q - v[k];
      d[q] = dq * dq + f[v[k]];
    }
  }

  function computeEDT2D(binaryInside, w, h, wantInsideDist) {
    const out = new Float32Array(w * h);
    const maxDim = Math.max(w, h);
    const f = new Float32Array(maxDim);
    const d = new Float32Array(maxDim);
    const v = new Int32Array(maxDim);
    const z = new Float32Array(maxDim + 1);

    // Transform along columns
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) {
        const inside = binaryInside[y * w + x] === 1;
        f[y] = (wantInsideDist ? !inside : inside) ? 0.0 : INF;
      }
      edt1d(f, h, d, v, z);
      for (let y = 0; y < h; y++) out[y * w + x] = d[y];
    }
    // Transform along rows
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) f[x] = out[row + x];
      edt1d(f, w, d, v, z);
      for (let x = 0; x < w; x++) out[row + x] = Math.sqrt(d[x]);
    }
    return out;
  }

  const textOffCanvas = document.createElement("canvas");
  const textOffCtx = textOffCanvas.getContext("2d", { willReadFrequently: true });

  function buildTextSDF(slotCfg, w, h) {
    const totalW = getTotalW();
    const totalH = getTotalH();
    const txt = (slotCfg.text || "").trim();
    if (!slotCfg.enabled || !txt) {
      return { sdfMm: null, bboxMm: null };
    }

    // 4 px/mm supersampled local SDF eliminates staircase wobbles on thin strokes & counters!
    const pxPerMm = 4.0;
    const fontSizePx = slotCfg.sizeMm * pxPerMm;
    const trackPx = slotCfg.trackMm * pxPerMm;
    const fontStr = `${slotCfg.weight} ${fontSizePx}px ${FONT_FAMILIES[slotCfg.font] || FONT_FAMILIES.geometric}`;

    textOffCtx.font = fontStr;
    const chars = Array.from(txt);
    const widths = chars.map((c) => textOffCtx.measureText(c).width);
    const totalTextPx = widths.reduce((a, b) => a + b, 0) + Math.max(0, chars.length - 1) * trackPx;

    const halfWMm = (totalTextPx / pxPerMm) * 0.5 + 4;
    const halfHMm = slotCfg.sizeMm * 0.54 + 4;
    const bboxMm = {
      x0: slotCfg.xMm - halfWMm,
      y0: slotCfg.yMm - halfHMm,
      x1: slotCfg.xMm + halfWMm,
      y1: slotCfg.yMm + halfHMm,
    };

    // Tight padded local box (28 mm margin covers max slope & blend cleanly)
    const padMm = 28.0;
    const lx0 = Math.max(0, Math.floor(bboxMm.x0 - padMm));
    const ly0 = Math.max(0, Math.floor(bboxMm.y0 - padMm));
    const lx1 = Math.min(totalW, Math.ceil(bboxMm.x1 + padMm));
    const ly1 = Math.min(totalH, Math.ceil(bboxMm.y1 + padMm));
    const lw = Math.max(8, Math.round((lx1 - lx0) * pxPerMm));
    const lh = Math.max(8, Math.round((ly1 - ly0) * pxPerMm));

    textOffCanvas.width = lw;
    textOffCanvas.height = lh;
    textOffCtx.clearRect(0, 0, lw, lh);
    textOffCtx.fillStyle = "#ffffff";
    textOffCtx.textBaseline = "middle";
    textOffCtx.textAlign = "left";
    textOffCtx.font = fontStr;

    const cxLocalPx = (slotCfg.xMm - lx0) * pxPerMm;
    const cyLocalPx = (slotCfg.yMm - ly0) * pxPerMm;
    let cursorX = cxLocalPx - totalTextPx / 2;
    for (let i = 0; i < chars.length; i++) {
      textOffCtx.fillText(chars[i], cursorX, cyLocalPx);
      cursorX += widths[i] + trackPx;
    }

    const imgData = textOffCtx.getImageData(0, 0, lw, lh).data;
    const mask = new Uint8Array(lw * lh);
    let anyPixel = false;
    for (let i = 0, j = 3; i < mask.length; i++, j += 4) {
      if (imgData[j] >= 128) {
        mask[i] = 1;
        anyPixel = true;
      }
    }

    if (!anyPixel) return { sdfMm: null, bboxMm };

    // Exact unit-gradient Signed Distance Field (half-pixel offset removes edge bias!)
    const dOut = computeEDT2D(mask, lw, lh, false);
    const dIn = computeEDT2D(mask, lw, lh, true);
    const localSdfMm = new Float32Array(lw * lh);
    for (let i = 0; i < localSdfMm.length; i++) {
      const sdPx = mask[i] ? -(dIn[i] - 0.5) : (dOut[i] - 0.5);
      localSdfMm[i] = sdPx / pxPerMm;
    }

    // Resample supersampled local SDF cleanly onto target (w x h) grid via bilinear interpolation
    const sdfMm = new Float32Array(w * h);
    sdfMm.fill(100.0);
    const dxMm = totalW / (w - 1);
    const dyMm = totalH / (h - 1);

    const iMin = Math.max(0, Math.floor(lx0 / dxMm));
    const iMax = Math.min(w - 1, Math.ceil(lx1 / dxMm));
    const jMin = Math.max(0, Math.floor(ly0 / dyMm));
    const jMax = Math.min(h - 1, Math.ceil(ly1 / dyMm));

    for (let j = jMin; j <= jMax; j++) {
      const yMm = j * dyMm;
      const fy = (yMm - ly0) * pxPerMm - 0.5;
      if (fy < 0 || fy > lh - 1) continue;
      const y0 = Math.floor(fy);
      const y1 = Math.min(lh - 1, y0 + 1);
      const wy = fy - y0;
      const row0 = y0 * lw;
      const row1 = y1 * lw;
      const outRow = j * w;

      for (let i = iMin; i <= iMax; i++) {
        const xMm = i * dxMm;
        const fx = (xMm - lx0) * pxPerMm - 0.5;
        if (fx < 0 || fx > lw - 1) continue;
        const x0 = Math.floor(fx);
        const x1 = Math.min(lw - 1, x0 + 1);
        const wx = fx - x0;
        const v00 = localSdfMm[row0 + x0];
        const v10 = localSdfMm[row0 + x1];
        const v01 = localSdfMm[row1 + x0];
        const v11 = localSdfMm[row1 + x1];
        sdfMm[outRow + i] = (v00 * (1 - wx) + v10 * wx) * (1 - wy) + (v01 * (1 - wx) + v11 * wx) * wy;
      }
    }

    return { sdfMm, bboxMm };
  }

  function getCachedSlotSDF(slotName) {
    const s = state.texts[slotName];
    const key = `${s.enabled}|${s.text}|${s.xMm.toFixed(1)}|${s.yMm.toFixed(1)}|${s.sizeMm}|${s.trackMm}|${s.font}|${s.weight}|${state.spineMm}|${state.bleedMm}`;
    if (sdfCache[slotName].key !== key) {
      const res = buildTextSDF(s, GRID_W, GRID_H);
      sdfCache[slotName] = { key, data: res.sdfMm, bbox: res.bboxMm };
    }
    return sdfCache[slotName];
  }

  // ------------------------------------------------------------------------
  // Continuous O(W*H) Separable Gaussian Heightfield Rounding (Zero Crossings!)
  // Smoothing the scalar terrain heightfield BEFORE Marching Squares makes
  // contour crossings mathematically impossible and keeps typography crisp.
  // ------------------------------------------------------------------------
  function boxBlurPass(src, dst, tmp, w, h, radius) {
    if (radius <= 0) {
      dst.set(src);
      return;
    }
    // Horizontal sliding sum
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = 0;
      for (let x = -radius; x <= radius; x++) {
        sum += src[row + Math.max(0, Math.min(w - 1, x))];
      }
      const denom = 2 * radius + 1;
      for (let x = 0; x < w; x++) {
        tmp[row + x] = sum / denom;
        const addIdx = Math.min(w - 1, x + radius + 1);
        const remIdx = Math.max(0, x - radius);
        sum += src[row + addIdx] - src[row + remIdx];
      }
    }
    // Vertical sliding sum
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let y = -radius; y <= radius; y++) {
        sum += tmp[Math.max(0, Math.min(h - 1, y)) * w + x];
      }
      const denom = 2 * radius + 1;
      for (let y = 0; y < h; y++) {
        dst[y * w + x] = sum / denom;
        const addIdx = Math.min(h - 1, y + radius + 1);
        const remIdx = Math.max(0, y - radius);
        sum += tmp[addIdx * w + x] - tmp[remIdx * w + x];
      }
    }
  }

  function applyContinuousTerrainRoundness(src, out, w, h, roundnessPct) {
    const r = Math.max(0, Math.min(1, roundnessPct / 100.0));
    if (r <= 0.005) {
      out.set(src);
      return;
    }
    // Scale smoothing radius cleanly to grid resolution so live & SVG export match 1:1
    const maxRadius = 8.5 * (w / 420.0);
    const exactRad = r * r * maxRadius;
    const radLo = Math.floor(exactRad);
    const radHi = radLo + 1;
    const frac = exactRad - radLo;

    const tmp = new Float32Array(w * h);
    const bufLo = new Float32Array(w * h);
    const bufHi = new Float32Array(w * h);

    // 3-pass box blur closely approximates an exact isotropic Gaussian kernel
    bufLo.set(src);
    if (radLo > 0) {
      for (let p = 0; p < 3; p++) boxBlurPass(bufLo, bufLo, tmp, w, h, radLo);
    }
    bufHi.set(src);
    for (let p = 0; p < 3; p++) boxBlurPass(bufHi, bufHi, tmp, w, h, radHi);

    const inv = 1.0 - frac;
    for (let i = 0; i < w * h; i++) {
      out[i] = bufLo[i] * inv + bufHi[i] * frac;
    }
  }

  // ------------------------------------------------------------------------
  // Combine 3D Peruvian Terrain + Vertically Extruded 3D Text Fields
  // Produces both `outContour` (terrain + flowing modes) and `outMesh3D`
  // (also includes crisp 3D vertical prism for `cleancut` slots in WebGL!).
  // ------------------------------------------------------------------------
  function smoothMax(a, b, k) {
    if (k <= 0.0005) return Math.max(a, b);
    const h = Math.max(k - Math.abs(a - b), 0.0);
    return Math.max(a, b) + (h * h) / (4.0 * k);
  }

  function smoothstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  }

  function combineTerrainAndTexts(roundedTerrain, w, h, sdfFront, sdfBack, outContour, outMesh3D, outMask) {
    outContour.set(roundedTerrain);
    if (outMesh3D) outMesh3D.set(roundedTerrain);
    if (outMask) outMask.fill(0);

    const slots = [
      { cfg: state.texts.front, sdf: sdfFront },
      { cfg: state.texts.back,  sdf: sdfBack  },
    ];

    for (const { cfg, sdf } of slots) {
      if (!cfg.enabled || !sdf) continue;

      const zTarget = cfg.zPct / 100.0;
      const kBlend = cfg.blendPct / 100.0;
      const slopeMm = Math.max(0.4, cfg.slopeMm);
      const mode = cfg.blendMode;

      // Overlay mode leaves the 3D terrain completely pure and untouched
      if (mode === "overlay") continue;

      for (let i = 0; i < w * h; i++) {
        const d = sdf[i]; // mm (negative inside letter, 0 at edge, positive outside)

        if (mode === "cleancut") {
          // Smooth topographic transition strictly on outer flank -> flat wave-free letter top!
          const base = outContour[i];
          const wBlend = cfg.blendPct / 45.0;
          const hApron = d <= 0 ? zTarget : zTarget - d / slopeMm;
          const kOuter = Math.max(0.02, kBlend) * smoothstep(-0.8, 2.2, d);

          if (wBlend > 0.001 && hApron > base - Math.max(0.02, kBlend) - 0.02) {
            const raised = smoothMax(base, hApron, kOuter);
            outContour[i] = base + wBlend * (raised - base);
          }

          // 3D WebGL mesh shows crisp flat-topped 3D extruded prism + smooth surrounding apron
          if (outMesh3D) {
            const base3d = outMesh3D[i];
            const hSharp = d <= 0 ? zTarget : zTarget - d / Math.max(1.1, slopeMm * wBlend);
            const raised3d = wBlend > 0.001
              ? smoothMax(base3d, hApron, kOuter)
              : Math.max(base3d, hSharp);
            const final3d = d <= 0
              ? Math.max(raised3d, zTarget)
              : (wBlend > 0.001 ? base3d + wBlend * (raised3d - base3d) : Math.max(base3d, hSharp));
            if (final3d > base3d) {
              outMesh3D[i] = final3d;
              if (outMask && d <= 0.6) outMask[i] = 1.0;
            }
          }
          continue;
        }

        const base = outContour[i];
        let next = base;

        if (mode === "union") {
          // True 3D vertically extruded solid: smooth fillet on outer flank (d > 0),
          // flat & ripple-free letter top plateau inside (d <= 0 -> kOuter fades to 0)!
          const hPrism = d <= 0 ? zTarget : zTarget - d / slopeMm;
          const kOuter = kBlend * smoothstep(-0.8, 2.2, d);
          if (hPrism > base - kBlend - 0.02) {
            next = smoothMax(base, hPrism, kOuter);
            if (outMask && next > base + 0.004) {
              outMask[i] = Math.max(outMask[i], Math.min(1, (next - base) * 14));
            }
          }
        } else if (mode === "terrace") {
          // Architectural horizontal terrace carved/built to exact height Z
          const width = slopeMm + kBlend * 18.0;
          if (d < width) {
            const wgt = 1.0 - smoothstep(-0.6, width, d);
            next = base * (1.0 - wgt) + zTarget * wgt;
            if (outMask && wgt > 0.05) {
              outMask[i] = Math.max(outMask[i], wgt);
            }
          }
        } else {
          // Additive relief following terrain slope
          const width = slopeMm * 1.4 + kBlend * 14.0;
          if (d < width) {
            const wgt = 1.0 - smoothstep(-0.4, width, d);
            const lift = 0.08 + zTarget * 0.48;
            next = base + lift * wgt;
            if (outMask && wgt > 0.05) {
              outMask[i] = Math.max(outMask[i], wgt);
            }
          }
        }

        outContour[i] = next;
        if (outMesh3D) outMesh3D[i] = next;
      }
    }
  }

  // ------------------------------------------------------------------------
  // Marching Squares Contour Extraction (Fast Canvas & Clean SVG Chaining)
  // ------------------------------------------------------------------------
  function extractSegmentsForLevel(field, w, h, level, totalW, totalH) {
    const segs = [];
    const dx = totalW / (w - 1);
    const dy = totalH / (h - 1);

    function lerp(v0, v1, p0, p1) {
      const dv = v1 - v0;
      if (Math.abs(dv) < 1e-9) return 0.5 * (p0 + p1);
      const t = Math.max(0, Math.min(1, (level - v0) / dv));
      return p0 + t * (p1 - p0);
    }

    for (let j = 0; j < h - 1; j++) {
      const y0 = j * dy;
      const y1 = (j + 1) * dy;
      const row0 = j * w;
      const row1 = (j + 1) * w;

      for (let i = 0; i < w - 1; i++) {
        const v00 = field[row0 + i];
        const v10 = field[row0 + i + 1];
        const v11 = field[row1 + i + 1];
        const v01 = field[row1 + i];

        let idx = 0;
        if (v00 >= level) idx |= 1;
        if (v10 >= level) idx |= 2;
        if (v11 >= level) idx |= 4;
        if (v01 >= level) idx |= 8;
        if (idx === 0 || idx === 15) continue;

        const x0 = i * dx;
        const x1 = (i + 1) * dx;
        let p0x, p0y, p1x, p1y, p2x, p2y, p3x, p3y;
        const e0 = (idx & 1) !== ((idx >> 1) & 1);
        const e1 = ((idx >> 1) & 1) !== ((idx >> 2) & 1);
        const e2 = ((idx >> 2) & 1) !== ((idx >> 3) & 1);
        const e3 = ((idx >> 3) & 1) !== (idx & 1);

        if (e0) { p0x = lerp(v00, v10, x0, x1); p0y = y0; }
        if (e1) { p1x = x1; p1y = lerp(v10, v11, y0, y1); }
        if (e2) { p2x = lerp(v01, v11, x0, x1); p2y = y1; }
        if (e3) { p3x = x0; p3y = lerp(v00, v01, y0, y1); }

        if (idx === 5) {
          const vc = 0.25 * (v00 + v10 + v11 + v01);
          if (vc >= level) {
            segs.push(p0x, p0y, p1x, p1y, p2x, p2y, p3x, p3y);
          } else {
            segs.push(p0x, p0y, p3x, p3y, p1x, p1y, p2x, p2y);
          }
        } else if (idx === 10) {
          const vc = 0.25 * (v00 + v10 + v11 + v01);
          if (vc >= level) {
            segs.push(p0x, p0y, p3x, p3y, p1x, p1y, p2x, p2y);
          } else {
            segs.push(p0x, p0y, p1x, p1y, p2x, p2y, p3x, p3y);
          }
        } else {
          const pts = [];
          if (e0) pts.push(p0x, p0y);
          if (e1) pts.push(p1x, p1y);
          if (e2) pts.push(p2x, p2y);
          if (e3) pts.push(p3x, p3y);
          if (pts.length === 4) {
            segs.push(pts[0], pts[1], pts[2], pts[3]);
          }
        }
      }
    }
    return segs;
  }

  function chainSegments(flatSegs, tol = 0.05) {
    const nSegs = flatSegs.length / 4;
    const adj = new Map();
    const key = (x, y) => `${Math.round(x / tol)},${Math.round(y / tol)}`;

    for (let s = 0; s < nSegs; s++) {
      const x0 = flatSegs[s * 4];
      const y0 = flatSegs[s * 4 + 1];
      const x1 = flatSegs[s * 4 + 2];
      const y1 = flatSegs[s * 4 + 3];
      const k0 = key(x0, y0);
      const k1 = key(x1, y1);
      if (k0 === k1) continue;
      if (!adj.has(k0)) adj.set(k0, []);
      if (!adj.has(k1)) adj.set(k1, []);
      adj.get(k0).push({ s, p0: [x0, y0], p1: [x1, y1], k1 });
      adj.get(k1).push({ s, p0: [x1, y1], p1: [x0, y0], k1: k0 });
    }

    const used = new Uint8Array(nSegs);
    const polys = [];
    const keys = [];
    for (const [k, list] of adj.entries()) if (list.length === 1) keys.push(k);
    for (const k of adj.keys()) keys.push(k);

    for (const sk of keys) {
      const edges = adj.get(sk);
      if (!edges) continue;
      for (const e of edges) {
        if (used[e.s]) continue;
        used[e.s] = 1;
        const pts = [e.p0, e.p1];
        let ck = e.k1;
        while (true) {
          const list = adj.get(ck);
          let found = false;
          if (list) {
            for (const nxt of list) {
              if (!used[nxt.s]) {
                used[nxt.s] = 1;
                pts.push(nxt.p1);
                ck = nxt.k1;
                found = true;
                break;
              }
            }
          }
          if (!found) break;
        }
        const closed = pts.length >= 4 && key(pts[0][0], pts[0][1]) === key(pts[pts.length - 1][0], pts[pts.length - 1][1]);
        if (closed) pts.pop();
        polys.push({ pts, closed });
      }
    }
    return polys;
  }

  function rdpSimplify(pts, eps) {
    if (pts.length < 3) return pts;
    const keep = new Uint8Array(pts.length);
    keep[0] = 1;
    keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [s, e] = stack.pop();
      const ax = pts[s][0], ay = pts[s][1];
      const bx = pts[e][0], by = pts[e][1];
      const dx = bx - ax, dy = by - ay;
      const len = Math.hypot(dx, dy);
      let maxD = 0, idx = s;
      for (let i = s + 1; i < e; i++) {
        const px = pts[i][0], py = pts[i][1];
        const d = len < 1e-9
          ? Math.hypot(px - ax, py - ay)
          : Math.abs(dy * px - dx * py + bx * ay - by * ax) / len;
        if (d > maxD) { maxD = d; idx = i; }
      }
      if (maxD > eps) {
        keep[idx] = 1;
        stack.push([s, idx], [idx, e]);
      }
    }
    const out = [];
    for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i]);
    return out;
  }

  function chaikinSmooth(pts, closed, iterations = 2) {
    let cur = pts;
    for (let it = 0; it < iterations; it++) {
      const n = cur.length;
      if (n < 3) break;
      const next = [];
      if (closed) {
        for (let i = 0; i < n; i++) {
          const p0 = cur[i], p1 = cur[(i + 1) % n];
          next.push([0.75 * p0[0] + 0.25 * p1[0], 0.75 * p0[1] + 0.25 * p1[1]]);
          next.push([0.25 * p0[0] + 0.75 * p1[0], 0.25 * p0[1] + 0.75 * p1[1]]);
        }
      } else {
        next.push(cur[0]);
        for (let i = 0; i < n - 1; i++) {
          const p0 = cur[i], p1 = cur[i + 1];
          next.push([0.75 * p0[0] + 0.25 * p1[0], 0.75 * p0[1] + 0.25 * p1[1]]);
          next.push([0.25 * p0[0] + 0.75 * p1[0], 0.25 * p0[1] + 0.75 * p1[1]]);
        }
        next.push(cur[n - 1]);
      }
      cur = next;
    }
    return cur;
  }

  // ------------------------------------------------------------------------
  // Zero-Crossing-Safe Contour Processing & Exact 3D-Occlusion Clipping
  // ------------------------------------------------------------------------
  function sampleGridMm(arr, w, h, xMm, yMm, totalW, totalH) {
    const u = Math.max(0, Math.min(1, xMm / totalW));
    const v = Math.max(0, Math.min(1, yMm / totalH));
    const fx = u * (w - 1);
    const fy = v * (h - 1);
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    const dx = fx - x0, dy = fy - y0;
    const v00 = arr[y0 * w + x0], v10 = arr[y0 * w + x1];
    const v01 = arr[y1 * w + x0], v11 = arr[y1 * w + x1];
    return (v00 * (1 - dx) + v10 * dx) * (1 - dy) + (v01 * (1 - dx) + v11 * dx) * dy;
  }

  /**
   * Clips a flat segment array [x0,y0,x1,y1,...] keeping only portions where:
   *   keepAbove === true  -> field(x,y) >= threshold
   *   keepAbove === false -> field(x,y) <= threshold
   * Exact linear interpolation at boundary ensures sub-millimeter precision!
   */
  function clipSegmentsAgainstField(segs, fieldArr, w, h, totalW, totalH, threshold, keepAbove) {
    const out = [];
    const sign = keepAbove ? 1 : -1;
    for (let k = 0; k < segs.length; k += 4) {
      const x0 = segs[k], y0 = segs[k + 1];
      const x1 = segs[k + 2], y1 = segs[k + 3];
      const d0 = (sampleGridMm(fieldArr, w, h, x0, y0, totalW, totalH) - threshold) * sign;
      const d1 = (sampleGridMm(fieldArr, w, h, x1, y1, totalW, totalH) - threshold) * sign;

      if (d0 >= 0 && d1 >= 0) {
        out.push(x0, y0, x1, y1);
      } else if (d0 < 0 && d1 < 0) {
        continue;
      } else {
        const denom = d0 - d1;
        const t = Math.abs(denom) > 1e-9 ? Math.max(0, Math.min(1, d0 / denom)) : 0.5;
        const ix = x0 + t * (x1 - x0);
        const iy = y0 + t * (y1 - y0);
        if (d0 >= 0) {
          out.push(x0, y0, ix, iy);
        } else {
          out.push(ix, iy, x1, y1);
        }
      }
    }
    return out;
  }

  function processContourPolyline(pts, closed, isTerrace) {
    // Because roundness is applied to the scalar heightfield BEFORE Marching Squares,
    // we never shrink or warp polylines across neighbors -> ZERO contour crossings!
    if (isTerrace) {
      return { pts: rdpSimplify(pts, 0.85), closed, useBezier: false };
    }
    const clean = rdpSimplify(pts, 0.06);
    return { pts: clean, closed, useBezier: true };
  }

  function traceCatmullRomCanvas(ctx, pts, closed, ox, oy, scale) {
    const n = pts.length;
    if (n < 2) return;
    ctx.moveTo(ox + pts[0][0] * scale, oy + pts[0][1] * scale);
    if (n === 2) {
      ctx.lineTo(ox + pts[1][0] * scale, oy + pts[1][1] * scale);
      return;
    }
    const count = closed ? n : n - 1;
    // Gentle low-tension cubic handles (1/8) prevent overshoot & crossings on tight bends
    for (let i = 0; i < count; i++) {
      const p0 = closed ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = closed ? pts[(i + 1) % n] : pts[i + 1];
      const p3 = closed ? pts[(i + 2) % n] : pts[Math.min(n - 1, i + 2)];
      const c1x = p1[0] + (p2[0] - p0[0]) / 8;
      const c1y = p1[1] + (p2[1] - p0[1]) / 8;
      const c2x = p2[0] - (p3[0] - p1[0]) / 8;
      const c2y = p2[1] - (p3[1] - p1[1]) / 8;
      ctx.bezierCurveTo(
        ox + c1x * scale, oy + c1y * scale,
        ox + c2x * scale, oy + c2y * scale,
        ox + p2[0] * scale, oy + p2[1] * scale
      );
    }
    if (closed) ctx.closePath();
  }

  function buildAllContoursForField(cField, baseTerrain, sdfFront, sdfBack, w, h, totalW, totalH) {
    const levels = computeContourLevels();
    const useTerrace = state.lineStyle === "terrace";
    const built = [];

    const allSlots = [
      { cfg: state.texts.front, sdf: sdfFront },
      { cfg: state.texts.back,  sdf: sdfBack  },
    ];
    const cleancutSlots = allSlots.filter((s) => s.cfg.enabled && s.cfg.blendMode === "cleancut" && s.sdf);
    const overlayClipSlots = allSlots.filter((s) => s.cfg.enabled && s.cfg.blendMode === "overlay" && s.cfg.padMm > 0.01 && s.sdf);

    const chainTol = Math.max(0.04, (totalW / w) * 0.14);

    // 1. Extract & clip terrain elevation contours
    for (const lvl of levels) {
      let segs = extractSegmentsForLevel(cField, w, h, lvl.val, totalW, totalH);
      if (!segs.length) continue;

      // Clean-Cut slots clip contours strictly BELOW their top Z elevation
      for (const slot of cleancutSlots) {
        const zTarget = slot.cfg.zPct / 100.0;
        if (zTarget > lvl.val) {
          segs = clipSegmentsAgainstField(segs, slot.sdf, w, h, totalW, totalH, slot.cfg.padMm, true);
          if (!segs.length) break;
        }
      }
      if (!segs.length) continue;

      // Overlay slots with Freistellung (padMm > 0) clip ALL contours cleanly behind the text
      for (const slot of overlayClipSlots) {
        segs = clipSegmentsAgainstField(segs, slot.sdf, w, h, totalW, totalH, slot.cfg.padMm, true);
        if (!segs.length) break;
      }
      if (!segs.length) continue;

      const rawPolys = chainSegments(segs, chainTol);
      const processed = [];
      for (const { pts, closed } of rawPolys) {
        if (polyLength(pts, closed) < 2.2) continue;
        const p = processContourPolyline(pts, closed, useTerrace);
        if (p.pts.length >= 2) processed.push(p);
      }
      if (processed.length) {
        built.push({ lvl, polys: processed, isOutline: false });
      }
    }

    // 2. For cleancut slots with "Freiliegende Schnitt-Kontur" enabled:
    // draw ONLY the exact portion of the letter silhouette sticking OUT above the base terrain!
    const lo = 0.06, hi = 0.98;
    for (const slot of cleancutSlots) {
      if (!slot.cfg.showOutline) continue;
      const zTarget = slot.cfg.zPct / 100.0;
      let outlineSegs = extractSegmentsForLevel(slot.sdf, w, h, 0.0, totalW, totalH);
      if (!outlineSegs.length) continue;
      outlineSegs = clipSegmentsAgainstField(outlineSegs, baseTerrain, w, h, totalW, totalH, zTarget, false);
      if (!outlineSegs.length) continue;

      const rawPolys = chainSegments(outlineSegs, chainTol);
      const processed = [];
      for (const { pts, closed } of rawPolys) {
        if (polyLength(pts, closed) < 1.2) continue;
        const clean = rdpSimplify(pts, 0.05);
        if (clean.length >= 2) {
          processed.push({ pts: clean, closed, useBezier: !useTerrace });
        }
      }
      if (processed.length) {
        const t = Math.max(0, Math.min(1, (zTarget - lo) / (hi - lo)));
        const isAccent = state.terraPct > 0 && t >= 1.0 - state.terraPct / 100.0;
        built.push({
          lvl: { val: zTarget, isAccent, opacity: 0.94, t },
          polys: processed,
          isOutline: true,
        });
      }
    }

    return built;
  }

  function polyLength(pts, closed) {
    let len = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      len += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    }
    if (closed && pts.length > 1) {
      len += Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
    }
    return len;
  }

  function computeContourLevels() {
    const n = state.levels;
    const levels = [];
    const lo = 0.06;
    const hi = 0.98;
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : i / (n - 1);
      const val = lo + t * (hi - lo);
      const isAccent = state.terraPct > 0 && t >= 1.0 - state.terraPct / 100.0;
      const opacity = isAccent ? 0.94 : (0.42 + 0.50 * t);
      levels.push({ val, isAccent, opacity, t });
    }
    return levels;
  }

  // ------------------------------------------------------------------------
  // 2D Isohypsen Cover Renderer (Canvas 2D)
  // ------------------------------------------------------------------------
  const canvas2d = document.getElementById("canvas-2d");
  const ctx2d = canvas2d.getContext("2d");
  let coverRect2d = { x: 0, y: 0, w: 100, h: 100, scale: 1 };
  let cachedContours2d = [];
  let contoursDirty2d = true;

  function rebuildContours2D() {
    const frontSDF = getCachedSlotSDF("front").data;
    const backSDF = getCachedSlotSDF("back").data;
    cachedContours2d = buildAllContoursForField(
      contourField, terrainRounded, frontSDF, backSDF, GRID_W, GRID_H, getTotalW(), getTotalH()
    );
    contoursDirty2d = false;
  }

  function drawOverlayTexts2D(ctx, ox, oy, scale) {
    for (const slotName of ["back", "front"]) {
      const s = state.texts[slotName];
      const txt = (s.text || "").trim();
      const showSharp = s.sharpText || s.blendMode === "overlay";
      if (!s.enabled || !showSharp || !txt) continue;

      const fontSizePx = s.sizeMm * scale;
      const trackPx = s.trackMm * scale;
      ctx.save();
      ctx.font = `${s.weight} ${fontSizePx}px ${FONT_FAMILIES[s.font] || FONT_FAMILIES.geometric}`;
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.globalAlpha = Math.max(0.05, Math.min(1, s.overlayOpacity / 100));

      const chars = Array.from(txt);
      const widths = chars.map((c) => ctx.measureText(c).width);
      const totalPx = widths.reduce((a, b) => a + b, 0) + Math.max(0, chars.length - 1) * trackPx;

      let cursorX = ox + s.xMm * scale - totalPx / 2;
      const cy = oy + s.yMm * scale;
      const lw = Math.max(0.8, state.strokeMm * scale * 1.35);

      if (s.overlayStyle === "outline") {
        ctx.strokeStyle = state.colorLine;
        ctx.lineWidth = lw;
        ctx.lineJoin = "round";
        for (let i = 0; i < chars.length; i++) {
          ctx.strokeText(chars[i], cursorX, cy);
          cursorX += widths[i] + trackPx;
        }
      } else if (s.overlayStyle === "bg-outline") {
        ctx.fillStyle = state.colorBg;
        ctx.strokeStyle = state.colorLine;
        ctx.lineWidth = lw;
        ctx.lineJoin = "round";
        for (let i = 0; i < chars.length; i++) {
          ctx.fillText(chars[i], cursorX, cy);
          ctx.strokeText(chars[i], cursorX, cy);
          cursorX += widths[i] + trackPx;
        }
      } else {
        ctx.fillStyle =
          s.overlayStyle === "accent" ? state.colorAccent :
          s.overlayStyle === "bg" ? state.colorBg :
          state.colorLine;
        for (let i = 0; i < chars.length; i++) {
          ctx.fillText(chars[i], cursorX, cy);
          cursorX += widths[i] + trackPx;
        }
      }
      ctx.restore();
    }
  }

  function render2D() {
    const wrap = document.getElementById("canvas-2d-wrap");
    const dpr = window.devicePixelRatio || 1;
    const rect = wrap.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    canvas2d.width = Math.round(rect.width * dpr);
    canvas2d.height = Math.round(rect.height * dpr);
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Gallery mat background
    ctx2d.fillStyle = "#e4dfd6";
    ctx2d.fillRect(0, 0, rect.width, rect.height);

    const totalW = getTotalW();
    const totalH = getTotalH();
    const pad = 24;
    const scale = Math.min((rect.width - pad * 2) / totalW, (rect.height - pad * 2) / totalH);
    const drawW = totalW * scale;
    const drawH = totalH * scale;
    const ox = (rect.width - drawW) / 2;
    const oy = (rect.height - drawH) / 2;
    coverRect2d = { x: ox, y: oy, w: drawW, h: drawH, scale };

    // Drop shadow & cover background
    ctx2d.save();
    ctx2d.shadowColor = "rgba(0, 0, 0, 0.16)";
    ctx2d.shadowBlur = 18;
    ctx2d.shadowOffsetY = 6;
    ctx2d.fillStyle = state.colorBg;
    ctx2d.fillRect(ox, oy, drawW, drawH);
    ctx2d.restore();

    // Clip to cover
    ctx2d.save();
    ctx2d.beginPath();
    ctx2d.rect(ox, oy, drawW, drawH);
    ctx2d.clip();

    // Draw contours (cached smoothed polylines for crisp live roundness at 60 FPS)
    if (contoursDirty2d) rebuildContours2D();
    const useTerrace = state.lineStyle === "terrace";

    for (const { lvl, polys } of cachedContours2d) {
      ctx2d.beginPath();
      for (const { pts, closed, useBezier } of polys) {
        if (useBezier) {
          traceCatmullRomCanvas(ctx2d, pts, closed, ox, oy, scale);
        } else {
          ctx2d.moveTo(ox + pts[0][0] * scale, oy + pts[0][1] * scale);
          for (let k = 1; k < pts.length; k++) {
            ctx2d.lineTo(ox + pts[k][0] * scale, oy + pts[k][1] * scale);
          }
          if (closed) ctx2d.closePath();
        }
      }

      ctx2d.strokeStyle = lvl.isAccent ? state.colorAccent : state.colorLine;
      ctx2d.globalAlpha = lvl.opacity;
      ctx2d.lineWidth = Math.max(0.55, state.strokeMm * scale * (lvl.isAccent ? 1.15 : 1.0));
      ctx2d.lineCap = useTerrace ? "butt" : "round";
      ctx2d.lineJoin = useTerrace ? "miter" : "round";
      ctx2d.stroke();
    }
    ctx2d.globalAlpha = 1.0;

    // Draw crisp overlay texts on top of the topography (if any slot is in 'overlay' mode)
    drawOverlayTexts2D(ctx2d, ox, oy, scale);

    // Guides: Bleed, Trim, Spine Fold
    if (state.showGuides) {
      const b = state.bleedMm * scale;
      const sp1 = (state.bleedMm + COVER_W) * scale;
      const sp2 = (state.bleedMm + COVER_W + state.spineMm) * scale;

      ctx2d.save();
      ctx2d.strokeStyle = "rgba(58, 134, 168, 0.55)";
      ctx2d.lineWidth = 1;
      ctx2d.setLineDash([5, 4]);
      ctx2d.strokeRect(ox + b, oy + b, drawW - 2 * b, drawH - 2 * b);

      ctx2d.beginPath();
      ctx2d.moveTo(ox + sp1, oy);
      ctx2d.lineTo(ox + sp1, oy + drawH);
      ctx2d.moveTo(ox + sp2, oy);
      ctx2d.lineTo(ox + sp2, oy + drawH);
      ctx2d.stroke();

      // Subtle corner labels
      ctx2d.setLineDash([]);
      ctx2d.fillStyle = "rgba(58, 134, 168, 0.72)";
      ctx2d.font = "600 10px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx2d.fillText("RÜCKSEITE", ox + b + 8, oy + b + 15);
      ctx2d.fillText("VORDERSEITE", ox + sp2 + 8, oy + b + 15);
      ctx2d.restore();
    }

    // Subtle interactive bounding indicator for hovered/active text slot
    if (hoveredSlot || draggingSlot) {
      const sl = draggingSlot || hoveredSlot;
      const bbox = sdfCache[sl].bbox;
      if (bbox && state.texts[sl].enabled) {
        ctx2d.save();
        ctx2d.strokeStyle = "rgba(179, 91, 61, 0.75)";
        ctx2d.lineWidth = 1.25;
        ctx2d.setLineDash([4, 3]);
        ctx2d.strokeRect(
          ox + bbox.x0 * scale,
          oy + bbox.y0 * scale,
          (bbox.x1 - bbox.x0) * scale,
          (bbox.y1 - bbox.y0) * scale
        );
        ctx2d.restore();
      }
    }

    ctx2d.restore();
  }

  // ------------------------------------------------------------------------
  // Interactive WebGL 3D Environment Renderer (Lit Mesh + Live 3D Contours!)
  // ------------------------------------------------------------------------
  const canvas3d = document.getElementById("canvas-3d");
  const MESH_W = 180;
  const MESH_H = 68;
  let gl = null;
  let glProg = null;
  let glPosBuf = null;
  let glNormBuf = null;
  let glElevBuf = null;
  let glMaskBuf = null;
  let glIdxBuf = null;
  let glIdxCount = 0;

  function hexToRgb01(hex) {
    const h = hex.replace("#", "");
    return [
      parseInt(h.slice(0, 2), 16) / 255,
      parseInt(h.slice(2, 4), 16) / 255,
      parseInt(h.slice(4, 6), 16) / 255,
    ];
  }

  function initWebGL() {
    gl = canvas3d.getContext("webgl", { antialias: true, alpha: true });
    if (!gl) return false;
    gl.getExtension("OES_standard_derivatives");

    const vsSrc = `
      attribute vec3 aPos;
      attribute vec3 aNorm;
      attribute float aElev;
      attribute float aMask;
      uniform mat4 uMVP;
      varying vec3 vNorm;
      varying float vElev;
      varying float vMask;
      void main() {
        vNorm = aNorm;
        vElev = aElev;
        vMask = aMask;
        gl_Position = uMVP * vec4(aPos, 1.0);
      }
    `;

    const fsSrc = `
      #ifdef GL_OES_standard_derivatives
      #extension GL_OES_standard_derivatives : enable
      #endif
      precision mediump float;
      varying vec3 vNorm;
      varying float vElev;
      varying float vMask;

      uniform vec3 uBg;
      uniform vec3 uLine;
      uniform vec3 uAccent;
      uniform float uLevels;
      uniform float uTerraCut;
      uniform float uShowContours;
      uniform float uShowGhost;
      uniform float uActiveZ;

      void main() {
        vec3 n = normalize(vNorm);
        vec3 lightDir = normalize(vec3(0.55, 0.82, 0.45));
        vec3 fillDir  = normalize(vec3(-0.6, 0.35, -0.5));
        float diff = max(dot(n, lightDir), 0.0);
        float fill = max(dot(n, fillDir), 0.0) * 0.25;
        float shade = 0.46 + 0.56 * diff + fill;

        // Subtle elevation tinting on the 3D terrain surface
        vec3 baseCol = mix(uBg * 0.88, uBg * 1.04, clamp(vElev, 0.0, 1.0));
        // Subtle warm highlight where the extruded 3D text intersects/emerges
        baseCol = mix(baseCol, mix(uBg, uAccent, 0.24), clamp(vMask * 0.65, 0.0, 0.65));
        vec3 col = baseCol * shade;

        // Live crisp Isohypsen contour lines projected directly on the 3D terrain!
        if (uShowContours > 0.5) {
          float lo = 0.06;
          float hi = 0.98;
          float t = (vElev - lo) / (hi - lo);
          if (t >= -0.01 && t <= 1.01) {
            float scaled = t * max(1.0, uLevels - 1.0);
            float f = abs(fract(scaled + 0.5) - 0.5);
            #ifdef GL_OES_standard_derivatives
              float fw = max(fwidth(scaled), 0.004);
              float lineAlpha = 1.0 - smoothstep(fw * 0.55, fw * 1.55, f);
            #else
              float lineAlpha = 1.0 - smoothstep(0.02, 0.06, f);
            #endif
            vec3 lineCol = (t >= uTerraCut) ? uAccent : uLine;
            col = mix(col, lineCol, lineAlpha * 0.88);
          }
        }

        // Translucent elevation Z indicator ring showing current text extrusion plane Z
        if (uShowGhost > 0.5) {
          float dz = abs(vElev - uActiveZ);
          if (dz < 0.012) {
            float g = 1.0 - smoothstep(0.002, 0.012, dz);
            col = mix(col, uAccent, g * 0.68);
          }
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `;

    function compile(type, src) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return sh;
    }

    glProg = gl.createProgram();
    gl.attachShader(glProg, compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(glProg, compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(glProg);

    glPosBuf = gl.createBuffer();
    glNormBuf = gl.createBuffer();
    glElevBuf = gl.createBuffer();
    glMaskBuf = gl.createBuffer();
    glIdxBuf = gl.createBuffer();

    const indices = [];
    for (let j = 0; j < MESH_H - 1; j++) {
      for (let i = 0; i < MESH_W - 1; i++) {
        const a = j * MESH_W + i;
        const b = a + 1;
        const c = a + MESH_W;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    glIdxCount = indices.length;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glIdxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
    return true;
  }

  function sampleFieldBilinear(arr, w, h, u, v) {
    const fx = u * (w - 1);
    const fy = v * (h - 1);
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    const dx = fx - x0, dy = fy - y0;
    const v00 = arr[y0 * w + x0], v10 = arr[y0 * w + x1];
    const v01 = arr[y1 * w + x0], v11 = arr[y1 * w + x1];
    return (v00 * (1 - dx) + v10 * dx) * (1 - dy) + (v01 * (1 - dx) + v11 * dx) * dy;
  }

  function upload3DMesh() {
    if (!gl) return;
    const totalW = getTotalW();
    const totalH = getTotalH();
    const aspect = totalW / totalH; // ~2.675
    const halfX = 1.32;
    const halfZ = halfX / aspect;
    const heightScale = 0.24 * state.exag3d;

    const pos = new Float32Array(MESH_W * MESH_H * 3);
    const norm = new Float32Array(MESH_W * MESH_H * 3);
    const elev = new Float32Array(MESH_W * MESH_H);
    const mask = new Float32Array(MESH_W * MESH_H);

    for (let j = 0; j < MESH_H; j++) {
      const v = j / (MESH_H - 1);
      const z = (v - 0.5) * 2 * halfZ;
      for (let i = 0; i < MESH_W; i++) {
        const u = i / (MESH_W - 1);
        const x = (u - 0.5) * 2 * halfX;
        const h = sampleFieldBilinear(combinedField, GRID_W, GRID_H, u, v);
        const m = sampleFieldBilinear(textMaskField, GRID_W, GRID_H, u, v);
        const idx = j * MESH_W + i;
        pos[idx * 3] = x;
        pos[idx * 3 + 1] = (h - 0.35) * heightScale;
        pos[idx * 3 + 2] = z;
        elev[idx] = h;
        mask[idx] = m;
      }
    }

    // Smooth vertex normals from finite differences
    const dxStep = (2 * halfX) / (MESH_W - 1);
    const dzStep = (2 * halfZ) / (MESH_H - 1);
    for (let j = 0; j < MESH_H; j++) {
      for (let i = 0; i < MESH_W; i++) {
        const il = Math.max(0, i - 1), ir = Math.min(MESH_W - 1, i + 1);
        const ju = Math.max(0, j - 1), jd = Math.min(MESH_H - 1, j + 1);
        const hl = pos[(j * MESH_W + il) * 3 + 1];
        const hr = pos[(j * MESH_W + ir) * 3 + 1];
        const hu = pos[(ju * MESH_W + i) * 3 + 1];
        const hd = pos[(jd * MESH_W + i) * 3 + 1];
        const nx = -(hr - hl) / ((ir - il) * dxStep);
        const nz = -(hd - hu) / ((jd - ju) * dzStep);
        const ny = 1.0;
        const len = Math.hypot(nx, ny, nz) || 1;
        const idx = (j * MESH_W + i) * 3;
        norm[idx] = nx / len;
        norm[idx + 1] = ny / len;
        norm[idx + 2] = nz / len;
      }
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, glPosBuf);
    gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, glNormBuf);
    gl.bufferData(gl.ARRAY_BUFFER, norm, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, glElevBuf);
    gl.bufferData(gl.ARRAY_BUFFER, elev, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, glMaskBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mask, gl.DYNAMIC_DRAW);
  }

  // Minimal 4x4 Matrix Math for WebGL Camera
  function mat4Mul(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        out[c * 4 + r] =
          a[0 * 4 + r] * b[c * 4 + 0] +
          a[1 * 4 + r] * b[c * 4 + 1] +
          a[2 * 4 + r] * b[c * 4 + 2] +
          a[3 * 4 + r] * b[c * 4 + 3];
      }
    }
    return out;
  }

  function mat4Perspective(fovy, aspect, near, far) {
    const f = 1.0 / Math.tan(fovy / 2);
    const nf = 1 / (near - far);
    const out = new Float32Array(16);
    out[0] = f / aspect;
    out[5] = f;
    out[10] = (far + near) * nf;
    out[11] = -1;
    out[14] = 2 * far * near * nf;
    return out;
  }

  function mat4LookAt(eye, center, up) {
    let zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
    let zLen = Math.hypot(zx, zy, zz) || 1;
    zx /= zLen; zy /= zLen; zz /= zLen;

    let xx = up[1] * zz - up[2] * zy;
    let xy = up[2] * zx - up[0] * zz;
    let xz = up[0] * zy - up[1] * zx;
    let xLen = Math.hypot(xx, xy, xz) || 1;
    xx /= xLen; xy /= xLen; xz /= xLen;

    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;

    const out = new Float32Array(16);
    out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
    out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
    out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
    out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
    out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
    out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
    out[15] = 1;
    return out;
  }

  function render3D() {
    if (!gl || state.view === "2d") return;
    const wrap = document.getElementById("canvas-3d-wrap");
    const rect = wrap.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = window.devicePixelRatio || 1;
    canvas3d.width = Math.round(rect.width * dpr);
    canvas3d.height = Math.round(rect.height * dpr);

    gl.viewport(0, 0, canvas3d.width, canvas3d.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);

    gl.useProgram(glProg);

    const aspect = canvas3d.width / canvas3d.height;
    const proj = mat4Perspective(0.68, aspect, 0.05, 30.0);
    const eye = [
      state.camDist * Math.cos(state.camPitch) * Math.sin(state.camYaw),
      state.camDist * Math.sin(state.camPitch),
      state.camDist * Math.cos(state.camPitch) * Math.cos(state.camYaw),
    ];
    const view = mat4LookAt(eye, [0, 0.02, 0], [0, 1, 0]);
    const mvp = mat4Mul(proj, view);

    gl.uniformMatrix4fv(gl.getUniformLocation(glProg, "uMVP"), false, mvp);
    gl.uniform3fv(gl.getUniformLocation(glProg, "uBg"), hexToRgb01(state.colorBg));
    gl.uniform3fv(gl.getUniformLocation(glProg, "uLine"), hexToRgb01(state.colorLine));
    gl.uniform3fv(gl.getUniformLocation(glProg, "uAccent"), hexToRgb01(state.colorAccent));
    gl.uniform1f(gl.getUniformLocation(glProg, "uLevels"), state.levels);
    gl.uniform1f(gl.getUniformLocation(glProg, "uTerraCut"), state.terraPct > 0 ? 1.0 - state.terraPct / 100.0 : 2.0);
    gl.uniform1f(gl.getUniformLocation(glProg, "uShowContours"), state.show3dContours ? 1.0 : 0.0);
    gl.uniform1f(gl.getUniformLocation(glProg, "uShowGhost"), state.show3dGhost ? 1.0 : 0.0);
    gl.uniform1f(gl.getUniformLocation(glProg, "uActiveZ"), state.texts[state.activeSlot].zPct / 100.0);

    function bindAttr(name, buf, size) {
      const loc = gl.getAttribLocation(glProg, name);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    }

    bindAttr("aPos", glPosBuf, 3);
    bindAttr("aNorm", glNormBuf, 3);
    bindAttr("aElev", glElevBuf, 1);
    bindAttr("aMask", glMaskBuf, 1);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glIdxBuf);
    gl.drawElements(gl.TRIANGLES, glIdxCount, gl.UNSIGNED_SHORT, 0);
  }

  // ------------------------------------------------------------------------
  // Recompute Pipeline (Debounced / rAF-throttled)
  // ------------------------------------------------------------------------
  let terrainDirty = true;
  let roundnessDirty = true;
  let fieldDirty = true;
  let rafId = null;

  function scheduleFullRecompute() {
    terrainDirty = true;
    roundnessDirty = true;
    fieldDirty = true;
    contoursDirty2d = true;
    scheduleFrame();
  }

  function scheduleRoundnessRecompute() {
    roundnessDirty = true;
    fieldDirty = true;
    contoursDirty2d = true;
    scheduleFrame();
  }

  function scheduleFieldRecompute() {
    fieldDirty = true;
    contoursDirty2d = true;
    scheduleFrame();
  }

  function scheduleContoursRecompute() {
    contoursDirty2d = true;
    scheduleFrame();
  }

  function scheduleRenderOnly() {
    scheduleFrame();
  }

  function scheduleFrame() {
    if (rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      if (terrainDirty) {
        const range = sampleTerrainGrid(terrainRaw, GRID_W, GRID_H, state.terrainSmooth);
        elevMin = range.min;
        elevMax = range.max;
        const span = Math.max(1, elevMax - elevMin);
        for (let i = 0; i < terrainRaw.length; i++) {
          terrainNorm[i] = (terrainRaw[i] - elevMin) / span;
        }
        terrainDirty = false;
        roundnessDirty = true;
      }

      if (roundnessDirty) {
        // Round ONLY the terrain heightfield BEFORE Marching Squares -> zero crossings & crisp text!
        applyContinuousTerrainRoundness(terrainNorm, terrainRounded, GRID_W, GRID_H, state.roundness);
        roundnessDirty = false;
        fieldDirty = true;
      }

      if (fieldDirty) {
        const frontSDF = getCachedSlotSDF("front").data;
        const backSDF = getCachedSlotSDF("back").data;
        combineTerrainAndTexts(
          terrainRounded, GRID_W, GRID_H, frontSDF, backSDF,
          contourField, combinedField, textMaskField
        );
        upload3DMesh();
        fieldDirty = false;
        contoursDirty2d = true;
      }

      updateHUD();
      render2D();
      render3D();
    });
  }

  // ------------------------------------------------------------------------
  // Print-Ready High-Resolution SVG Exporter (Adobe Illustrator & InDesign Safe!)
  // Uses native 72-DPI PostScript points (1 mm = 2.83464567 pt), SVG 1.1 strict,
  // opaque pre-blended hex colors, zero <clipPath>/data-*/dominant-baseline.
  // ------------------------------------------------------------------------
  const MM_TO_PT = 72.0 / 25.4;

  const ADOBE_FONT_NAMES = {
    geometric: "Futura",
    grotesk:   "Helvetica Neue",
    serif:     "Didot",
    condensed: "DIN Condensed",
  };

  function blendHexOverBg(fgHex, bgHex, alpha) {
    const fg = hexToRgb01(fgHex);
    const bg = hexToRgb01(bgHex);
    const a = Math.max(0, Math.min(1, alpha));
    const toByte = (v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0");
    return (
      "#" +
      toByte(fg[0] * a + bg[0] * (1 - a)) +
      toByte(fg[1] * a + bg[1] * (1 - a)) +
      toByte(fg[2] * a + bg[2] * (1 - a))
    );
  }

  function clampVal(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function catmullRomPathPt(pts, closed, maxWPt, maxHPt) {
    const n = pts.length;
    if (n < 2) return "";
    const sx = (v) => clampVal(v * MM_TO_PT, 0, maxWPt);
    const sy = (v) => clampVal(v * MM_TO_PT, 0, maxHPt);
    if (n === 2) {
      return `M${sx(pts[0][0]).toFixed(2)} ${sy(pts[0][1]).toFixed(2)} L${sx(pts[1][0]).toFixed(2)} ${sy(pts[1][1]).toFixed(2)}`;
    }
    const out = [`M${sx(pts[0][0]).toFixed(2)} ${sy(pts[0][1]).toFixed(2)}`];
    const count = closed ? n : n - 1;
    for (let i = 0; i < count; i++) {
      const p0 = closed ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = closed ? pts[(i + 1) % n] : pts[i + 1];
      const p3 = closed ? pts[(i + 2) % n] : pts[Math.min(n - 1, i + 2)];
      const c1x = sx(p1[0] + (p2[0] - p0[0]) / 8);
      const c1y = sy(p1[1] + (p2[1] - p0[1]) / 8);
      const c2x = sx(p2[0] - (p3[0] - p1[0]) / 8);
      const c2y = sy(p2[1] - (p3[1] - p1[1]) / 8);
      out.push(`C${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${sx(p2[0]).toFixed(2)} ${sy(p2[1]).toFixed(2)}`);
    }
    if (closed) out.push("Z");
    return out.join(" ");
  }

  function polyPathPt(pts, closed, maxWPt, maxHPt) {
    if (pts.length < 2) return "";
    const sx = (v) => clampVal(v * MM_TO_PT, 0, maxWPt);
    const sy = (v) => clampVal(v * MM_TO_PT, 0, maxHPt);
    const out = [`M${sx(pts[0][0]).toFixed(2)} ${sy(pts[0][1]).toFixed(2)}`];
    for (let i = 1; i < pts.length; i++) {
      out.push(`L${sx(pts[i][0]).toFixed(2)} ${sy(pts[i][1]).toFixed(2)}`);
    }
    if (closed) out.push("Z");
    return out.join(" ");
  }

  function exportHighResSVG() {
    const totalW = getTotalW();
    const totalH = getTotalH();
    const wPt = totalW * MM_TO_PT;
    const hPt = totalH * MM_TO_PT;
    const expW = 760;
    const expH = Math.round(expW * (totalH / totalW));

    // Compute high-resolution rounded terrain + decoupled sharp text SDFs
    const raw = new Float32Array(expW * expH);
    const range = sampleTerrainGrid(raw, expW, expH, state.terrainSmooth);
    const norm = new Float32Array(expW * expH);
    const span = Math.max(1, range.max - range.min);
    for (let i = 0; i < raw.length; i++) norm[i] = (raw[i] - range.min) / span;

    const rounded = new Float32Array(expW * expH);
    applyContinuousTerrainRoundness(norm, rounded, expW, expH, state.roundness);

    const sdfF = buildTextSDF(state.texts.front, expW, expH).sdfMm;
    const sdfB = buildTextSDF(state.texts.back, expW, expH).sdfMm;
    const cField = new Float32Array(expW * expH);
    combineTerrainAndTexts(rounded, expW, expH, sdfF, sdfB, cField, null, null);

    const built = buildAllContoursForField(cField, rounded, sdfF, sdfB, expW, expH, totalW, totalH);
    const useTerrace = state.lineStyle === "terrace";
    const cap = useTerrace ? "butt" : "round";
    const join = useTerrace ? "miter" : "round";
    const mainPaths = [];
    const accentPaths = [];

    // Pre-blend opacity into solid opaque hex colors & put explicit stroke attributes
    // on each path -> zero SVG Tiny / InDesign / Illustrator transparency warnings!
    for (const { lvl, polys } of built) {
      const swPt = (state.strokeMm * (lvl.isAccent ? 1.15 : 1.0) * MM_TO_PT).toFixed(2);
      const baseCol = lvl.isAccent ? state.colorAccent : state.colorLine;
      const solidCol = blendHexOverBg(baseCol, state.colorBg, lvl.opacity);
      const target = lvl.isAccent ? accentPaths : mainPaths;

      for (const p of polys) {
        const d = p.useBezier
          ? catmullRomPathPt(p.pts, p.closed, wPt, hPt)
          : polyPathPt(p.pts, p.closed, wPt, hPt);
        if (d) {
          target.push(
            `    <path d="${d}" fill="none" stroke="${solidCol}" stroke-width="${swPt}" ` +
            `stroke-linecap="${cap}" stroke-linejoin="${join}"/>`
          );
        }
      }
    }

    // Build Adobe-safe crisp vector overlay text (exact alphabetic baseline, per-character x,
    // single Adobe font name, solid pre-blended hex -> zero dominant-baseline / letter-spacing drift!)
    const escapeXml = (str) =>
      str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const overlayGroups = [];

    for (const slotName of ["back", "front"]) {
      const s = state.texts[slotName];
      const txt = (s.text || "").trim();
      const showSharp = s.sharpText || s.blendMode === "overlay";
      if (!s.enabled || !showSharp || !txt) continue;

      const fontSizePt = s.sizeMm * MM_TO_PT;
      const trackPt = s.trackMm * MM_TO_PT;
      const adobeFont = ADOBE_FONT_NAMES[s.font] || "Futura";
      const canvasFont = `${s.weight} ${fontSizePt}px ${FONT_FAMILIES[s.font] || FONT_FAMILIES.geometric}`;

      textOffCtx.save();
      textOffCtx.font = canvasFont;
      textOffCtx.textBaseline = "alphabetic";
      const chars = Array.from(txt);
      const widthsPt = chars.map((c) => textOffCtx.measureText(c).width);
      const totalPt = widthsPt.reduce((a, b) => a + b, 0) + Math.max(0, chars.length - 1) * trackPt;

      // Exact visual vertical center -> alphabetic baseline Y for Illustrator/InDesign!
      const metrics = textOffCtx.measureText(txt);
      const ascent = typeof metrics.actualBoundingBoxAscent === "number" && metrics.actualBoundingBoxAscent > 0
        ? metrics.actualBoundingBoxAscent
        : fontSizePt * 0.72;
      const descent = typeof metrics.actualBoundingBoxDescent === "number"
        ? metrics.actualBoundingBoxDescent
        : 0;
      textOffCtx.restore();

      const baselineYPt = s.yMm * MM_TO_PT + (ascent - descent) * 0.5;
      let cursorXPt = s.xMm * MM_TO_PT - totalPt * 0.5;

      const opAlpha = Math.max(0.05, Math.min(1, s.overlayOpacity / 100));
      const swPt = (state.strokeMm * 1.35 * MM_TO_PT).toFixed(2);
      let paintAttrs;
      if (s.overlayStyle === "outline") {
        const strokeCol = blendHexOverBg(state.colorLine, state.colorBg, opAlpha);
        paintAttrs = `fill="none" stroke="${strokeCol}" stroke-width="${swPt}" stroke-linejoin="round"`;
      } else if (s.overlayStyle === "bg-outline") {
        const strokeCol = blendHexOverBg(state.colorLine, state.colorBg, opAlpha);
        paintAttrs = `fill="${state.colorBg}" stroke="${strokeCol}" stroke-width="${swPt}" stroke-linejoin="round"`;
      } else {
        const rawCol =
          s.overlayStyle === "accent" ? state.colorAccent :
          s.overlayStyle === "bg" ? state.colorBg :
          state.colorLine;
        const fillCol = blendHexOverBg(rawCol, state.colorBg, opAlpha);
        paintAttrs = `fill="${fillCol}"`;
      }

      const charElems = [];
      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        if (ch.trim() !== "") {
          charElems.push(
            `      <text x="${cursorXPt.toFixed(2)}" y="${baselineYPt.toFixed(2)}" ` +
            `font-family="${adobeFont}" font-weight="${s.weight}" font-size="${fontSizePt.toFixed(2)}" ` +
            `${paintAttrs}>${escapeXml(ch)}</text>`
          );
        }
        cursorXPt += widthsPt[i] + trackPt;
      }
      if (charElems.length) {
        overlayGroups.push(`    <g id="text-${slotName}">\n${charElems.join("\n")}\n    </g>`);
      }
    }

    // Only emit print-guides group when explicitly requested (no display="none"!)
    let guidesBlock = "";
    if (state.exportGuides) {
      const bPt = state.bleedMm * MM_TO_PT;
      const trimWPt = (totalW - 2 * state.bleedMm) * MM_TO_PT;
      const trimHPt = COVER_H * MM_TO_PT;
      const sp1Pt = (state.bleedMm + COVER_W) * MM_TO_PT;
      const sp2Pt = (state.bleedMm + COVER_W + state.spineMm) * MM_TO_PT;
      guidesBlock =
        `\n  <g id="print-guides">\n` +
        `    <rect x="${bPt.toFixed(2)}" y="${bPt.toFixed(2)}" width="${trimWPt.toFixed(2)}" height="${trimHPt.toFixed(2)}" fill="none" stroke="#3A86A8" stroke-width="0.75" stroke-dasharray="6,4"/>\n` +
        `    <line x1="${sp1Pt.toFixed(2)}" y1="0" x2="${sp1Pt.toFixed(2)}" y2="${hPt.toFixed(2)}" fill="none" stroke="#3A86A8" stroke-width="0.75" stroke-dasharray="4,4"/>\n` +
        `    <line x1="${sp2Pt.toFixed(2)}" y1="0" x2="${sp2Pt.toFixed(2)}" y2="${hPt.toFixed(2)}" fill="none" stroke="#3A86A8" stroke-width="0.75" stroke-dasharray="4,4"/>\n` +
        `  </g>`;
    }

    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="${wPt.toFixed(2)}pt" height="${hPt.toFixed(2)}pt" viewBox="0 0 ${wPt.toFixed(2)} ${hPt.toFixed(2)}">
  <g id="background">
    <rect x="0" y="0" width="${wPt.toFixed(2)}" height="${hPt.toFixed(2)}" fill="${state.colorBg}"/>
  </g>
  <g id="isohypsen-main">
${mainPaths.join("\n")}
  </g>
  <g id="isohypsen-peaks">
${accentPaths.join("\n")}
  </g>${overlayGroups.length ? `\n  <g id="text-overlay">\n${overlayGroups.join("\n")}\n  </g>` : ""}${guidesBlock}
</svg>
`;

    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `peru-cover-3d-isohypsen-${Math.round(totalW)}x${Math.round(totalH)}mm.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportPNG() {
    const prevGuides = state.showGuides;
    state.showGuides = false;
    hoveredSlot = null;
    render2D();
    const url = canvas2d.toDataURL("image/png");
    state.showGuides = prevGuides;
    render2D();
    const a = document.createElement("a");
    a.href = url;
    a.download = "peru-cover-preview.png";
    a.click();
  }

  // ------------------------------------------------------------------------
  // Interactive Pointer Controls (2D Pan / Text Drag / Zoom & 3D Orbit)
  // ------------------------------------------------------------------------
  let hoveredSlot = null;
  let draggingSlot = null;
  let draggingMap = false;
  let dragStart = { x: 0, y: 0, lat: 0, lon: 0, textX: 0, textY: 0 };

  function screenToCoverMm(clientX, clientY) {
    const r = canvas2d.getBoundingClientRect();
    const sx = clientX - r.left;
    const sy = clientY - r.top;
    return {
      x: (sx - coverRect2d.x) / coverRect2d.scale,
      y: (sy - coverRect2d.y) / coverRect2d.scale,
    };
  }

  function hitTestTextSlot(mmX, mmY) {
    for (const sl of ["front", "back"]) {
      if (!state.texts[sl].enabled) continue;
      const b = sdfCache[sl].bbox;
      if (b && mmX >= b.x0 && mmX <= b.x1 && mmY >= b.y0 && mmY <= b.y1) {
        return sl;
      }
    }
    return null;
  }

  canvas2d.addEventListener("pointerdown", (e) => {
    canvas2d.setPointerCapture(e.pointerId);
    const mm = screenToCoverMm(e.clientX, e.clientY);
    const hit = hitTestTextSlot(mm.x, mm.y);
    if (hit) {
      draggingSlot = hit;
      selectTextSlot(hit);
      dragStart = {
        x: mm.x,
        y: mm.y,
        textX: state.texts[hit].xMm,
        textY: state.texts[hit].yMm,
      };
    } else {
      draggingMap = true;
      dragStart = { x: e.clientX, y: e.clientY, lat: state.lat, lon: state.lon };
    }
    canvas2d.classList.add("dragging");
  });

  canvas2d.addEventListener("pointermove", (e) => {
    const mm = screenToCoverMm(e.clientX, e.clientY);
    if (draggingSlot) {
      const s = state.texts[draggingSlot];
      s.xMm = Math.max(10, Math.min(getTotalW() - 10, dragStart.textX + (mm.x - dragStart.x)));
      s.yMm = Math.max(10, Math.min(getTotalH() - 10, dragStart.textY + (mm.y - dragStart.y)));
      syncSlotControlsToUI();
      scheduleFieldRecompute();
      return;
    }
    if (draggingMap) {
      const dxPx = e.clientX - dragStart.x;
      const dyPx = e.clientY - dragStart.y;
      const totalW = getTotalW();
      const totalH = getTotalH();
      const aspect = totalW / totalH;
      const spanX = 2.2; // in zoom-level tile space
      const spanY = spanX / aspect;
      const dTileX = -(dxPx / Math.max(100, coverRect2d.w)) * spanX;
      const dTileY = -(dyPx / Math.max(50, coverRect2d.h)) * spanY;

      const z = state.zoom;
      const newTX = lonToTileX(dragStart.lon, z) + dTileX;
      const newTY = latToTileY(dragStart.lat, z) + dTileY;
      state.lon = Math.max(-83, Math.min(-66, tileXToLon(newTX, z)));
      state.lat = Math.max(-20, Math.min(1, tileYToLat(newTY, z)));
      clearPresetActive();
      scheduleFullRecompute();
      return;
    }

    const hit = hitTestTextSlot(mm.x, mm.y);
    if (hit !== hoveredSlot) {
      hoveredSlot = hit;
      canvas2d.classList.toggle("hover-text", !!hit);
      render2D();
    }
  });

  function end2DDrag() {
    draggingSlot = null;
    draggingMap = false;
    canvas2d.classList.remove("dragging");
  }
  canvas2d.addEventListener("pointerup", end2DDrag);
  canvas2d.addEventListener("pointercancel", end2DDrag);

  canvas2d.addEventListener("wheel", (e) => {
    e.preventDefault();
    const delta = -Math.sign(e.deltaY) * 0.22;
    state.zoom = Math.max(7.0, Math.min(13.5, state.zoom + delta));
    document.getElementById("sl-zoom").value = state.zoom.toFixed(2);
    document.getElementById("val-zoom").textContent = state.zoom.toFixed(1);
    document.getElementById("zoom-readout").textContent = `z ${state.zoom.toFixed(1)}`;
    scheduleFullRecompute();
  }, { passive: false });

  // 3D Orbit Interaction
  let orbitDragging = false;
  let orbitStart = { x: 0, y: 0, yaw: 0, pitch: 0 };

  canvas3d.addEventListener("pointerdown", (e) => {
    canvas3d.setPointerCapture(e.pointerId);
    orbitDragging = true;
    orbitStart = { x: e.clientX, y: e.clientY, yaw: state.camYaw, pitch: state.camPitch };
    canvas3d.classList.add("dragging");
  });

  canvas3d.addEventListener("pointermove", (e) => {
    if (!orbitDragging) return;
    state.camYaw = orbitStart.yaw - (e.clientX - orbitStart.x) * 0.007;
    state.camPitch = Math.max(0.18, Math.min(1.48, orbitStart.pitch + (e.clientY - orbitStart.y) * 0.007));
    scheduleRenderOnly();
  });

  function endOrbit() {
    orbitDragging = false;
    canvas3d.classList.remove("dragging");
  }
  canvas3d.addEventListener("pointerup", endOrbit);
  canvas3d.addEventListener("pointercancel", endOrbit);

  canvas3d.addEventListener("wheel", (e) => {
    e.preventDefault();
    state.camDist = Math.max(1.05, Math.min(5.0, state.camDist + Math.sign(e.deltaY) * 0.16));
    scheduleRenderOnly();
  }, { passive: false });

  // ------------------------------------------------------------------------
  // UI Wiring & Synchronization
  // ------------------------------------------------------------------------
  function updateStatusBadge() {
    const el = document.getElementById("data-status");
    if (pendingTileFetches > 0) {
      el.className = "status-badge loading";
      el.textContent = `Lade Peru-Höhendaten (${pendingTileFetches})…`;
    } else if (usingLiveTiles) {
      el.className = "status-badge live";
      el.textContent = "Echte Peru-Höhendaten aktiv";
    } else if (anyTileFailed) {
      el.className = "status-badge offline";
      el.textContent = "Offline-Anden-Gelände";
    } else {
      el.className = "status-badge";
      el.textContent = "Bereit";
    }
  }

  function updateHUD() {
    const latStr = `${Math.abs(state.lat).toFixed(2)}° ${state.lat < 0 ? "S" : "N"}`;
    const lonStr = `${Math.abs(state.lon).toFixed(2)}° ${state.lon < 0 ? "W" : "E"}`;
    document.getElementById("hud-coords").textContent = `${latStr}, ${lonStr}`;
    document.getElementById("hud-elev").textContent =
      `${Math.round(elevMin).toLocaleString("de-DE")} – ${Math.round(elevMax).toLocaleString("de-DE")} m`;

    const s = state.texts[state.activeSlot];
    const zMeters = elevMin + (s.zPct / 100) * (elevMax - elevMin);
    document.getElementById("val-text-z").textContent =
      `${s.zPct.toFixed(0)}% (${Math.round(zMeters).toLocaleString("de-DE")} m)`;

    document.getElementById("cover-dims-label").textContent =
      `${Math.round(getTotalW())} × ${Math.round(getTotalH())} mm · Ziehen: Karte verschieben · Text direkt greifen · Scroll: Zoom`;
  }

  function clearPresetActive() {
    document.querySelectorAll(".preset-btn").forEach((b) => b.classList.remove("active"));
  }

  function selectTextSlot(slotName) {
    state.activeSlot = slotName;
    document.querySelectorAll(".seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.textSlot === slotName);
    });
    syncSlotControlsToUI();
    scheduleRenderOnly();
  }

  let copyStyleTimer = null;

  function updateCopyStyleButtonLabel() {
    const btn = document.getElementById("btn-copy-style");
    if (!btn) return;
    const targetLabel = state.activeSlot === "front" ? "Hinten" : "Vorne";
    btn.textContent = `Stil auf „${targetLabel}“ übernehmen`;
    btn.classList.remove("copied");
  }

  function copyActiveStyleToOtherSlot() {
    const srcName = state.activeSlot;
    const dstName = srcName === "front" ? "back" : "front";
    const src = state.texts[srcName];
    const dst = state.texts[dstName];

    // Copy all style, typography & 3D-intersection settings; keep target's text, enabled & position!
    const styleKeys = [
      "zPct",
      "blendMode",
      "showOutline",
      "padMm",
      "sharpText",
      "overlayStyle",
      "overlayOpacity",
      "blendPct",
      "slopeMm",
      "sizeMm",
      "trackMm",
      "font",
      "weight",
    ];
    for (const k of styleKeys) {
      dst[k] = src[k];
    }

    scheduleFieldRecompute();

    const btn = document.getElementById("btn-copy-style");
    const targetLabel = dstName === "front" ? "Vorne" : "Hinten";
    btn.textContent = `Auf „${targetLabel}“ übernommen ✓`;
    btn.classList.add("copied");
    clearTimeout(copyStyleTimer);
    copyStyleTimer = setTimeout(updateCopyStyleButtonLabel, 2000);
  }

  function syncSlotControlsToUI() {
    const s = state.texts[state.activeSlot];
    clearTimeout(copyStyleTimer);
    updateCopyStyleButtonLabel();
    document.getElementById("chk-text-enabled").checked = s.enabled;
    document.getElementById("inp-text").value = s.text;
    document.getElementById("sl-text-z").value = s.zPct;
    document.getElementById("sel-blend-mode").value = s.blendMode;
    document.getElementById("chk-text-outline").checked = s.showOutline;
    document.getElementById("sl-text-pad").value = s.padMm;
    document.getElementById("val-text-pad").textContent = `${s.padMm.toFixed(1)} mm`;

    const isCleanCut = s.blendMode === "cleancut";
    const isOverlay = s.blendMode === "overlay";
    const showSharp = s.sharpText || isOverlay;

    const chkSharp = document.getElementById("chk-sharp-text");
    chkSharp.checked = showSharp;
    chkSharp.disabled = isOverlay;
    document.getElementById("sel-overlay-style").value = s.overlayStyle;
    document.getElementById("sl-overlay-opacity").value = s.overlayOpacity;
    document.getElementById("val-overlay-opacity").textContent = `${s.overlayOpacity}%`;
    document.getElementById("sl-overlay-pad").value = s.padMm;
    document.getElementById("val-overlay-pad").textContent = `${s.padMm.toFixed(1)} mm`;

    document.getElementById("group-text-z").style.display = isOverlay ? "none" : "flex";
    document.getElementById("group-cleancut").style.display = isCleanCut ? "flex" : "none";
    document.getElementById("group-slope").style.display = isOverlay ? "none" : "flex";
    document.getElementById("group-overlay").style.display = showSharp ? "flex" : "none";
    document.getElementById("group-overlay-pad").style.display = isOverlay ? "flex" : "none";

    document.getElementById("sl-text-blend").value = s.blendPct;
    document.getElementById("val-text-blend").textContent = `${s.blendPct}%`;
    document.getElementById("sl-text-slope").value = s.slopeMm;
    document.getElementById("val-text-slope").textContent = `${s.slopeMm.toFixed(1)} mm`;
    document.getElementById("sl-text-size").value = s.sizeMm;
    document.getElementById("val-text-size").textContent = `${s.sizeMm} mm`;
    document.getElementById("sl-text-track").value = s.trackMm;
    document.getElementById("val-text-track").textContent = `${s.trackMm} mm`;
    document.getElementById("sel-font").value = s.font;
    document.getElementById("sel-weight").value = s.weight;

    const slX = document.getElementById("sl-text-x");
    const slY = document.getElementById("sl-text-y");
    slX.max = getTotalW() - 10;
    slY.max = getTotalH() - 10;
    slX.value = s.xMm;
    slY.value = s.yMm;
    document.getElementById("val-text-x").textContent = `${s.xMm.toFixed(1)} mm`;
    document.getElementById("val-text-y").textContent = `${s.yMm.toFixed(1)} mm`;
    updateHUD();
  }

  function bindUI() {
    // View mode tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.view = btn.dataset.view;
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
        const stage = document.getElementById("stage");
        stage.className = `stage view-${state.view}`;
        scheduleRenderOnly();
      });
    });

    // Presets
    document.querySelectorAll(".preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = PRESETS[btn.dataset.preset];
        if (!p) return;
        state.lat = p.lat;
        state.lon = p.lon;
        state.zoom = p.zoom;
        document.getElementById("sl-zoom").value = p.zoom;
        document.getElementById("val-zoom").textContent = p.zoom.toFixed(1);
        document.getElementById("zoom-readout").textContent = `z ${p.zoom.toFixed(1)}`;
        document.querySelectorAll(".preset-btn").forEach((b) => b.classList.toggle("active", b === btn));
        scheduleFullRecompute();
      });
    });

    // Map Zoom buttons & slider
    const setZoom = (val) => {
      state.zoom = Math.max(7.0, Math.min(13.5, val));
      document.getElementById("sl-zoom").value = state.zoom.toFixed(2);
      document.getElementById("val-zoom").textContent = state.zoom.toFixed(1);
      document.getElementById("zoom-readout").textContent = `z ${state.zoom.toFixed(1)}`;
      scheduleFullRecompute();
    };
    document.getElementById("sl-zoom").addEventListener("input", (e) => setZoom(parseFloat(e.target.value)));
    document.getElementById("btn-zoom-in").addEventListener("click", () => setZoom(state.zoom + 0.35));
    document.getElementById("btn-zoom-out").addEventListener("click", () => setZoom(state.zoom - 0.35));

    // Terrain smoothing & 3D exaggeration
    document.getElementById("sl-smooth").addEventListener("input", (e) => {
      state.terrainSmooth = parseInt(e.target.value, 10);
      document.getElementById("val-smooth").textContent = `${state.terrainSmooth}`;
      scheduleFullRecompute();
    });
    document.getElementById("sl-exag").addEventListener("input", (e) => {
      state.exag3d = parseFloat(e.target.value);
      document.getElementById("val-exag").textContent = `${state.exag3d.toFixed(1)}×`;
      upload3DMesh();
      scheduleRenderOnly();
    });

    // 3D viewport checkboxes & reset
    document.getElementById("chk-3d-contours").addEventListener("change", (e) => {
      state.show3dContours = e.target.checked;
      scheduleRenderOnly();
    });
    document.getElementById("chk-3d-ghost").addEventListener("change", (e) => {
      state.show3dGhost = e.target.checked;
      scheduleRenderOnly();
    });
    document.getElementById("btn-reset-3d").addEventListener("click", () => {
      state.camYaw = -0.42;
      state.camPitch = 0.72;
      state.camDist = 2.35;
      scheduleRenderOnly();
    });

    // Text Slot switcher
    document.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => selectTextSlot(btn.dataset.textSlot));
    });

    // Text controls
    const cur = () => state.texts[state.activeSlot];

    document.getElementById("chk-text-enabled").addEventListener("change", (e) => {
      cur().enabled = e.target.checked;
      scheduleFieldRecompute();
    });
    document.getElementById("inp-text").addEventListener("input", (e) => {
      cur().text = e.target.value;
      scheduleFieldRecompute();
    });
    document.getElementById("btn-center-text").addEventListener("click", () => {
      cur().xMm = state.activeSlot === "front" ? getFrontCenterX() : getBackCenterX();
      cur().yMm = getTotalH() / 2;
      syncSlotControlsToUI();
      scheduleFieldRecompute();
    });
    document.getElementById("btn-copy-style").addEventListener("click", copyActiveStyleToOtherSlot);
    document.getElementById("sl-text-z").addEventListener("input", (e) => {
      cur().zPct = parseFloat(e.target.value);
      updateHUD();
      scheduleFieldRecompute();
    });
    document.getElementById("btn-auto-z").addEventListener("click", () => {
      // Sample average terrain elevation directly under this text's center & place slightly above
      const s = cur();
      const u = Math.max(0, Math.min(1, s.xMm / getTotalW()));
      const v = Math.max(0, Math.min(1, s.yMm / getTotalH()));
      const localH = sampleFieldBilinear(terrainNorm, GRID_W, GRID_H, u, v);
      s.zPct = Math.round(Math.max(15, Math.min(95, (localH + 0.14) * 100)));
      syncSlotControlsToUI();
      scheduleFieldRecompute();
    });
    document.getElementById("sel-blend-mode").addEventListener("change", (e) => {
      cur().blendMode = e.target.value;
      syncSlotControlsToUI();
      scheduleFieldRecompute();
    });
    document.getElementById("chk-text-outline").addEventListener("change", (e) => {
      cur().showOutline = e.target.checked;
      scheduleContoursRecompute();
    });
    document.getElementById("sl-text-pad").addEventListener("input", (e) => {
      cur().padMm = parseFloat(e.target.value);
      document.getElementById("val-text-pad").textContent = `${cur().padMm.toFixed(1)} mm`;
      document.getElementById("sl-overlay-pad").value = cur().padMm;
      document.getElementById("val-overlay-pad").textContent = `${cur().padMm.toFixed(1)} mm`;
      scheduleContoursRecompute();
    });
    document.getElementById("chk-sharp-text").addEventListener("change", (e) => {
      cur().sharpText = e.target.checked;
      syncSlotControlsToUI();
      scheduleRenderOnly();
    });
    document.getElementById("sel-overlay-style").addEventListener("change", (e) => {
      cur().overlayStyle = e.target.value;
      scheduleRenderOnly();
    });
    document.getElementById("sl-overlay-opacity").addEventListener("input", (e) => {
      cur().overlayOpacity = parseInt(e.target.value, 10);
      document.getElementById("val-overlay-opacity").textContent = `${cur().overlayOpacity}%`;
      scheduleRenderOnly();
    });
    document.getElementById("sl-overlay-pad").addEventListener("input", (e) => {
      cur().padMm = parseFloat(e.target.value);
      document.getElementById("val-overlay-pad").textContent = `${cur().padMm.toFixed(1)} mm`;
      document.getElementById("sl-text-pad").value = cur().padMm;
      document.getElementById("val-text-pad").textContent = `${cur().padMm.toFixed(1)} mm`;
      scheduleContoursRecompute();
    });
    document.getElementById("sl-text-blend").addEventListener("input", (e) => {
      cur().blendPct = parseInt(e.target.value, 10);
      document.getElementById("val-text-blend").textContent = `${cur().blendPct}%`;
      scheduleFieldRecompute();
    });
    document.getElementById("sl-text-slope").addEventListener("input", (e) => {
      cur().slopeMm = parseFloat(e.target.value);
      document.getElementById("val-text-slope").textContent = `${cur().slopeMm.toFixed(1)} mm`;
      scheduleFieldRecompute();
    });
    document.getElementById("sl-text-size").addEventListener("input", (e) => {
      cur().sizeMm = parseInt(e.target.value, 10);
      document.getElementById("val-text-size").textContent = `${cur().sizeMm} mm`;
      scheduleFieldRecompute();
    });
    document.getElementById("sl-text-track").addEventListener("input", (e) => {
      cur().trackMm = parseFloat(e.target.value);
      document.getElementById("val-text-track").textContent = `${cur().trackMm} mm`;
      scheduleFieldRecompute();
    });
    document.getElementById("sel-font").addEventListener("change", (e) => {
      cur().font = e.target.value;
      scheduleFieldRecompute();
    });
    document.getElementById("sel-weight").addEventListener("change", (e) => {
      cur().weight = e.target.value;
      scheduleFieldRecompute();
    });
    document.getElementById("sl-text-x").addEventListener("input", (e) => {
      cur().xMm = parseFloat(e.target.value);
      document.getElementById("val-text-x").textContent = `${cur().xMm.toFixed(1)} mm`;
      scheduleFieldRecompute();
    });
    document.getElementById("sl-text-y").addEventListener("input", (e) => {
      cur().yMm = parseFloat(e.target.value);
      document.getElementById("val-text-y").textContent = `${cur().yMm.toFixed(1)} mm`;
      scheduleFieldRecompute();
    });

    // Isohypsen & Visual Style
    document.getElementById("sl-levels").addEventListener("input", (e) => {
      state.levels = parseInt(e.target.value, 10);
      document.getElementById("val-levels").textContent = `${state.levels}`;
      scheduleContoursRecompute();
    });
    document.getElementById("sl-roundness").addEventListener("input", (e) => {
      state.roundness = parseInt(e.target.value, 10);
      document.getElementById("val-roundness").textContent = `${state.roundness}%`;
      scheduleRoundnessRecompute();
    });
    document.getElementById("sl-stroke").addEventListener("input", (e) => {
      state.strokeMm = parseFloat(e.target.value);
      document.getElementById("val-stroke").textContent = `${state.strokeMm.toFixed(2)} mm`;
      scheduleRenderOnly();
    });
    document.getElementById("sel-line-style").addEventListener("change", (e) => {
      state.lineStyle = e.target.value;
      scheduleContoursRecompute();
    });
    document.getElementById("sl-terra-pct").addEventListener("input", (e) => {
      state.terraPct = parseInt(e.target.value, 10);
      document.getElementById("val-terra-pct").textContent = `${state.terraPct}%`;
      scheduleContoursRecompute();
    });

    // Palettes & Color Pickers
    document.querySelectorAll(".swatch-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pal = PALETTES[btn.dataset.palette];
        if (!pal) return;
        state.colorBg = pal.bg;
        state.colorLine = pal.line;
        state.colorAccent = pal.accent;
        document.getElementById("col-bg").value = pal.bg;
        document.getElementById("col-line").value = pal.line;
        document.getElementById("col-accent").value = pal.accent;
        document.querySelectorAll(".swatch-btn").forEach((b) => b.classList.toggle("active", b === btn));
        scheduleRenderOnly();
      });
    });

    document.getElementById("col-bg").addEventListener("input", (e) => {
      state.colorBg = e.target.value;
      scheduleRenderOnly();
    });
    document.getElementById("col-line").addEventListener("input", (e) => {
      state.colorLine = e.target.value;
      scheduleRenderOnly();
    });
    document.getElementById("col-accent").addEventListener("input", (e) => {
      state.colorAccent = e.target.value;
      scheduleRenderOnly();
    });

    // Book Format
    document.getElementById("sl-spine").addEventListener("input", (e) => {
      const prevFrontCx = getFrontCenterX();
      state.spineMm = parseInt(e.target.value, 10);
      document.getElementById("val-spine").textContent = `${state.spineMm} mm`;
      // Keep front text centered relative to front cover shift
      state.texts.front.xMm += getFrontCenterX() - prevFrontCx;
      syncSlotControlsToUI();
      scheduleFullRecompute();
    });
    document.getElementById("sl-bleed").addEventListener("input", (e) => {
      const prevFrontCx = getFrontCenterX();
      const prevBackCx = getBackCenterX();
      const prevCy = getTotalH() / 2;
      state.bleedMm = parseInt(e.target.value, 10);
      document.getElementById("val-bleed").textContent = `${state.bleedMm} mm`;
      state.texts.front.xMm += getFrontCenterX() - prevFrontCx;
      state.texts.back.xMm += getBackCenterX() - prevBackCx;
      state.texts.front.yMm += getTotalH() / 2 - prevCy;
      state.texts.back.yMm += getTotalH() / 2 - prevCy;
      syncSlotControlsToUI();
      scheduleFullRecompute();
    });
    document.getElementById("chk-guides").addEventListener("change", (e) => {
      state.showGuides = e.target.checked;
      scheduleRenderOnly();
    });
    document.getElementById("chk-export-guides").addEventListener("change", (e) => {
      state.exportGuides = e.target.checked;
    });

    // Share & Exports
    document.getElementById("btn-share").addEventListener("click", copyShareLink);
    document.getElementById("btn-export-svg").addEventListener("click", exportHighResSVG);
    document.getElementById("btn-export-png").addEventListener("click", exportPNG);

    window.addEventListener("hashchange", () => {
      if (loadStateFromUrlHash()) {
        syncAllControlsToUI();
        scheduleFullRecompute();
      }
    });
    window.addEventListener("resize", scheduleRenderOnly);
  }

  // ------------------------------------------------------------------------
  // Shareable Link State Serialization (#s=<base64url-json>)
  // Preserves all map, 3D text, contour, color, and book-format settings.
  // ------------------------------------------------------------------------
  function utf8ToBase64Url(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function base64UrlToUtf8(b64u) {
    let b64 = b64u.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function roundNum(v, dec) {
    const m = Math.pow(10, dec);
    return Math.round(v * m) / m;
  }

  function encodeStateToHash() {
    const packSlot = (s) => ({
      en: s.enabled ? 1 : 0,
      tx: s.text,
      x: roundNum(s.xMm, 1),
      y: roundNum(s.yMm, 1),
      z: roundNum(s.zPct, 1),
      bm: s.blendMode,
      ol: s.showOutline ? 1 : 0,
      pd: roundNum(s.padMm, 1),
      st: s.sharpText ? 1 : 0,
      os: s.overlayStyle,
      oo: s.overlayOpacity,
      bp: s.blendPct,
      sl: roundNum(s.slopeMm, 1),
      sz: s.sizeMm,
      tr: roundNum(s.trackMm, 1),
      fn: s.font,
      wt: s.weight,
    });

    const payload = {
      v: 1,
      vw: state.view,
      la: roundNum(state.lat, 5),
      lo: roundNum(state.lon, 5),
      zm: roundNum(state.zoom, 2),
      sm: state.terrainSmooth,
      ex: roundNum(state.exag3d, 2),
      sp: state.spineMm,
      bl: state.bleedMm,
      gd: state.showGuides ? 1 : 0,
      eg: state.exportGuides ? 1 : 0,
      lv: state.levels,
      rn: state.roundness,
      sw: roundNum(state.strokeMm, 2),
      ls: state.lineStyle,
      tp: state.terraPct,
      cb: state.colorBg,
      cl: state.colorLine,
      ca: state.colorAccent,
      c3: state.show3dContours ? 1 : 0,
      g3: state.show3dGhost ? 1 : 0,
      as: state.activeSlot,
      cy: roundNum(state.camYaw, 3),
      cp: roundNum(state.camPitch, 3),
      cd: roundNum(state.camDist, 2),
      f: packSlot(state.texts.front),
      b: packSlot(state.texts.back),
    };

    return "#s=" + utf8ToBase64Url(JSON.stringify(payload));
  }

  function loadStateFromUrlHash() {
    const hash = window.location.hash || "";
    const m = hash.match(/[#&]s=([A-Za-z0-9_-]+)/);
    if (!m) return false;
    try {
      const p = JSON.parse(base64UrlToUtf8(m[1]));
      if (!p || typeof p !== "object") return false;

      const num = (v, fb, lo, hi) =>
        typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fb;
      const hex = (v, fb) => (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v : fb);

      if (p.vw === "split" || p.vw === "2d" || p.vw === "3d") state.view = p.vw;
      state.lat = num(p.la, state.lat, -20, 1);
      state.lon = num(p.lo, state.lon, -83, -66);
      state.zoom = num(p.zm, state.zoom, 7.0, 13.5);
      state.terrainSmooth = Math.round(num(p.sm, state.terrainSmooth, 0, 12));
      state.exag3d = num(p.ex, state.exag3d, 0.4, 3.5);
      state.spineMm = Math.round(num(p.sp, state.spineMm, 8, 40));
      state.bleedMm = Math.round(num(p.bl, state.bleedMm, 0, 20));
      if (p.gd !== undefined) state.showGuides = !!p.gd;
      if (p.eg !== undefined) state.exportGuides = !!p.eg;
      state.levels = Math.round(num(p.lv, state.levels, 5, 36));
      state.roundness = Math.round(num(p.rn, state.roundness, 0, 100));
      state.strokeMm = num(p.sw, state.strokeMm, 0.15, 0.90);
      if (p.ls === "smooth" || p.ls === "terrace") state.lineStyle = p.ls;
      state.terraPct = Math.round(num(p.tp, state.terraPct, 0, 45));
      state.colorBg = hex(p.cb, state.colorBg);
      state.colorLine = hex(p.cl, state.colorLine);
      state.colorAccent = hex(p.ca, state.colorAccent);
      if (p.c3 !== undefined) state.show3dContours = !!p.c3;
      if (p.g3 !== undefined) state.show3dGhost = !!p.g3;
      if (p.as === "front" || p.as === "back") state.activeSlot = p.as;
      state.camYaw = num(p.cy, state.camYaw, -6.3, 6.3);
      state.camPitch = num(p.cp, state.camPitch, 0.18, 1.48);
      state.camDist = num(p.cd, state.camDist, 1.05, 5.0);

      const unpackSlot = (src, dst) => {
        if (!src || typeof src !== "object") return;
        if (src.en !== undefined) dst.enabled = !!src.en;
        if (typeof src.tx === "string") dst.text = src.tx.slice(0, 24);
        dst.xMm = num(src.x, dst.xMm, 10, getTotalW() - 10);
        dst.yMm = num(src.y, dst.yMm, 10, getTotalH() - 10);
        dst.zPct = num(src.z, dst.zPct, 0, 115);
        if (["cleancut", "union", "terrace", "additive", "overlay"].includes(src.bm)) dst.blendMode = src.bm;
        if (src.ol !== undefined) dst.showOutline = !!src.ol;
        dst.padMm = num(src.pd, dst.padMm, 0, 8);
        if (src.st !== undefined) dst.sharpText = !!src.st;
        if (["solid", "accent", "bg", "bg-outline", "outline"].includes(src.os)) dst.overlayStyle = src.os;
        dst.overlayOpacity = Math.round(num(src.oo, dst.overlayOpacity, 10, 100));
        dst.blendPct = Math.round(num(src.bp, dst.blendPct, 0, 45));
        dst.slopeMm = num(src.sl, dst.slopeMm, 0.5, 20);
        dst.sizeMm = Math.round(num(src.sz, dst.sizeMm, 16, 90));
        dst.trackMm = num(src.tr, dst.trackMm, 0, 32);
        if (FONT_FAMILIES[src.fn]) dst.font = src.fn;
        if (["400", "600", "700", "800"].includes(String(src.wt))) dst.weight = String(src.wt);
      };

      unpackSlot(p.f, state.texts.front);
      unpackSlot(p.b, state.texts.back);
      return true;
    } catch (err) {
      return false;
    }
  }

  function syncAllControlsToUI() {
    // View tabs
    document.querySelectorAll(".tab-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === state.view);
    });
    document.getElementById("stage").className = `stage view-${state.view}`;

    // Map & 3D controls
    document.getElementById("sl-zoom").value = state.zoom.toFixed(2);
    document.getElementById("val-zoom").textContent = state.zoom.toFixed(1);
    document.getElementById("zoom-readout").textContent = `z ${state.zoom.toFixed(1)}`;
    document.getElementById("sl-smooth").value = state.terrainSmooth;
    document.getElementById("val-smooth").textContent = `${state.terrainSmooth}`;
    document.getElementById("sl-exag").value = state.exag3d;
    document.getElementById("val-exag").textContent = `${state.exag3d.toFixed(1)}×`;
    document.getElementById("chk-3d-contours").checked = state.show3dContours;
    document.getElementById("chk-3d-ghost").checked = state.show3dGhost;

    // Highlight matching preset if coordinates match closely
    document.querySelectorAll(".preset-btn").forEach((b) => {
      const p = PRESETS[b.dataset.preset];
      const match = p && Math.abs(p.lat - state.lat) < 0.01 && Math.abs(p.lon - state.lon) < 0.01;
      b.classList.toggle("active", !!match);
    });

    // Isohypsen & Style
    document.getElementById("sl-levels").value = state.levels;
    document.getElementById("val-levels").textContent = `${state.levels}`;
    document.getElementById("sl-roundness").value = state.roundness;
    document.getElementById("val-roundness").textContent = `${state.roundness}%`;
    document.getElementById("sl-stroke").value = state.strokeMm;
    document.getElementById("val-stroke").textContent = `${state.strokeMm.toFixed(2)} mm`;
    document.getElementById("sel-line-style").value = state.lineStyle;
    document.getElementById("sl-terra-pct").value = state.terraPct;
    document.getElementById("val-terra-pct").textContent = `${state.terraPct}%`;

    // Colors & Swatches
    document.getElementById("col-bg").value = state.colorBg;
    document.getElementById("col-line").value = state.colorLine;
    document.getElementById("col-accent").value = state.colorAccent;
    document.querySelectorAll(".swatch-btn").forEach((b) => {
      const pal = PALETTES[b.dataset.palette];
      const match = pal &&
        pal.bg.toLowerCase() === state.colorBg.toLowerCase() &&
        pal.line.toLowerCase() === state.colorLine.toLowerCase() &&
        pal.accent.toLowerCase() === state.colorAccent.toLowerCase();
      b.classList.toggle("active", !!match);
    });

    // Book format
    document.getElementById("sl-spine").value = state.spineMm;
    document.getElementById("val-spine").textContent = `${state.spineMm} mm`;
    document.getElementById("sl-bleed").value = state.bleedMm;
    document.getElementById("val-bleed").textContent = `${state.bleedMm} mm`;
    document.getElementById("chk-guides").checked = state.showGuides;
    document.getElementById("chk-export-guides").checked = state.exportGuides;

    // Active text slot & controls
    document.querySelectorAll(".seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.textSlot === state.activeSlot);
    });
    syncSlotControlsToUI();
  }

  let shareToastTimer = null;

  function copyShareLink() {
    const hash = encodeStateToHash();
    const baseUrl = window.location.href.split("#")[0];
    const fullUrl = baseUrl + hash;

    try {
      window.history.replaceState(null, "", hash);
    } catch (_) {
      window.location.hash = hash;
    }

    const showCopied = () => {
      const btn = document.getElementById("btn-share");
      btn.textContent = "Link kopiert ✓";
      btn.classList.add("copied");
      clearTimeout(shareToastTimer);
      shareToastTimer = setTimeout(() => {
        btn.textContent = "Link teilen";
        btn.classList.remove("copied");
      }, 2200);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(fullUrl).then(showCopied).catch(() => {
        fallbackCopyText(fullUrl);
        showCopied();
      });
    } else {
      fallbackCopyText(fullUrl);
      showCopied();
    }
  }

  function fallbackCopyText(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (_) {}
    document.body.removeChild(ta);
  }

  // ------------------------------------------------------------------------
  // Bootstrap
  // ------------------------------------------------------------------------
  initWebGL();
  loadStateFromUrlHash();
  bindUI();
  syncAllControlsToUI();
  scheduleFullRecompute();
})();
