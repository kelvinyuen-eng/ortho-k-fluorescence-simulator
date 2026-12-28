"use strict";
/*
 * Ortho-K / RGP fluorescence pattern simulator.
 *
 * Model summary
 * -------------
 * Cornea: toric conic. Each meridian has apical radius R = 337.5 / K(mm) and the
 * same eccentricity e; sag follows the conic formula. K varies sinusoidally
 * between flat and steep meridians.
 *
 * Lens (ortho-k): four-zone reverse-geometry APPROXIMATION — base optic
 * (treatment) zone, reverse (fitting) zone, alignment zone, peripheral zone.
 * Manufacturers do not publish zone radii/sags, so zone powers are derived
 * from the order parameters (Ref-K, target, CVA, EV) with documented offsets.
 * Lens (RGP): spherical base curve + flattened peripheral curve.
 *
 * The lens is seated so the minimum tear-layer thickness (TLT) is ~3 µm
 * (touch point), then TLT(x,y) = corneal sag - lens sag + seating offset.
 * Fluorescein colour maps TLT: dark = bearing, bright green = pooling.
 *
 * This is an educational approximation, not a medical device.
 */

var KERATOMETRIC = 337.5; // mm·D

/* ---------------- pure helpers (also unit-tested under Node) ---------------- */

function radiusFromK(kD) { return KERATOMETRIC / kD; }
function kFromRadius(rMm) { return KERATOMETRIC / rMm; }

/** Guide rule: OAD = 95% of HVID, not larger; snapped down to 0.1 mm steps
 *  within the available 10.0–11.6 mm range. */
function suggestOAD(hvid) {
  var raw = 0.95 * hvid;
  var snapped = Math.floor(raw * 10 + 1e-9) / 10;
  return Math.min(11.6, Math.max(10.0, snapped));
}
function coveragePct(oad, hvid) { return (oad / hvid) * 100; }

/** Guide rule: Ref-K from the flattest K / flattest Sim-K. */
function suggestRefK(flatK, steepK) { return Math.min(flatK, steepK); }

/** Vertex-distance conversion of a spectacle power to the corneal plane. */
function vertexConvert(powerD, vertexMm) {
  var d = vertexMm / 1000;
  return powerD / (1 - d * powerD);
}

/** Toric asymmetricity band from 7 mm-zone corneal power difference (guide). */
function asymmetricityBand(pd7) {
  if (pd7 <= 1.50) return "spherical dK-4";
  if (pd7 < 2.00) return "A1";
  if (pd7 < 2.50) return "A2";
  if (pd7 < 3.00) return "A3";
  if (pd7 < 3.50) return "A4";
  if (pd7 < 4.00) return "A5";
  return "beyond A5 (>4.00 D)";
}

function conicSag(r, R, e) {
  var q = 1 - e * e;
  var inside = 1 - (q * r * r) / (R * R);
  if (inside <= 0) return (r * r) / (2 * R); // fallback, outside model range
  return (r * r / R) / (1 + Math.sqrt(inside));
}
function sphereSag(r, R) { return conicSag(r, R, 0); }

/* ---------------- geometry ---------------- */

/** Corneal sag (mm, posterior positive) at polar coords (r mm, theta rad). */
function corneaSag(r, theta, cornea) {
  var axisRad = (cornea.axis * Math.PI) / 180;
  var s = Math.sin(theta - axisRad);
  var k = cornea.flatK + (cornea.steepK - cornea.flatK) * s * s;
  return conicSag(r, radiusFromK(k), cornea.ecc);
}

/**
 * Lens back-surface sag (mm) at radius r from lens centre.
 * Zones are spherical segments joined continuously (offset at each boundary).
 * Returns null outside the lens.
 */
function lensSag(r, lens) {
  if (r > lens.radius) return null;
  var zones = lens.zones; // [{to: outer radius mm, R: radius mm, offset}]
  for (var i = 0; i < zones.length; i++) {
    if (r <= zones[i].to || i === zones.length - 1) {
      return zones[i].offset + sphereSag(r, zones[i].R);
    }
  }
  return null;
}

function buildZones(specs) {
  // specs: [{to, powerD}] or [{to, R}]; offsets enforce sag continuity.
  var zones = [], offset = 0, prevTo = 0, prevR = null, prevOffset = 0;
  specs.forEach(function (s, i) {
    var R = s.R != null ? s.R : radiusFromK(s.powerD);
    if (i === 0) { offset = 0; }
    else {
      offset = prevOffset + sphereSag(prevTo, prevR) - sphereSag(prevTo, R);
    }
    zones.push({ to: s.to, R: R, offset: offset });
    prevTo = s.to; prevR = R; prevOffset = offset;
  });
  return zones;
}

/**
 * Build the ortho-k lens approximation from order parameters.
 * Zone powers (documented assumptions, not manufacturer data):
 *  - base optic zone: Ref-K + target − Jessen (flatter than cornea)
 *  - reverse zone:    Ref-K + 1.00 D (steeper than cornea, tear reservoir)
 *  - alignment zone:  Ref-K − 1.25 D (matches eccentric peripheral cornea)
 *  - peripheral zone: alignment − 7.00 D (edge lift)
 * CVA shifts the base optic zone sag by ∓10 µm (central volume), EV shifts the
 * peripheral zone by ±10 µm (edge elevation).
 */
function buildOrthoKLens(p) {
  var radius = p.oad / 2;
  var bcD = p.refK + p.target - p.jessen;
  var zones = buildZones([
    { to: 3.0, powerD: bcD },
    { to: 3.9, powerD: p.refK + 1.0 },
    { to: Math.max(4.0, radius - 0.4), powerD: p.refK - 1.25 },
    { to: radius, powerD: p.refK - 8.25 }
  ]);
  // CVA: +10 µm central volume = base optic zone vaulted 10 µm further from
  // cornea (sag offset reduced); EV: +10 µm raises the edge similarly.
  zones[0].offset -= p.cva / 1000;
  zones[zones.length - 1].offset -= p.ev / 1000;
  return { radius: radius, zones: zones, bcD: bcD };
}

function buildRgpLens(p) {
  var radius = p.rgpDia / 2;
  var zones = buildZones([
    { to: Math.max(1, radius - 1.0), R: p.rgpBc },
    { to: Math.max(1.2, radius - 0.4), R: p.rgpBc + 0.5 },
    { to: radius, R: p.rgpBc + 1.1 }
  ]);
  return { radius: radius, zones: zones, bcD: kFromRadius(p.rgpBc) };
}

/**
 * Tear-layer thickness field. Lens centre may be decentred by (decX, decY).
 * Seating: shift lens so minimum TLT over the lens footprint is ~3 µm.
 * Returns { tltAt(x,y)->µm|null, seatMm }.
 */
function makeTltField(cornea, lens, decX, decY) {
  function rawClearanceMm(x, y) {
    var lx = x - decX, ly = y - decY;
    var lr = Math.hypot(lx, ly);
    var ls = lensSag(lr, lens);
    if (ls == null) return null;
    var cr = Math.hypot(x, y);
    var cs = corneaSag(cr, Math.atan2(y, x), cornea);
    return cs - ls;
  }
  // Seat on the optic/alignment zones only — the peripheral (edge-lift) zone
  // must not be the touch point.
  var seatRadius = Math.max(1, lens.radius - 0.4);
  var min = Infinity;
  for (var i = -40; i <= 40; i++) {
    for (var j = -40; j <= 40; j++) {
      var sx = (i / 40) * seatRadius, sy = (j / 40) * seatRadius;
      if (Math.hypot(sx, sy) > seatRadius) continue;
      var c = rawClearanceMm(sx + decX, sy + decY);
      if (c != null && c < min) min = c;
    }
  }
  var seat = 0.003 - min; // mm added so min TLT = 3 µm
  return {
    seatMm: seat,
    tltAt: function (x, y) {
      var c = rawClearanceMm(x, y);
      return c == null ? null : (c + seat) * 1000; // µm
    }
  };
}

/* ---------------- metrics & assessment ---------------- */

function profileMetrics(field, lens, decX) {
  // Sample TLT along horizontal meridian through corneal centre.
  var pts = [];
  for (var x = -lens.radius - 0.5; x <= lens.radius + 0.5; x += 0.02) {
    pts.push({ x: x, tlt: field.tltAt(x, 0) });
  }
  // Central bearing: contiguous width around lens centre with TLT < 12 µm.
  var bearing = 0;
  pts.forEach(function (p) {
    if (p.tlt != null && Math.abs(p.x - decX) < 3.0 && p.tlt < 18) bearing += 0.02;
  });
  // Edge lift width: from each edge inward while TLT > 25 µm (average sides).
  function edgeWidth(side) {
    var w = 0;
    for (var d = 0; d < 0.8; d += 0.02) {
      var x = decX + side * (lens.radius - d);
      var t = field.tltAt(x, 0);
      if (t != null && t > 35) w += 0.02; else break;
    }
    return w;
  }
  // Alignment-zone evenness: SD of TLT between r 4.0 and radius−0.4 (both sides).
  var vals = [];
  pts.forEach(function (p) {
    var r = Math.abs(p.x - decX);
    if (p.tlt != null && r >= 4.0 && r <= lens.radius - 0.4) vals.push(p.tlt);
  });
  var mean = vals.length ? vals.reduce(function (a, b) { return a + b; }, 0) / vals.length : 0;
  var sd = vals.length
    ? Math.sqrt(vals.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / vals.length)
    : 0;
  var centre = field.tltAt(decX, 0);
  var maxTlt = 0;
  pts.forEach(function (p) { if (p.tlt != null && p.tlt > maxTlt) maxTlt = p.tlt; });
  return {
    pts: pts,
    centralBearingMm: bearing,
    edgeLiftMm: (edgeWidth(1) + edgeWidth(-1)) / 2,
    alignmentMeanUm: mean,
    alignmentSdUm: sd,
    centreTltUm: centre,
    maxTltUm: maxTlt
  };
}

function assess(p, cornea, lens, m) {
  var checks = [];
  function add(status, title, detail) { checks.push({ status: status, title: title, detail: detail }); }

  if (p.mode === "dk4") {
    var cov = coveragePct(p.oad, cornea.hvid);
    add(cov <= 95 ? (cov >= 90 ? "pass" : "warn") : "fail",
      "Coverage " + cov.toFixed(1) + "% of HVID (guide: ≤95%, OAD ≈ 95% of HVID)",
      "Suggested OAD " + suggestOAD(cornea.hvid).toFixed(1) + " mm for HVID " +
      cornea.hvid.toFixed(1) + " mm; chosen " + p.oad.toFixed(1) + " mm." +
      (cov < 90 ? " Well under 95% — expect more movement / decentration." : ""));

    var refDiff = p.refK - suggestRefK(cornea.flatK, cornea.steepK);
    add(Math.abs(refDiff) <= 0.25 ? "pass" : "warn",
      "Ref-K " + p.refK.toFixed(2) + " D vs flattest K " + suggestRefK(cornea.flatK, cornea.steepK).toFixed(2) + " D",
      refDiff > 0.25
        ? "Steeper than flat K — guide advises one step looser than optimal to avoid tight fitting."
        : "Guide: select Ref-K from flattest K / flattest Sim-K; try one step looser to avoid tight fitting.");

    add(m.centralBearingMm >= 3 && m.centralBearingMm <= 4 ? "pass" : "warn",
      "Central bearing ≈ " + m.centralBearingMm.toFixed(1) + " mm (guide optimal 3–4 mm)",
      m.centreTltUm > 25
        ? "Central pooling in simulation — guide suggests CVA −10 µm when central pooling occurs."
        : "Read from simulated tear layer (TLT < 18 µm within the optic zone).");

    add(m.edgeLiftMm >= 0.3 && m.edgeLiftMm <= 0.55 ? "pass" : "warn",
      "Edge-lift width ≈ " + m.edgeLiftMm.toFixed(2) + " mm (guide ≈ 0.4 mm)",
      m.edgeLiftMm < 0.3
        ? "Narrow edge lift — consider EV +10 µm or a looser Ref-K step."
        : m.edgeLiftMm > 0.55
          ? "Wide edge lift — consider EV −10 µm if excessive / bubble ingress."
          : "Peripheral zone width under slit-lamp observation should be about 0.4 mm.");

    add(m.alignmentSdUm <= 15 ? "pass" : "warn",
      "Alignment tear layer mean " + m.alignmentMeanUm.toFixed(0) + " µm, SD " + m.alignmentSdUm.toFixed(0) + " µm",
      "Guide: tear layer evenly distributed beneath the alignment zone (anchor vs elevation point).");

    var sphEffect = Math.abs(p.target);
    add(sphEffect <= 5.0 ? "pass" : "warn",
      "Sphere effect " + sphEffect.toFixed(2) + " D (guide suggested range ≤ 5.00 D)",
      "Suggested treatment range: sphere to −5.00 D, cylinder to −1.50 D, K 39.0–46.5 D.");
    add(Math.abs(cornea.rxCyl) <= 1.5 ? "pass" : "warn",
      "Refractive cylinder " + cornea.rxCyl.toFixed(2) + " D (spherical dK-4 suggested ≤ 1.50 D)",
      "Beyond this, consider the toric design (effect to −4.00 DC).");
    var kIn = cornea.flatK >= 39 && cornea.steepK <= 46.5;
    add(kIn ? "pass" : "warn",
      "Keratometry " + cornea.flatK.toFixed(2) + " / " + cornea.steepK.toFixed(2) + " D (guide 39.0–46.5 D)",
      kIn ? "Within suggested range." : "Outside the guide's suggested keratometry range.");

    // 7 mm-zone power difference estimate: corneal cyl scaled for peripheral
    // flattening difference between meridians (rough proxy — measure on the
    // tangential map for real fitting).
    var pd7 = Math.abs(cornea.steepK - cornea.flatK) * (1 + 0.35 * cornea.ecc);
    add(pd7 <= 1.5 ? "pass" : "warn",
      "Est. 7 mm-zone power difference ≈ " + pd7.toFixed(2) + " D → " + asymmetricityBand(pd7),
      pd7 > 1.5
        ? "Guide: consider dK-4 Toric when corneal cyl at 7 mm zone > 1.50 DC; band by power difference (A1 <2.00 … A5 <4.00 D). Estimate only — measure S/I/N/T tangential values at 3.5 mm."
        : "Spherical design territory (≤1.50 D). Estimate only — measure on the tangential map.");
  } else {
    var covR = coveragePct(p.rgpDia, cornea.hvid);
    add("pass", "Diameter " + p.rgpDia.toFixed(1) + " mm (" + covR.toFixed(0) + "% of HVID)",
      "Typical RGP diameters sit well inside the limbus; assess movement and lid interaction on eye.");
    add(m.centreTltUm < 12 ? "pass" : "warn",
      "Central tear layer ≈ " + m.centreTltUm.toFixed(0) + " µm",
      m.centreTltUm < 12 ? "Central alignment / light touch." : "Central pooling — base curve may be steep relative to flat K.");
    add(m.edgeLiftMm >= 0.2 ? "pass" : "warn",
      "Edge-lift width ≈ " + m.edgeLiftMm.toFixed(2) + " mm",
      "Adequate edge lift supports tear exchange and lens removal.");
  }
  return checks;
}

function powerOutputs(p, cornea, lens) {
  var rxCornealSph = vertexConvert(cornea.rxSph, cornea.vertex);
  var rxCornealCyl = vertexConvert(cornea.rxSph + cornea.rxCyl, cornea.vertex) - rxCornealSph;
  var out = [];
  out.push(["Rx at corneal plane", rxCornealSph.toFixed(2) + " / " + rxCornealCyl.toFixed(2) + " D"]);
  if (p.mode === "dk4") {
    var flattening = p.refK - lens.bcD; // = |target| + Jessen
    out.push(["Base curve (approx.)", lens.bcD.toFixed(2) + " D  (" + radiusFromK(lens.bcD).toFixed(2) + " mm)"]);
    out.push(["Corneal flattening", flattening.toFixed(2) + " D (target + Jessen " + p.jessen.toFixed(2) + " D)"]);
    out.push(["Lens power (estimate)", (rxCornealSph + flattening).toFixed(2) + " D"]);
    out.push(["Predicted morning residual", (rxCornealSph + flattening).toFixed(2) + " D sphere (before daytime regression)"]);
  } else {
    var tearLens = lens.bcD - cornea.flatK;
    out.push(["Base curve", lens.bcD.toFixed(2) + " D  (" + p.rgpBc.toFixed(2) + " mm)"]);
    out.push(["Tear lens (BC − flat K)", (tearLens >= 0 ? "+" : "") + tearLens.toFixed(2) + " D"]);
    out.push(["Recommended lens power", (rxCornealSph - tearLens).toFixed(2) + " D sphere"]);
    out.push(["Residual cyl (corneal, uncorrected by sphere RGP)",
      (rxCornealCyl + (cornea.steepK - cornea.flatK)).toFixed(2) + " D approx."]);
  }
  return out;
}

/* ---------------- browser UI ---------------- */

function readInputs() {
  function num(id) { return parseFloat(document.getElementById(id).value) || 0; }
  var cornea = {
    flatK: num("flatK"), steepK: num("steepK"), axis: num("axis"), ecc: num("ecc"),
    hvid: num("hvid"), rxSph: num("rxSph"), rxCyl: num("rxCyl"), vertex: num("vertex")
  };
  var p = {
    mode: document.getElementById("tabDk4").classList.contains("active") ? "dk4" : "rgp",
    refK: num("refK"), target: num("target"), oad: num("oad"), jessen: num("jessen"),
    cva: num("cva"), ev: num("ev"), rgpBc: num("rgpBc"), rgpDia: num("rgpDia"),
    decX: num("decX"), decY: num("decY")
  };
  return { cornea: cornea, p: p };
}

function tltColour(tlt) {
  // µm -> fluorescein-like colour: dark bearing -> green pooling -> pale deep.
  if (tlt == null) return null;
  var stops = [
    [0, [8, 32, 16]], [8, [18, 70, 34]], [20, [22, 101, 52]],
    [45, [34, 197, 94]], [80, [134, 239, 172]], [130, [220, 252, 231]]
  ];
  for (var i = 1; i < stops.length; i++) {
    if (tlt <= stops[i][0]) {
      var a = stops[i - 1], b = stops[i];
      var f = (tlt - a[0]) / (b[0] - a[0]);
      return a[1].map(function (v, k) { return Math.round(v + (b[1][k] - v) * f); });
    }
  }
  return stops[stops.length - 1][1];
}

function drawPattern(canvas, cornea, lens, field, p) {
  var ctx = canvas.getContext("2d");
  var W = canvas.width, H = canvas.height;
  var viewR = Math.max(cornea.hvid / 2, lens.radius) + 0.8; // mm half-width
  var scale = (W / 2) / viewR;
  var img = ctx.createImageData(W, H);
  for (var py = 0; py < H; py++) {
    for (var px = 0; px < W; px++) {
      var x = (px - W / 2) / scale, y = (py - H / 2) / scale;
      var idx = (py * W + px) * 4;
      var r = Math.hypot(x, y);
      var col;
      if (r > cornea.hvid / 2) col = [30, 41, 59];           // outside cornea
      else {
        var t = field.tltAt(x, y);
        col = t == null ? [71, 85, 105] : tltColour(t);       // cornea w/o lens vs pattern
      }
      img.data[idx] = col[0]; img.data[idx + 1] = col[1]; img.data[idx + 2] = col[2]; img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  ctx.strokeStyle = "rgba(226,232,240,0.85)"; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(W / 2 + p.decX * scale, H / 2 + p.decY * scale, lens.radius * scale, 0, 2 * Math.PI); ctx.stroke();
  ctx.strokeStyle = "rgba(148,163,184,0.6)";
  ctx.beginPath(); ctx.arc(W / 2, H / 2, (cornea.hvid / 2) * scale, 0, 2 * Math.PI); ctx.stroke();
  ctx.fillStyle = "rgba(226,232,240,0.9)"; ctx.font = "12px system-ui";
  ctx.fillText("lens edge", W / 2 + p.decX * scale + lens.radius * scale * 0.72, H / 2 + p.decY * scale - lens.radius * scale * 0.72);
  ctx.fillText("HVID", W / 2 + (cornea.hvid / 2) * scale * 0.72, H / 2 - (cornea.hvid / 2) * scale * 0.72);
}

function drawProfile(canvas, m, lens, decX) {
  var ctx = canvas.getContext("2d");
  var W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  var xMax = lens.radius + 0.5;
  var yMax = Math.max(60, m.maxTltUm * 1.15);
  function X(x) { return ((x + xMax) / (2 * xMax)) * (W - 50) + 40; }
  function Y(t) { return H - 24 - (t / yMax) * (H - 44); }
  ctx.strokeStyle = "rgba(148,163,184,0.5)"; ctx.fillStyle = "rgba(148,163,184,0.95)";
  ctx.font = "11px system-ui"; ctx.lineWidth = 1;
  [0, 25, 50, 100].forEach(function (t) {
    if (t > yMax) return;
    ctx.beginPath(); ctx.moveTo(40, Y(t)); ctx.lineTo(W - 10, Y(t)); ctx.stroke();
    ctx.fillText(t + "µm", 2, Y(t) + 3);
  });
  ctx.strokeStyle = "#4ade80"; ctx.lineWidth = 2; ctx.beginPath();
  var started = false;
  m.pts.forEach(function (pt) {
    if (pt.tlt == null) { started = false; return; }
    if (!started) { ctx.moveTo(X(pt.x), Y(pt.tlt)); started = true; }
    else ctx.lineTo(X(pt.x), Y(pt.tlt));
  });
  ctx.stroke();
  ctx.strokeStyle = "rgba(226,232,240,0.7)"; ctx.setLineDash([4, 4]);
  [decX - lens.radius, decX + lens.radius].forEach(function (x) {
    ctx.beginPath(); ctx.moveTo(X(x), 8); ctx.lineTo(X(x), H - 24); ctx.stroke();
  });
  ctx.setLineDash([]);
  ctx.fillStyle = "rgba(148,163,184,0.95)";
  ctx.fillText("−" + xMax.toFixed(1) + " mm", 40, H - 8);
  ctx.fillText("+" + xMax.toFixed(1) + " mm", W - 62, H - 8);
}

function render() {
  var inp = readInputs(), cornea = inp.cornea, p = inp.p;
  var lens = p.mode === "dk4" ? buildOrthoKLens(p) : buildRgpLens(p);
  var field = makeTltField(cornea, lens, p.decX, p.decY);
  var m = profileMetrics(field, lens, p.decX);

  document.getElementById("decXVal").textContent = p.decX.toFixed(1);
  document.getElementById("decYVal").textContent = p.decY.toFixed(1);
  document.getElementById("suggestions").textContent =
    "Guide suggestions: Ref-K " + suggestRefK(cornea.flatK, cornea.steepK).toFixed(2) +
    " D (= flattest K); OAD " + suggestOAD(cornea.hvid).toFixed(1) + " mm (95% of HVID " +
    cornea.hvid.toFixed(1) + " mm, coverage " + coveragePct(suggestOAD(cornea.hvid), cornea.hvid).toFixed(1) +
    "%). Current coverage " + coveragePct(p.oad, cornea.hvid).toFixed(1) + "%.";

  drawPattern(document.getElementById("pattern"), cornea, lens, field, p);
  drawProfile(document.getElementById("profile"), m, lens, p.decX);

  document.getElementById("powerOut").innerHTML = powerOutputs(p, cornea, lens)
    .map(function (r) { return "<dt>" + r[0] + "</dt><dd>" + r[1] + "</dd>"; }).join("");

  document.getElementById("checks").innerHTML = assess(p, cornea, lens, m)
    .map(function (c) {
      var badge = c.status === "pass" ? "✓ PASS" : c.status === "warn" ? "⚠ WARN" : "✗ FAIL";
      return '<li class="' + c.status + '"><span class="badge">' + badge + "</span>" +
        c.title + '<span class="detail">' + c.detail + "</span></li>";
    }).join("");
}

/* parameter sets: localStorage + JSON export/import */
var LS_KEY = "ortho-k-simulator-sets";
function loadSets() {
  try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch (e) { return {}; }
}
function refreshSetList() {
  var sel = document.getElementById("setList");
  sel.innerHTML = Object.keys(loadSets()).sort()
    .map(function (n) { return '<option value="' + n.replace(/"/g, "&quot;") + '">' + n + "</option>"; }).join("");
}
function collectState() {
  var ids = ["flatK", "steepK", "axis", "ecc", "hvid", "rxSph", "rxCyl", "vertex",
    "refK", "target", "oad", "jessen", "cva", "ev", "rgpBc", "rgpDia", "decX", "decY"];
  var s = { mode: document.getElementById("tabDk4").classList.contains("active") ? "dk4" : "rgp" };
  ids.forEach(function (id) { s[id] = document.getElementById(id).value; });
  return s;
}
function applyState(s) {
  if (!s) return;
  setMode(s.mode === "rgp" ? "rgp" : "dk4");
  Object.keys(s).forEach(function (id) {
    var el = document.getElementById(id);
    if (el && id !== "mode") el.value = s[id];
  });
  render();
}
function setMode(mode) {
  document.getElementById("tabDk4").classList.toggle("active", mode === "dk4");
  document.getElementById("tabRgp").classList.toggle("active", mode === "rgp");
  document.getElementById("dk4Inputs").hidden = mode !== "dk4";
  document.getElementById("rgpInputs").hidden = mode !== "rgp";
}

function init() {
  document.querySelectorAll("input, select").forEach(function (el) {
    el.addEventListener("input", render);
    el.addEventListener("change", render);
  });
  document.getElementById("tabDk4").addEventListener("click", function () { setMode("dk4"); render(); });
  document.getElementById("tabRgp").addEventListener("click", function () { setMode("rgp"); render(); });
  document.getElementById("applyGuide").addEventListener("click", function () {
    var inp = readInputs();
    document.getElementById("refK").value = suggestRefK(inp.cornea.flatK, inp.cornea.steepK).toFixed(2);
    document.getElementById("oad").value = suggestOAD(inp.cornea.hvid).toFixed(1);
    render();
  });
  document.getElementById("saveSet").addEventListener("click", function () {
    var name = document.getElementById("setName").value.trim();
    if (!name) { alert("Give the set a name first."); return; }
    var sets = loadSets(); sets[name] = collectState();
    localStorage.setItem(LS_KEY, JSON.stringify(sets)); refreshSetList();
  });
  document.getElementById("loadSet").addEventListener("click", function () {
    applyState(loadSets()[document.getElementById("setList").value]);
  });
  document.getElementById("deleteSet").addEventListener("click", function () {
    var sets = loadSets(); delete sets[document.getElementById("setList").value];
    localStorage.setItem(LS_KEY, JSON.stringify(sets)); refreshSetList();
  });
  document.getElementById("exportJson").addEventListener("click", function () {
    var blob = new Blob([JSON.stringify(collectState(), null, 2)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "ortho-k-parameters.json"; a.click();
    URL.revokeObjectURL(a.href);
  });
  document.getElementById("importJson").addEventListener("change", function (ev) {
    var f = ev.target.files[0]; if (!f) return;
    f.text().then(function (t) { applyState(JSON.parse(t)); })
      .catch(function () { alert("Could not parse that JSON file."); });
  });
  refreshSetList();
  render();
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", init);
}
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    suggestOAD: suggestOAD, coveragePct: coveragePct, suggestRefK: suggestRefK,
    vertexConvert: vertexConvert, asymmetricityBand: asymmetricityBand,
    buildOrthoKLens: buildOrthoKLens, buildRgpLens: buildRgpLens,
    makeTltField: makeTltField, profileMetrics: profileMetrics,
    assess: assess, powerOutputs: powerOutputs
  };
}
