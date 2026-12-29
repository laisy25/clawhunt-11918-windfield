/* 群岛信风 · SVG particle wind field
 * Reference implementation for ClawHunt #11918.
 * Original code, MIT licensed. No external libraries, no network access.
 *
 * Data is injected by data.js (generated from input/wind.json and
 * input/design-tokens.json by tools/build_data.py), so the page also works
 * when opened directly from disk.
 */
(function () {
  "use strict";

  var SVG_NS = "http://www.w3.org/2000/svg";
  var W = 1600;
  var H = 900;

  var $ = function (id) { return document.getElementById(id); };

  var scene = $("scene");
  var legendList = $("legendList");
  var statusEl = $("status");
  var playBtn = $("playBtn");
  var resetBtn = $("resetBtn");
  var snapBtn = $("snapBtn");
  var countSlider = $("countSlider");
  var countOut = $("countOut");
  var speedSlider = $("speedSlider");
  var speedOut = $("speedOut");
  var seedOut = $("seedOut");
  var countFoot = $("countFoot");

  var data = window.__TASK_DATA || null;

  var S = {
    tokens: null,
    wind: null,
    seed: 11918,
    rng: null,
    particles: [],
    count: 0,
    binCount: 5,
    binColors: [],
    vmax: 2,
    trailPaths: [],
    heads: [],
    headGroup: null,
    paused: false,
    stepCount: 0,
    speedMult: 1,
    acc: 0,
    lastTs: 0,
    rafId: 0,
    pointer: { x: W / 2, y: H / 2, active: false, strength: 0 },
    reducedMotion: false,
    ready: false,
    error: null
  };

  /* ------------------------------------------------------------------ */
  /* deterministic helpers                                               */
  /* ------------------------------------------------------------------ */

  function mulberry32(a) {
    a = a >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function lerp(a, b, t) { return a + (b - a) * t; }

  function roundTo(value, digits) {
    var f = Math.pow(10, digits);
    return Math.round(value * f) / f;
  }

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  var seed = (function () {
    var raw = null;
    try { raw = new URLSearchParams(window.location.search).get("seed"); } catch (err) { raw = null; }
    if (raw === null || raw === "") { return null; }
    var n = Number(raw);
    if (!Number.isFinite(n) || Math.floor(n) !== n || n < 0 || n > 4294967295) { return null; }
    return n >>> 0;
  })();

  function sampleField(x, y) {
    var wind = S.wind;
    var cols = wind.meta.cols;
    var rows = wind.meta.rows;
    var gx = clamp(x, 0, 1) * (cols - 1);
    var gy = clamp(y, 0, 1) * (rows - 1);
    var i = Math.min(cols - 2, Math.floor(gx));
    var j = Math.min(rows - 2, Math.floor(gy));
    var fx = gx - i;
    var fy = gy - j;
    var u00 = wind.u[j][i], u10 = wind.u[j][i + 1];
    var u01 = wind.u[j + 1][i], u11 = wind.u[j + 1][i + 1];
    var v00 = wind.v[j][i], v10 = wind.v[j][i + 1];
    var v01 = wind.v[j + 1][i], v11 = wind.v[j + 1][i + 1];
    var u = lerp(lerp(u00, u10, fx), lerp(u01, u11, fx), fy);
    var v = lerp(lerp(v00, v10, fx), lerp(v01, v11, fx), fy);
    return [u, v];
  }

  function bucketFor(speed) {
    var b = Math.floor((speed / S.vmax) * S.binCount);
    return clamp(b, 0, S.binCount - 1);
  }

  /* ------------------------------------------------------------------ */
  /* static SVG art                                                      */
  /* ------------------------------------------------------------------ */

  function buildArt() {
    var t = S.tokens;
    var p = t.palette;
    var grid = t.basemap.graticule;

    var defs = document.createElementNS(SVG_NS, "defs");
    defs.innerHTML =
      '<linearGradient id="bgGrad" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0" stop-color="' + p.bgTop + '"/>' +
        '<stop offset="1" stop-color="' + p.bgBottom + '"/>' +
      '</linearGradient>' +
      '<radialGradient id="haloGrad" cx="50%" cy="40%" r="72%">' +
        '<stop offset="0" stop-color="' + p.halo + '" stop-opacity="0.55"/>' +
        '<stop offset="0.55" stop-color="' + p.halo + '" stop-opacity="0.18"/>' +
        '<stop offset="1" stop-color="' + p.halo + '" stop-opacity="0"/>' +
      '</radialGradient>' +
      '<pattern id="gridPat" width="' + grid.step + '" height="' + grid.step + '" patternUnits="userSpaceOnUse">' +
        '<path d="M ' + grid.step + ' 0 H 0 V ' + grid.step + '" fill="none" stroke="' + p.grid +
          '" stroke-opacity="' + p.gridOpacity + '" stroke-width="1"/>' +
      '</pattern>' +
      '<clipPath id="clipArt"><rect x="0" y="0" width="' + W + '" height="' + H + '"/></clipPath>';

    var islands = "";
    t.basemap.islands.forEach(function (island) {
      islands += '<path d="' + island.d + '" fill="' + p.islandFill + '" stroke="' + p.islandStroke +
        '" stroke-opacity="' + p.islandStrokeOpacity + '" stroke-width="1.2" stroke-linejoin="round"/>';
    });
    t.basemap.contours.forEach(function (contour) {
      islands += '<path d="' + contour.d + '" fill="none" stroke="' + p.islandStroke +
        '" stroke-opacity="' + contour.opacity + '" stroke-width="1"/>';
    });

    var art = document.createElementNS(SVG_NS, "g");
    art.setAttribute("id", "art");
    art.setAttribute("clip-path", "url(#clipArt)");
    art.innerHTML =
      '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="url(#bgGrad)"/>' +
      '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="url(#haloGrad)"/>' +
      '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="url(#gridPat)"/>' +
      '<g id="basemap">' + islands + '</g>' +
      '<g id="trails"></g>' +
      '<g id="heads"></g>';

    scene.appendChild(defs);
    scene.appendChild(art);
    S.headGroup = $("heads");

    var trails = $("trails");
    var bins = S.tokens.speedBins;
    S.trailPaths = [];
    for (var b = 0; b < S.binCount; b++) {
      var path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", S.binColors[b]);
      path.setAttribute("stroke-opacity", String(bins.trailOpacity[b]));
      path.setAttribute("stroke-width", String(bins.trailWidth[b]));
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      path.setAttribute("d", "");
      trails.appendChild(path);
      S.trailPaths.push(path);
    }
  }

  function buildLegend() {
    legendList.innerHTML = "";
    for (var b = 0; b < S.binCount; b++) {
      var lo = (S.vmax * b) / S.binCount;
      var hi = (S.vmax * (b + 1)) / S.binCount;
      var li = document.createElement("li");
      var sw = document.createElement("span");
      sw.className = "swatch";
      sw.style.background = S.binColors[b];
      var label = document.createElement("span");
      label.textContent = lo.toFixed(1) + "–" + hi.toFixed(1);
      li.appendChild(sw);
      li.appendChild(label);
      legendList.appendChild(li);
    }
  }

  function ensureHeads(n) {
    if (S.heads.length === n) { return; }
    S.headGroup.innerHTML = "";
    S.heads = [];
    var frag = document.createDocumentFragment();
    var bins = S.tokens.speedBins;
    for (var i = 0; i < n; i++) {
      var c = document.createElementNS(SVG_NS, "circle");
      c.setAttribute("r", String(bins.headRadius));
      c.setAttribute("fill", S.binColors[0]);
      c.setAttribute("opacity", String(bins.headOpacity));
      frag.appendChild(c);
      S.heads.push(c);
    }
    S.headGroup.appendChild(frag);
  }

  function applyTokens() {
    var t = S.tokens;
    var p = t.palette;
    var ty = t.typography;
    var root = document.documentElement.style;
    var mobile = window.matchMedia("(max-width: 720px)").matches;
    root.setProperty("--bg-top", p.bgTop);
    root.setProperty("--bg-bottom", p.bgBottom);
    root.setProperty("--ink", p.ink);
    root.setProperty("--muted", p.muted);
    root.setProperty("--accent", p.accent);
    root.setProperty("--panel", p.panel);
    root.setProperty("--panel-border", p.panelBorder);
    root.setProperty("--control-bg", p.controlBg);
    root.setProperty("--control-hover", p.controlHover);
    root.setProperty("--focus", p.focus);
    root.setProperty("--font-sans", ty.fontSans);
    root.setProperty("--font-serif", ty.fontSerif);
    root.setProperty("--font-mono", ty.fontMono);
    root.setProperty("--title-size", (mobile ? ty.titleMobile : ty.titleDesktop) + "px");
    root.setProperty("--subtitle-size", (mobile ? ty.subtitleMobile : ty.subtitleDesktop) + "px");
    root.setProperty("--ui-size", (mobile ? ty.uiMobile : ty.uiDesktop) + "px");
    root.setProperty("--legend-size", (mobile ? ty.legendMobile : ty.legendDesktop) + "px");
  }

  /* ------------------------------------------------------------------ */
  /* simulation                                                          */
  /* ------------------------------------------------------------------ */

  function initialKinematics(particle) {
    var field = sampleField(particle.x, particle.y);
    var scale = S.tokens.particles.scale;
    particle.speed = Math.hypot(field[0], field[1]);
    particle.vx = field[0] * scale * W;
    particle.vy = field[1] * scale * H;
    particle.bucket = bucketFor(particle.speed);
    particle.lastBucket = -1;
  }

  function resetSim(opts) {
    opts = opts || {};
    var tokens = S.tokens;
    if (typeof opts.seed === "number" && Number.isFinite(opts.seed)) {
      S.seed = opts.seed >>> 0;
    }
    var count = (typeof opts.particleCount === "number")
      ? opts.particleCount
      : (S.count || tokens.particles.count);
    var step = tokens.particles.countStep;
    count = clamp(Math.round(count / step) * step, tokens.particles.minCount, tokens.particles.maxCount);

    S.rng = mulberry32(S.seed);
    S.particles = [];
    for (var i = 0; i < count; i++) {
      var x = S.rng();
      var y = S.rng();
      var particle = { x: x, y: y, hist: [[x, y]], speed: 0, vx: 0, vy: 0, bucket: 0, lastBucket: -1 };
      initialKinematics(particle);
      S.particles.push(particle);
    }
    S.count = count;
    S.stepCount = 0;
    S.acc = 0;
    S.pointer.strength = 0;
    S.pointer.active = false;
    ensureHeads(count);
    syncUi();
    render();
    return getState();
  }

  function stepSim(n) {
    var tokens = S.tokens;
    var dt = tokens.particles.dt;
    var scale = tokens.particles.scale;
    var trailPoints = tokens.particles.trailPoints;
    var ptr = S.pointer;
    var pT = tokens.pointer;
    var bins = S.binCount;
    var vmax = S.vmax;
    var particles = S.particles;

    for (var s = 0; s < n; s++) {
      var strength = ptr.strength;
      var active = strength > 1e-7;
      for (var i = 0; i < particles.length; i++) {
        var p = particles[i];
        var field = sampleField(p.x, p.y);
        var ux = field[0];
        var vy = field[1];
        if (active) {
          var dx = p.x * W - ptr.x;
          var dy = p.y * H - ptr.y;
          var r = Math.hypot(dx, dy);
          if (r < pT.radiusPx) {
            var fall = (1 - r / pT.radiusPx) * (1 - r / pT.radiusPx);
            var nx = 0;
            var ny = 0;
            if (r > 1e-6) { nx = dx / r; ny = dy / r; }
            ux += (-ny * pT.tangential - nx * pT.inward) * fall * strength;
            vy += (nx * pT.tangential - ny * pT.inward) * fall * strength;
          }
        }
        p.vx = ux * scale * W;
        p.vy = vy * scale * H;
        var nx2 = p.x + ux * scale * dt;
        var ny2 = p.y + vy * scale * dt;
        var wrapped = false;
        if (nx2 < 0) { nx2 += 1; wrapped = true; }
        else if (nx2 >= 1) { nx2 -= 1; wrapped = true; }
        if (ny2 < 0) { ny2 += 1; wrapped = true; }
        else if (ny2 >= 1) { ny2 -= 1; wrapped = true; }
        p.x = nx2;
        p.y = ny2;
        p.speed = Math.hypot(field[0], field[1]);
        p.bucket = clamp(Math.floor((p.speed / vmax) * bins), 0, bins - 1);
        p.hist.push([nx2, ny2]);
        if (wrapped) {
          p.hist = [[nx2, ny2]];
        } else if (p.hist.length > trailPoints) {
          p.hist.shift();
        }
      }
      if (!ptr.active && ptr.strength > 0) { ptr.strength *= pT.decay; }
      S.stepCount++;
    }
    return S;
  }

  function render() {
    var particles = S.particles;
    var bins = S.binCount;
    var ds = [];
    for (var b = 0; b < bins; b++) { ds.push([]); }
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      var d = ds[p.bucket];
      var hist = p.hist;
      d.push("M", (hist[0][0] * W).toFixed(1), " ", (hist[0][1] * H).toFixed(1));
      for (var k = 1; k < hist.length; k++) {
        d.push("L", (hist[k][0] * W).toFixed(1), " ", (hist[k][1] * H).toFixed(1));
      }
      var head = S.heads[i];
      if (head) {
        head.setAttribute("cx", (p.x * W).toFixed(2));
        head.setAttribute("cy", (p.y * H).toFixed(2));
        if (p.bucket !== p.lastBucket) {
          head.setAttribute("fill", S.binColors[p.bucket]);
          p.lastBucket = p.bucket;
        }
      }
    }
    for (var bi = 0; bi < bins; bi++) {
      S.trailPaths[bi].setAttribute("d", ds[bi].join(""));
    }
  }

  /* ------------------------------------------------------------------ */
  /* UI                                                                  */
  /* ------------------------------------------------------------------ */

  function applyTokenUi() {
    var t = S.tokens;
    countSlider.min = String(t.particles.minCount);
    countSlider.max = String(t.particles.maxCount);
    countSlider.step = String(t.particles.countStep);
    speedSlider.min = String(t.speedMultiplier.min);
    speedSlider.max = String(t.speedMultiplier.max);
    speedSlider.step = String(t.speedMultiplier.step);
    countSlider.value = String(S.count);
    speedSlider.value = String(S.speedMult);
    countOut.textContent = String(S.count);
    speedOut.textContent = "×" + S.speedMult.toFixed(2);
    seedOut.textContent = String(S.seed);
    countFoot.textContent = String(S.count);
  }

  function syncUi() {
    applyTokenUi();
    syncPlay();
    refreshStatus();
  }

  function syncPlay() {
    playBtn.textContent = S.paused ? "播放动画" : "暂停动画";
    playBtn.setAttribute("aria-pressed", String(!S.paused));
  }

  function refreshStatus(extra) {
    if (extra) {
      statusEl.textContent = extra;
      return;
    }
    var parts = [S.paused ? "已暂停" : "播放中", "seed " + S.seed, S.particles.length + " 粒子"];
    if (S.reducedMotion) { parts.push("减弱动效"); }
    statusEl.textContent = parts.join(" · ");
  }

  function pause() {
    S.paused = true;
    S.acc = 0;
    syncPlay();
    refreshStatus();
  }

  function resume() {
    S.paused = false;
    S.acc = 0;
    syncPlay();
    refreshStatus();
  }

  function togglePlay() {
    if (S.paused) { resume(); } else { pause(); }
  }

  /* ------------------------------------------------------------------ */
  /* pointer interaction                                                 */
  /* ------------------------------------------------------------------ */

  function clientToViewBox(clientX, clientY) {
    try {
      var ctm = scene.getScreenCTM();
      if (!ctm) { return { x: W / 2, y: H / 2 }; }
      var pt = scene.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      var mapped = pt.matrixTransform(ctm.inverse());
      return { x: mapped.x, y: mapped.y };
    } catch (err) {
      return { x: W / 2, y: H / 2 };
    }
  }

  function pointerDown(event) {
    if (event.button !== undefined && event.button !== 0) { return; }
    var p = clientToViewBox(event.clientX, event.clientY);
    S.pointer.x = clamp(p.x, 0, W);
    S.pointer.y = clamp(p.y, 0, H);
    S.pointer.active = true;
    S.pointer.strength = 1;
    if (scene.setPointerCapture) {
      try { scene.setPointerCapture(event.pointerId); } catch (err) { /* ignore */ }
    }
    event.preventDefault();
  }

  function pointerMove(event) {
    if (!S.pointer.active) { return; }
    var p = clientToViewBox(event.clientX, event.clientY);
    S.pointer.x = clamp(p.x, 0, W);
    S.pointer.y = clamp(p.y, 0, H);
  }

  function pointerUp() {
    S.pointer.active = false;
  }

  /* ------------------------------------------------------------------ */
  /* snapshot export                                                     */
  /* ------------------------------------------------------------------ */

  function xmlEscape(value) {
    return String(value).replace(/[&<>"]/g, function (c) {
      return c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;";
    });
  }

  function snapshotSVG() {
    var t = S.tokens;
    var p = t.palette;
    var ty = t.typography;
    var snap = t.snapshot;
    var clone = scene.cloneNode(true);
    clone.setAttribute("xmlns", SVG_NS);
    clone.setAttribute("width", String(W));
    clone.setAttribute("height", String(H));
    clone.setAttribute("viewBox", "0 0 " + W + " " + H);

    var hud = document.createElementNS(SVG_NS, "g");
    hud.setAttribute("id", "snapshot-hud");

    var rows = "";
    for (var b = 0; b < S.binCount; b++) {
      var lo = (S.vmax * b) / S.binCount;
      var hi = (S.vmax * (b + 1)) / S.binCount;
      var y = 712 + b * 22;
      rows +=
        '<rect x="1408" y="' + (y - 10) + '" width="12" height="12" rx="2" fill="' + S.binColors[b] + '"/>' +
        '<text x="1536" y="' + y + '" text-anchor="end" font-family="' + xmlEscape(ty.fontSans) +
          '" font-size="12" fill="' + p.muted + '">' + lo.toFixed(1) + "–" + hi.toFixed(1) + "</text>";
    }

    hud.innerHTML =
      '<text x="66" y="62" font-family="' + xmlEscape(ty.fontSans) + '" font-size="11" letter-spacing="2.2" fill="' +
        p.accent + '">VISUAL CODING · SVG 与动画 · 粒子效果</text>' +
      '<text x="64" y="112" font-family="' + xmlEscape(ty.fontSerif) + '" font-size="44" font-weight="600" letter-spacing="3.5" fill="' +
        p.ink + '">' + xmlEscape(snap.title) + "</text>" +
      '<text x="66" y="140" font-family="' + xmlEscape(ty.fontSans) + '" font-size="13" letter-spacing="2.6" fill="' +
        p.muted + '">' + xmlEscape(snap.subtitle) + "</text>" +
      '<text x="1536" y="688" text-anchor="end" font-family="' + xmlEscape(ty.fontSans) + '" font-size="11" fill="' +
        p.muted + '">风速 m/s</text>' + rows +
      '<text x="64" y="862" font-family="' + xmlEscape(ty.fontSans) + '" font-size="11" fill="' + p.muted + '">' +
        xmlEscape(snap.footer) + " · seed " + S.seed + " · " + S.particles.length + " 粒子 · 17×9 合成网格</text>";

    clone.appendChild(hud);
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone);
  }

  function downloadSnapshot() {
    var name = S.tokens.snapshot.fileName.replace("{seed}", String(S.seed));
    var svg = snapshotSVG();
    var blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    refreshStatus("已导出 " + name);
  }

  /* ------------------------------------------------------------------ */
  /* public QA API                                                       */
  /* ------------------------------------------------------------------ */

  function getState() {
    var particles = [];
    for (var i = 0; i < S.particles.length; i++) {
      var p = S.particles[i];
      particles.push({
        x: roundTo(p.x * W, 4),
        y: roundTo(p.y * H, 4),
        vx: roundTo(p.vx, 4),
        vy: roundTo(p.vy, 4),
        speed: roundTo(p.speed, 4),
        bucket: p.bucket
      });
    }
    return {
      version: "1.0",
      ready: S.ready,
      error: S.error,
      width: W,
      height: H,
      seed: S.seed,
      particleCount: S.particles.length,
      paused: S.paused,
      stepCount: S.stepCount,
      speedMultiplier: S.speedMult,
      trailPoints: S.tokens ? S.tokens.particles.trailPoints : 0,
      vmax: S.vmax,
      reducedMotion: S.reducedMotion,
      pointer: {
        x: roundTo(S.pointer.x, 3),
        y: roundTo(S.pointer.y, 3),
        active: S.pointer.active,
        strength: roundTo(S.pointer.strength, 6)
      },
      particles: particles
    };
  }

  function setPointer(opts) {
    opts = opts || {};
    if (typeof opts.x === "number" && Number.isFinite(opts.x)) {
      S.pointer.x = clamp(opts.x, 0, W);
    }
    if (typeof opts.y === "number" && Number.isFinite(opts.y)) {
      S.pointer.y = clamp(opts.y, 0, H);
    }
    if (opts.active === true) {
      S.pointer.active = true;
      S.pointer.strength = 1;
    } else if (opts.active === false) {
      S.pointer.active = false;
    }
    return {
      x: roundTo(S.pointer.x, 3),
      y: roundTo(S.pointer.y, 3),
      active: S.pointer.active,
      strength: roundTo(S.pointer.strength, 6)
    };
  }

  function benchmark(steps) {
    var n = clamp(Math.floor(Number(steps) || 300), 1, 5000);
    var times = new Array(n);
    var t0 = performance.now();
    for (var i = 0; i < n; i++) {
      var a = performance.now();
      stepSim(1);
      render();
      times[i] = performance.now() - a;
    }
    var total = performance.now() - t0;
    var sorted = times.slice().sort(function (a, b) { return a - b; });
    var idx = Math.min(n - 1, Math.floor(n * 0.95));
    return {
      steps: n,
      totalMs: roundTo(total, 3),
      avgMs: roundTo(total / n, 3),
      p95Ms: roundTo(sorted[idx], 3),
      maxMs: roundTo(sorted[n - 1], 3)
    };
  }

  function stepApi(n) {
    var count = clamp(Math.floor(Number(n) || 1), 1, 100000);
    stepSim(count);
    render();
    return getState();
  }

  /* ------------------------------------------------------------------ */
  /* boot                                                                */
  /* ------------------------------------------------------------------ */

  var resolveReady;
  var readyPromise = new Promise(function (resolve) { resolveReady = resolve; });

  window.__windLab = {
    version: "1.0",
    ready: readyPromise,
    getState: getState,
    step: stepApi,
    pause: function () { pause(); return getState(); },
    resume: function () { resume(); return getState(); },
    reset: function (opts) { return resetSim(opts); },
    setPointer: setPointer,
    setSpeed: function (mult) {
      var t = S.tokens.speedMultiplier;
      S.speedMult = clamp(Number(mult) || t.default, t.min, t.max);
      if (speedSlider) { speedSlider.value = String(S.speedMult); }
      speedOut.textContent = "×" + S.speedMult.toFixed(2);
      return S.speedMult;
    },
    snapshotSVG: snapshotSVG,
    benchmark: benchmark
  };

  function frame(ts) {
    if (!S.lastTs) { S.lastTs = ts; }
    var elapsed = Math.min(120, ts - S.lastTs);
    S.lastTs = ts;
    if (!S.paused) {
      S.acc += (elapsed / 1000) * S.speedMult;
      var dt = S.tokens.particles.dt;
      var guard = 0;
      while (S.acc >= dt && guard < 8) {
        stepSim(1);
        S.acc -= dt;
        guard++;
      }
      if (guard >= 8) { S.acc = 0; }
      render();
    }
    S.rafId = window.requestAnimationFrame(frame);
  }

  function boot() {
    if (!data || !data.wind || !data.tokens) {
      S.error = "MISSING_DATA";
      statusEl.textContent = "缺少 data.js：请先运行 python tools/build_data.py 生成。";
      return;
    }
    S.wind = data.wind;
    S.tokens = data.tokens;
    S.binCount = S.tokens.speedBins.count;
    S.binColors = S.tokens.speedBins.colors;
    S.vmax = S.wind.meta.vmax;
    S.seed = (seed === null) ? (S.tokens.particles.seedDefault >>> 0) : seed;
    S.speedMult = S.tokens.speedMultiplier.default;

    applyTokens();
    buildArt();
    buildLegend();
    applyTokenUi();

    var rm = window.matchMedia("(prefers-reduced-motion: reduce)");
    S.reducedMotion = rm.matches;
    if (rm.addEventListener) {
      rm.addEventListener("change", function (ev) {
        S.reducedMotion = ev.matches;
        if (ev.matches) { pause(); } else { refreshStatus(); }
      });
    }
    var narrow = window.matchMedia("(max-width: 720px)");
    if (narrow.addEventListener) {
      narrow.addEventListener("change", applyTokens);
    }

    resetSim({ seed: S.seed, particleCount: S.tokens.particles.count });
    S.paused = false;

    if (S.reducedMotion) {
      S.paused = true;
      stepSim(120);
      render();
    }
    S.ready = true;
    syncUi();

    // controls
    playBtn.addEventListener("click", togglePlay);
    resetBtn.addEventListener("click", function () {
      resetSim();
      refreshStatus("已重置 · seed " + S.seed);
    });
    snapBtn.addEventListener("click", downloadSnapshot);
    countSlider.addEventListener("input", function () {
      resetSim({ particleCount: Number(countSlider.value) });
      refreshStatus();
    });
    speedSlider.addEventListener("input", function () {
      S.speedMult = Number(speedSlider.value);
      speedOut.textContent = "×" + S.speedMult.toFixed(2);
    });

    // pointer
    scene.addEventListener("pointerdown", pointerDown);
    scene.addEventListener("pointermove", pointerMove);
    scene.addEventListener("pointerup", pointerUp);
    scene.addEventListener("pointercancel", pointerUp);
    scene.addEventListener("lostpointercapture", pointerUp);
    window.addEventListener("blur", pointerUp);

    // keyboard
    window.addEventListener("keydown", function (event) {
      if (event.ctrlKey || event.metaKey || event.altKey) { return; }
      var tag = event.target && event.target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") { return; }
      if (event.key === " " || event.code === "Space") {
        if (tag === "BUTTON") { return; }
        event.preventDefault();
        togglePlay();
      } else if (event.key === "r" || event.key === "R") {
        resetSim();
        refreshStatus("已重置 · seed " + S.seed);
      } else if (event.key === "s" || event.key === "S") {
        downloadSnapshot();
      }
    });

    window.requestAnimationFrame(frame);
  }

  try {
    boot();
  } catch (err) {
    S.error = String(err && err.message ? err.message : err);
    S.ready = false;
    if (statusEl) { statusEl.textContent = "初始化失败：" + S.error; }
  }
  resolveReady(!!S.ready);
})();
