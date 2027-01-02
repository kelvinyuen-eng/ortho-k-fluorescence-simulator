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
 * Lens (ortho-k): reverse-geometry APPROXIMATION for several designs
 * (OCUVIQ dK-4, Paragon CRT, Euclid Emerald/MAX, Contex OK E-System,
 * DreamLens, Menicon Bloom Night / Z Night, and a generic custom design).
 * Manufacturers do not publish zone radii/sags, so each design's order
 * parameters are mapped onto spherical/linear zones with documented offsets
 * and sag shifts. Alignment/landing baselines are solved from the demo
 * cornea shape to an alignment kiss, with fitter deviations added on top
 * (see solveAlignmentPower) — see the builder functions and README.
 * Toric designs carry second-meridian parameters (CRT Dual Axis RZD2/LZA2,
 * dK-4 Toric asymmetricity band, Euclid toricity µm, Menicon toric sag
 * differential µm, generic steep-meridian alignment radius) rendered as
 * toric peripheries; Contex/DreamLens are spherical-only here.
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

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
function snap(v, step) { return Math.round((Math.round(v / step) * step) * 100) / 100; }

/** Escape a string for interpolation into innerHTML (text or attribute). */
function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Paragon CRT guide: diameter = HVID − 1.0 mm, rounded to nearest 0.5 mm,
 *  available 9.5–12.0 mm. */
function suggestCrtDiameter(hvid) { return clamp(snap(hvid - 1.0, 0.5), 9.5, 12.0); }

/** Euclid fitting guide (Three Factor Fitting): diameter = HVID − 1.0 mm
 *  (standard OAD shown 10.6 mm). Available range 9.8–11.6 mm per Euclid's
 *  OAD document. Snapped to 0.1 mm for display (assumption). */
function suggestEuclidOAD(hvid) { return clamp(snap(hvid - 1.0, 0.1), 9.8, 11.6); }

/** Contex OK E-System: 10.0–10.6 mm diameters centre best (quick fit guide);
 *  suggestion caps at 10.6 and stays 0.6 mm inside HVID (assumption). */
function suggestContexDiameter(hvid) { return clamp(snap(Math.min(10.6, hvid - 0.6), 0.1), 9.8, 11.0); }

/** DreamLens diameters commonly 10.0 / 10.5 / 10.9 mm; nearest to HVID − 1.0
 *  (sizing rule is an assumption — design is topography-driven). */
function suggestDreamLensDiameter(hvid) {
  var want = hvid - 1.0, best = 10.5;
  [10.0, 10.5, 10.9].forEach(function (d) {
    if (Math.abs(d - want) < Math.abs(best - want)) best = d;
  });
  return best;
}

/** Menicon Bloom Night / Z Night: diameter calculated from corneal diameter
 *  by Easyfit software; HVID − 0.9 mm is an assumption (10.6 mm commonly
 *  reported overall diameter). */
function suggestMeniconDiameter(hvid) { return clamp(snap(hvid - 0.9, 0.1), 9.8, 11.6); }

/** Generic custom: 95% of HVID as a neutral starting point (assumption). */
function suggestGenericDiameter(hvid) { return clamp(snap(0.95 * hvid, 0.1), 9.5, 12.0); }

/** Corneal sag difference (µm) between principal meridians at a chord
 *  diameter (Euclid toric criterion uses elevation difference > 30 µm and
 *  limbus-to-limbus extent ≥ 8 mm). */
function sagDifferenceUm(cornea, chordMm) {
  var r = chordMm / 2;
  var axisRad = (cornea.axis * Math.PI) / 180;
  var flat = corneaSag(r, axisRad, cornea);
  var steep = corneaSag(r, axisRad + Math.PI / 2, cornea);
  return Math.abs(steep - flat) * 1000;
}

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

/** 7 mm-zone power difference (dK-4 asymmetricity input). With imported
 *  topography, sample the tangential power of the reconstructed surface
 *  at r = 3.5 mm on both principal meridians (both sides averaged; the
 *  guide reads this difference off the tangential map). Demo conic only:
 *  rough proxy, corneal cyl scaled for the peripheral flattening
 *  difference between meridians. */
function estimatePd7(cornea) {
  if (cornea.surface) {
    var cf = cornea.surface.centralFit || cornea.surface.fitted;
    var axis = (cf.axis != null ? cf.axis : cornea.axis) * Math.PI / 180;
    function meridianPower(angle) {
      var dx = Math.cos(angle) * 3.5, dy = Math.sin(angle) * 3.5;
      return (tangentialPowerAt(cornea.surface, dx, dy) +
              tangentialPowerAt(cornea.surface, -dx, -dy)) / 2;
    }
    return Math.abs(meridianPower(axis + Math.PI / 2) - meridianPower(axis));
  }
  return Math.abs(cornea.steepK - cornea.flatK) * (1 + 0.35 * cornea.ecc);
}
var DK4_BANDS = ["spherical", "A1", "A2", "A3", "A4", "A5"];
/* Band midpoints of the guide's 7 mm-zone power-difference ranges
 * (spherical ≤1.50, A1 <2.00, A2 <2.50, A3 <3.00, A4 <3.50, A5 <4.00 D).
 * Spherical = no toric differential. */
var DK4_BAND_MIDPOINT_PD = { spherical: 0, A1: 1.75, A2: 2.25, A3: 2.75, A4: 3.25, A5: 3.75 };
function bandForPd7(pd7) {
  if (pd7 <= 1.50) return "spherical";
  if (pd7 < 2.00) return "A1";
  if (pd7 < 2.50) return "A2";
  if (pd7 < 3.00) return "A3";
  if (pd7 < 3.50) return "A4";
  return "A5"; // ≥4.00 is beyond the guide bands; A5 is the largest available
}
/** Effective dK-4 asymmetricity band: the fitter's selection, or (auto /
 *  missing, e.g. legacy saved sets) the band matching the estimated PD. */
function effectiveDk4Band(p, cornea) {
  if (p.dk4Band && DK4_BANDS.indexOf(p.dk4Band) >= 0) return p.dk4Band;
  return cornea ? bandForPd7(estimatePd7(cornea)) : "spherical";
}
/**
 * Steep-meridian sag differential (mm) for a dK-4 toric band — modelling
 * assumption (manufacturer geometry unpublished): the band midpoint PD is
 * converted back to an equivalent central cylinder (dividing out the
 * estimatePd7 scaling), and the differential is the conic sag difference
 * at the outer alignment radius between meridians of flat K and
 * flat K + that cylinder, at the corneal eccentricity. So the band
 * matching the cornea's estimated PD adds almost exactly the cornea's own
 * meridional sag difference there, evening the alignment tear layer;
 * higher band = more steep-meridian sag (tighter on the steep meridian).
 */
function dk4BandSagDiffMm(band, cornea, rOut) {
  var pdMid = DK4_BAND_MIDPOINT_PD[band] || 0;
  if (!pdMid || !cornea) return 0;
  var equivCyl = pdMid / (1 + 0.35 * cornea.ecc);
  var flat = conicSag(rOut, radiusFromK(cornea.flatK), cornea.ecc);
  var steep = conicSag(rOut, radiusFromK(cornea.flatK + equivCyl), cornea.ecc);
  return steep - flat;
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
  /* Imported topography: reconstructed surface overrides the demo conic.
   * Every caller (seating, solved alignment baselines, sag-difference
   * estimates, metrics) therefore works on the measured shape. */
  if (cornea.surface) {
    return surfaceSagXY(cornea.surface, r * Math.cos(theta), r * Math.sin(theta));
  }
  var axisRad = (cornea.axis * Math.PI) / 180;
  var s = Math.sin(theta - axisRad);
  var k = cornea.flatK + (cornea.steepK - cornea.flatK) * s * s;
  return conicSag(r, radiusFromK(k), cornea.ecc);
}

/**
 * Lens back-surface sag (mm) at radius r from lens centre, optionally at
 * angle theta (rad, lens-centred) for toric-periphery designs.
 * Zones are spherical segments (or linear tangent segments when `slope` is
 * set) joined continuously. A zone may carry a sag shift that ramps linearly
 * from shiftStart (at its inner boundary) to shiftEnd (at its outer
 * boundary) — used to map RZD/LZA/e-value steps onto sag without steps in
 * the surface. Toric designs carry zonesFlat/zonesSteep and the sag is
 * interpolated sinusoidally between principal meridians.
 * Returns null outside the lens.
 */
function zoneSagAt(zone, r) {
  var raw = zone.slope != null ? zone.slope * r : sphereSag(r, zone.R);
  var span = Math.max(1e-6, zone.to - zone.from);
  var f = clamp((r - zone.from) / span, 0, 1);
  var shift = (zone.shiftStart || 0) + ((zone.shiftEnd || 0) - (zone.shiftStart || 0)) * f;
  return zone.offset + raw + shift;
}
function zonesSag(r, zones) {
  for (var i = 0; i < zones.length; i++) {
    if (r <= zones[i].to || i === zones.length - 1) return zoneSagAt(zones[i], r);
  }
  return null;
}
function lensSag(r, lens, theta) {
  if (r > lens.radius) return null;
  if (lens.zonesFlat && lens.zonesSteep && theta != null) {
    var s = Math.sin(theta - (lens.toricAxisRad || 0));
    var flat = zonesSag(r, lens.zonesFlat);
    var steep = zonesSag(r, lens.zonesSteep);
    return flat + (steep - flat) * s * s;
  }
  return zonesSag(r, lens.zones);
}

function buildZones(specs) {
  // specs: [{to, powerD}|{to, R}|{to, slope}, shiftStart?, shiftEnd?]
  // offsets enforce sag continuity at each boundary (before shifts, which
  // are themselves continuous when neighbouring zones share boundary values).
  var zones = [], prevTo = 0, prevZone = null;
  specs.forEach(function (s, i) {
    var zone = {
      from: prevTo, to: s.to,
      R: s.slope != null ? null : (s.R != null ? s.R : radiusFromK(s.powerD)),
      slope: s.slope != null ? s.slope : null,
      offset: 0,
      shiftStart: s.shiftStart || 0, shiftEnd: s.shiftEnd || 0
    };
    if (i > 0) {
      var rawHere = zone.slope != null ? zone.slope * prevTo : sphereSag(prevTo, zone.R);
      zone.offset = zoneSagAt(prevZone, prevTo) - zone.shiftStart - rawHere;
    }
    zones.push(zone);
    prevTo = s.to; prevZone = zone;
  });
  return zones;
}

/* ---------------- corneal topography import & reconstruction ----------------
 *
 * Keratron (Optikon Scout/Piccolo/Nova) context: 28 Placido rings × 256
 * meridians, analysis radius ~5.0 mm. The native binary elevation export
 * (.ZLB, with companion .XLB per-point radii) was verified against a real
 * Scout 5.1.0 export on 2026-12-30 and is parsed by parseKeratronZlb()
 * below. Generic text formats are also handled:
 *   - cartesian elevation: x, y (mm), z sag/elevation (µm or mm)
 *   - polar long format: angle (deg), radius (mm), value
 *   - polar matrix: rows = rings, columns = meridians
 *   - curvature/power grids (axial or tangential, D or mm radius) in any of
 *     the above layouts, reconstructed by slope integration (approximate;
 *     elevation import is preferred)
 * Everything is processed locally in the browser; nothing is uploaded.
 *
 * Coordinates: x right, y up (superior), z = sag depth posterior-positive
 * in mm after conversion, normalised so sag at the corneal centre is 0.
 * Sign convention is selectable for elevation-height (anterior-positive)
 * exports. See data/topography-format.md.
 */

function topoError(msg) { return new Error(msg); }

function isKeratronBinaryName(name) {
  return /\.(xlb|zlb)$/i.test(name || "");
}

/* Keratron Scout binary elevation (.ZLB) + radial-distance companion (.XLB),
 * verified 2026-12-30 against a real Scout 5.1.0 export (Piccolo):
 * 6-byte header (uint32-LE, 610 for .ZLB/.XLB; uint16 0x41E0), then
 * 29 blocks × 256 float32-LE ring-major (block 0 = centre, blocks 1–28 =
 * Placido rings). .ZLB values are elevation in mm, height sign (0 at apex,
 * negative peripherally; sag = −value); .XLB values are each point's radial
 * distance in mm (+2 trailing float32). 0.0 = missing. Meridian angle =
 * index × 360/256°, counter-clockwise. Without a companion .XLB the median
 * ring radii from the verified export are used. OD/OS mirroring has only
 * been checked on an OD sample. */
var KERATRON_BLOCKS = 29, KERATRON_MERIDIANS = 256, KERATRON_HEADER = 6;
var KERATRON_MEDIAN_RADII = [0, 0.170, 0.337, 0.506, 0.678, 0.848, 1.020,
  1.202, 1.382, 1.555, 1.731, 1.911, 2.094, 2.274, 2.452, 2.631, 2.815,
  3.002, 3.188, 3.394, 3.577, 3.769, 3.960, 4.152, 4.342, 4.526, 4.709,
  4.875, 5.002];

function keratronGrid(buffer, label) {
  var expect = KERATRON_HEADER + KERATRON_BLOCKS * KERATRON_MERIDIANS * 4;
  if (!buffer || typeof buffer.byteLength !== "number") {
    throw topoError(label + ": no binary data received.");
  }
  if (buffer.byteLength < expect) {
    throw topoError(label + " is " + buffer.byteLength + " bytes — too small for a " +
      "Keratron binary map (expected at least " + expect + " bytes: 6-byte header + " +
      "29×256 float32). The file may be truncated or not a Scout binary export.");
  }
  var view = new DataView(buffer);
  if (view.getUint16(4, true) !== 0x41E0) {
    throw topoError(label + " does not have the Keratron binary header marker " +
      "(uint16 0x41E0 at offset 4). It may not be a Scout .ZLB/.XLB export.");
  }
  var grid = new Float32Array(KERATRON_BLOCKS * KERATRON_MERIDIANS);
  for (var i = 0; i < grid.length; i++) {
    grid[i] = view.getFloat32(KERATRON_HEADER + i * 4, true);
  }
  return grid;
}

/**
 * Parse a Keratron .ZLB elevation buffer (optional .XLB radii buffer) into
 * sag points [{x, y, z}] mm, same shape parseTopography returns.
 */
function parseKeratronZlb(zlbBuffer, xlbBuffer) {
  var elev = keratronGrid(zlbBuffer, ".ZLB elevation file");
  var radii = xlbBuffer ? keratronGrid(xlbBuffer, ".XLB companion file") : null;
  var points = [{ x: 0, y: 0, z: 0 }], missing = 0;
  for (var ring = 1; ring < KERATRON_BLOCKS; ring++) {
    for (var mer = 0; mer < KERATRON_MERIDIANS; mer++) {
      var idx = ring * KERATRON_MERIDIANS + mer;
      var v = elev[idx];
      if (v === 0 || !isFinite(v)) { missing++; continue; }
      var r = radii ? radii[idx] : KERATRON_MEDIAN_RADII[ring];
      if (!(r > 0 && r < 7) || !isFinite(r)) { missing++; continue; }
      var sag = -v;
      if (!(sag > -0.5 && sag < 4)) { missing++; continue; }
      var th = mer * 2 * Math.PI / KERATRON_MERIDIANS;
      points.push({ x: r * Math.cos(th), y: r * Math.sin(th), z: sag });
    }
  }
  if (points.length < 500) {
    throw topoError("Only " + points.length + " valid elevation points in the .ZLB " +
      "file — too few to reconstruct. Check it is the elevation export for a " +
      "processed map, not a power (.ALB/.TLB) or radii (.XLB) file.");
  }
  var warnings = [];
  if (!radii) {
    warnings.push("No companion .XLB supplied: median ring radii used — " +
      "axis/SimK can distort; drop the matching .XLB together with the .ZLB " +
      "for per-point radii.");
  }
  if (missing) warnings.push(missing + " missing/occluded points omitted.");
  return { points: points, format: "keratron-zlb", valueType: "elevation",
    warnings: warnings, missingCount: missing,
    radiiSource: radii ? "xlb" : "median" };
}

/* Split one line into tokens. Decimal commas are only converted when the
 * delimiter is tab/semicolon/whitespace, where a comma cannot be a field
 * separator — with comma-delimited files a decimal comma is ambiguous. */
function topoTokens(line, delim) {
  var parts = delim === "ws" ? line.trim().split(/\s+/) : line.split(delim);
  return parts.map(function (t) {
    t = t.trim().replace(/^"|"$/g, "");
    if (delim !== "," && /^-?\d+,\d+$/.test(t)) t = t.replace(",", ".");
    return t;
  }).filter(function (t) { return t !== ""; });
}
function topoNumber(t) {
  if (t == null) return NaN;
  var v = parseFloat(String(t).replace(/[^0-9eE+\-.]/g, ""));
  return isFinite(v) ? v : NaN;
}
function isNumericToken(t) {
  return /^-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(String(t).trim()) ||
    /^-?\d+,\d+$/.test(String(t).trim());
}

/* Recognise a header line and map column roles. Returns null if the line is
 * not a recognised header. */
function topoHeaderMap(tokens) {
  var map = {}, found = 0;
  tokens.forEach(function (t, i) {
    var s = t.toLowerCase().replace(/[^a-z]/g, "");
    if (s === "x" || s === "xmm") map.x = i;
    else if (s === "y" || s === "ymm") map.y = i;
    else if (/^(z|zmm|zum|elev|elevation|sag|sagmm|height|altimetry|altitude)$/.test(s)) map.z = i;
    else if (/^(angle|angledeg|theta|thetadeg|meridian|meridiandeg|phi)$/.test(s)) map.angle = i;
    else if (/^(r|rmm|radius|radiusmm|ring|ringmm|chord|chordmm)$/.test(s)) map.radius = i;
    else if (/axial/.test(s)) { map.value = i; map.curvature = "axial"; }
    else if (/tangential|instantaneous/.test(s)) { map.value = i; map.curvature = "tangential"; }
    else if (/^(power|powerd|curvature|curvatured|diopters|dioptres|k|kd)$/.test(s)) map.value = i;
    else if (/^(radiusofcurvature|roc|rocmm|curvatureradius)$/.test(s)) { map.value = i; map.radiusValue = true; }
    else if (/^(value|val)$/.test(s)) map.value = i;
    else return;
    found++;
  });
  return found >= 2 ? map : null;
}

/**
 * Integrate curvature samples along one meridian into sag points.
 * samples: [{r, R}] sorted by r, R = local radius of curvature (mm).
 * Axial (sagittal) radius: slope dz/dr = r / sqrt(R² − r²) exactly, given
 * R_axial(r). Tangential (meridional) radius: dφ/dr = 1/(R_t·cos φ) with
 * slope tan φ, integrated numerically. Both are approximations of the true
 * surface (Placido curvature is itself derived), labelled as such in the UI.
 */
function integrateCurvatureMeridian(samples, kind) {
  var pts = [{ r: 0, z: 0 }];
  if (!samples.length) return pts;
  function radiusAt(r) {
    if (r <= samples[0].r) return samples[0].R;
    for (var i = 1; i < samples.length; i++) {
      if (r <= samples[i].r) {
        var a = samples[i - 1], b = samples[i];
        var f = (r - a.r) / Math.max(1e-9, b.r - a.r);
        return a.R + (b.R - a.R) * f;
      }
    }
    return samples[samples.length - 1].R;
  }
  var z = 0, phi = 0, prevR = 0;
  samples.forEach(function (s) {
    var steps = Math.max(1, Math.ceil((s.r - prevR) / 0.02));
    var dr = (s.r - prevR) / steps;
    for (var i = 0; i < steps; i++) {
      var rMid = prevR + dr * (i + 0.5);
      var R = radiusAt(rMid);
      var slope;
      if (kind === "tangential") {
        phi += dr / Math.max(1e-6, R * Math.cos(phi));
        slope = Math.tan(phi);
      } else {
        slope = rMid / Math.sqrt(Math.max(0.01, R * R - rMid * rMid));
      }
      z += slope * dr;
    }
    prevR = s.r;
    pts.push({ r: s.r, z: z });
  });
  return pts;
}

/* Convert curvature samples [{x,y,angleDeg,r,value}] to sag points. */
function curvatureToSagPoints(samples, valueType) {
  var kind = valueType === "tangential" ? "tangential" : "axial";
  var byAngle = {};
  samples.forEach(function (s) {
    var R = valueType === "radius" ? s.value : KERATOMETRIC / s.value;
    if (!(R > 3 && R < 15) || !(s.r >= 0 && s.r < 7)) return;
    var key = Math.round(s.angleDeg * 2) / 2; // 0.5° meridian bins
    (byAngle[key] = byAngle[key] || []).push({ r: s.r, R: R });
  });
  var points = [];
  Object.keys(byAngle).forEach(function (key) {
    var angle = parseFloat(key), rad = angle * Math.PI / 180;
    var list = byAngle[key].sort(function (a, b) { return a.r - b.r; });
    /* Average duplicate radii. */
    var dedup = [];
    list.forEach(function (s) {
      var last = dedup[dedup.length - 1];
      if (last && Math.abs(last.r - s.r) < 1e-6) { last.R = (last.R + s.R) / 2; }
      else dedup.push({ r: s.r, R: s.R });
    });
    integrateCurvatureMeridian(dedup, kind).forEach(function (p) {
      if (p.r === 0) return; // centre added once by reconstruction
      points.push({ x: p.r * Math.cos(rad), y: p.r * Math.sin(rad), z: p.z });
    });
  });
  return points;
}

/**
 * Parse topography text into sag points [{x, y, z}] (mm, sag posterior+).
 * options: {format: auto|cartesian|polar-long|polar-matrix,
 *           valueType: auto|elevation|axial|tangential|radius,
 *           zUnit: auto|um|mm, sign: sag|height, filename,
 *           firstRadius, radiusStep, meridianCount}
 * Throws Error with a user-facing message on malformed/unsupported input.
 */
function parseTopography(text, options) {
  var opts = options || {};
  var format = opts.format || "auto";
  var valueType = opts.valueType || "auto";
  if (isKeratronBinaryName(opts.filename) || (text && text.indexOf("\0") >= 0)) {
    throw topoError("This is a Keratron binary file. Drop the .ZLB elevation file " +
      "(ideally together with its companion .XLB) onto the import box as a file — " +
      "pasting or reading it as text will not work. In Scout: right-click a " +
      "processed map → Output binary data (it writes silently to the export folder).");
  }
  if (!text || !String(text).trim()) throw topoError("No topography data found (empty input).");
  var rawLines = String(text).split(/\r?\n/);
  /* Delimiter: whichever of tab/semicolon/comma appears most in data lines. */
  var counts = { "\t": 0, ";": 0, ",": 0 };
  rawLines.slice(0, 60).forEach(function (l) {
    Object.keys(counts).forEach(function (d) { counts[d] += l.split(d).length - 1; });
  });
  var delim = "ws", best = 0;
  Object.keys(counts).forEach(function (d) { if (counts[d] > best) { best = counts[d]; delim = d; } });

  var header = null, rows = [], warnings = [];
  rawLines.forEach(function (line) {
    var t = line.trim();
    if (!t || t[0] === "#" || t.indexOf("//") === 0) return;
    var tokens = topoTokens(t, delim);
    if (!tokens.length) return;
    var numeric = tokens.filter(isNumericToken).length;
    if (numeric < tokens.length) {
      var h = topoHeaderMap(tokens);
      if (h && !header) { header = h; return; }
      return; // metadata / unrecognised text line: skip, never store it
    }
    rows.push(tokens.map(topoNumber));
  });
  if (rows.length < 8) {
    throw topoError("Could not find enough numeric data rows (" + rows.length +
      "). Expected cartesian x,y,z rows, polar angle/radius/value rows, or a polar matrix. " +
      "See data/topography-format.md.");
  }
  var cols = Math.max.apply(null, rows.map(function (r) { return r.length; }));

  function detectValueType(values, headerHint) {
    if (valueType !== "auto") return valueType;
    if (headerHint) return headerHint;
    var sorted = values.slice().sort(function (a, b) { return a - b; });
    var med = sorted[Math.floor(sorted.length / 2)];
    if (med > 28 && med < 65) return "axial"; // dioptric power, not elevation
    return "elevation";
  }
  function elevationToMm(v, allValues) {
    var unit = opts.zUnit || "auto";
    if (unit === "auto") {
      var maxAbs = Math.max.apply(null, allValues.map(Math.abs));
      unit = maxAbs > 10 ? "um" : "mm";
    }
    var mm = unit === "um" ? v / 1000 : v;
    return (opts.sign === "height" ? -mm : mm);
  }
  function finish(points, fmt, vType) {
    points = points.filter(function (p) {
      return isFinite(p.x) && isFinite(p.y) && isFinite(p.z) && Math.hypot(p.x, p.y) < 7.5;
    });
    if (points.length < 30) {
      throw topoError("Only " + points.length + " usable points after parsing — " +
        "check the format/units settings.");
    }
    if (vType !== "elevation") {
      warnings.push("Curvature import: sag reconstructed by slope integration " +
        "(approximate). Elevation/altimetry import is preferred where available.");
    }
    return { points: points, format: fmt, valueType: vType, warnings: warnings };
  }

  /* --- polar matrix: rows = rings, columns = meridians --- */
  var looksMatrix = cols >= 8 && rows.length >= 8 &&
    rows.every(function (r) { return r.length >= cols - 1; });
  if (format === "polar-matrix" || (format === "auto" && looksMatrix && !header)) {
    var matrix = rows.slice();
    var angles = null, radii = null;
    /* Optional first row = meridian angles, first column = ring radii. */
    if (matrix.length > 8 && matrix[0][0] === 0 &&
        matrix[0][1] > 0 && matrix[0][matrix[0].length - 1] <= 360 &&
        matrix[1][0] > 0 && matrix[1][0] < 7) {
      angles = matrix[0].slice(1); matrix = matrix.slice(1);
      radii = matrix.map(function (r) { return r[0]; });
      matrix = matrix.map(function (r) { return r.slice(1); });
    } else if (matrix[0].length === cols && matrix.length > 8 &&
        matrix.every(function (r, i) { return i === 0 || r[0] > matrix[i - 1][0]; }) &&
        matrix[1][0] > 0 && matrix[matrix.length - 1][0] < 7 &&
        opts.firstRadius == null) {
      /* First column increasing within corneal radii: treat as ring radii
       * only when the user has not supplied matrix geometry. */
      radii = matrix.map(function (r) { return r[0]; });
      matrix = matrix.map(function (r) { return r.slice(1); });
    }
    var nMer = opts.meridianCount || (angles ? angles.length : matrix[0].length);
    if (!radii) {
      var first = opts.firstRadius != null ? opts.firstRadius : 0.25;
      var step = opts.radiusStep != null ? opts.radiusStep : 0.18;
      radii = matrix.map(function (_, i) { return first + i * step; });
      warnings.push("Polar matrix geometry assumed: first ring radius " + first +
        " mm, step " + step + " mm, " + nMer + " meridians from 0°. " +
        "Adjust the matrix settings if your export differs.");
    }
    if (!angles) angles = matrix[0].map(function (_, j) { return j * 360 / nMer; });
    var allVals = [];
    matrix.forEach(function (r) { r.forEach(function (v) { if (isFinite(v)) allVals.push(v); }); });
    var mType = detectValueType(allVals, header && header.curvature);
    var samples = [], points = [];
    matrix.forEach(function (row, i) {
      row.forEach(function (v, j) {
        if (!isFinite(v) || j >= angles.length) return;
        var rad = angles[j] * Math.PI / 180;
        if (mType === "elevation") {
          points.push({ x: radii[i] * Math.cos(rad), y: radii[i] * Math.sin(rad),
            z: elevationToMm(v, allVals) });
        } else {
          samples.push({ angleDeg: angles[j], r: radii[i], value: v });
        }
      });
    });
    if (mType !== "elevation") points = curvatureToSagPoints(samples, mType);
    return finish(points, "polar-matrix", mType);
  }

  /* --- long formats: cartesian or polar, header-mapped or positional --- */
  var isPolar = format === "polar-long" ||
    (format === "auto" && header && header.angle != null && header.radius != null);
  if (format === "auto" && !header && cols === 3) {
    var c0 = rows.map(function (r) { return r[0]; });
    var c1 = rows.map(function (r) { return r[1]; });
    var max0 = Math.max.apply(null, c0), max1 = Math.max.apply(null, c1);
    var min1 = Math.min.apply(null, c1);
    /* angle 0–360 + radius 0–7 is polar; x/y both within ±7 is cartesian. */
    if (max0 > 20 && max1 <= 7 && min1 >= 0) isPolar = true;
  }
  var ix = 0, iy = 1, iz = 2;
  if (header) {
    if (isPolar) { ix = header.angle; iy = header.radius; iz = header.value != null ? header.value : header.z; }
    else {
      ix = header.x != null ? header.x : 0;
      iy = header.y != null ? header.y : 1;
      iz = header.z != null ? header.z : (header.value != null ? header.value : 2);
    }
  }
  if (iz == null || iz < 0) throw topoError("Header found but no value column recognised.");
  var values = rows.map(function (r) { return r[iz]; }).filter(isFinite);
  var hint = header && header.radiusValue ? "radius" : (header && header.curvature);
  var vType2 = detectValueType(values, hint);
  var pts = [], samp = [];
  rows.forEach(function (r) {
    var a = r[ix], b = r[iy], v = r[iz];
    if (!isFinite(a) || !isFinite(b) || !isFinite(v)) return;
    var x, y, angleDeg, radius;
    if (isPolar) {
      angleDeg = ((a % 360) + 360) % 360; radius = b;
      x = radius * Math.cos(angleDeg * Math.PI / 180);
      y = radius * Math.sin(angleDeg * Math.PI / 180);
    } else {
      x = a; y = b; radius = Math.hypot(x, y);
      angleDeg = ((Math.atan2(y, x) * 180 / Math.PI) + 360) % 360;
    }
    if (vType2 === "elevation") pts.push({ x: x, y: y, z: elevationToMm(v, values) });
    else samp.push({ angleDeg: angleDeg, r: radius, value: v });
  });
  if (vType2 !== "elevation") pts = curvatureToSagPoints(samp, vType2);
  return finish(pts, isPolar ? "polar-long" : "cartesian", vType2);
}

/* Solve a small dense linear system (Gaussian elimination, partial pivot). */
function solveLinear(A, b) {
  var n = b.length, M = A.map(function (row, i) { return row.concat([b[i]]); });
  for (var c = 0; c < n; c++) {
    var piv = c;
    for (var r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-12) return null;
    var tmp = M[c]; M[c] = M[piv]; M[piv] = tmp;
    for (var r2 = 0; r2 < n; r2++) {
      if (r2 === c) continue;
      var f = M[r2][c] / M[c][c];
      for (var k = c; k <= n; k++) M[r2][k] -= f * M[c][k];
    }
  }
  return M.map(function (row, i) { return row[n] / row[i]; });
}

/** Toric-conic sag (mm) at (x, y) for fitted parameters, incl. apex offset
 *  (x0, y0) and vertical offset z0. Flat meridian along `axis` degrees. */
function fittedConicSag(fit, x, y) {
  var dx = x - fit.x0, dy = y - fit.y0;
  var r = Math.hypot(dx, dy);
  var s = Math.sin(Math.atan2(dy, dx) - fit.axis * Math.PI / 180);
  var k = fit.flatK + (fit.steepK - fit.flatK) * s * s;
  return fit.z0 + conicSag(r, radiusFromK(k), fit.ecc);
}

/**
 * Fit a toric conic (flat/steep K, axis, eccentricity, apex offset, z
 * offset) to sag points by least squares: quadratic-form initialisation
 * from the central 3 mm, then coordinate-descent refinement on the full
 * conic. Used for centre fill, extrapolation beyond the measured radius,
 * derived indices and the elevation-vs-conic map.
 */
function fitToricConic(points, measuredRadius, options) {
  var fixedEcc = options && options.fixedEcc != null ? options.fixedEcc : null;
  var central = points.filter(function (p) { return Math.hypot(p.x, p.y) <= 1.6; });
  if (central.length < 12) central = points;
  /* z ≈ a x² + b xy + c y² + d x + e y + f */
  var A = [], bb = [];
  for (var i = 0; i < 6; i++) { A.push([0, 0, 0, 0, 0, 0]); bb.push(0); }
  central.forEach(function (p) {
    var row = [p.x * p.x, p.x * p.y, p.y * p.y, p.x, p.y, 1];
    for (var i2 = 0; i2 < 6; i2++) {
      bb[i2] += row[i2] * p.z;
      for (var j = 0; j < 6; j++) A[i2][j] += row[i2] * row[j];
    }
  });
  var coef = solveLinear(A, bb) || [0.064, 0, 0.066, 0, 0, 0];
  var a = coef[0], bq = coef[1], c = coef[2];
  var trace = a + c, disc = Math.sqrt(Math.max(0, (a - c) * (a - c) + bq * bq));
  var lamMin = (trace - disc) / 2, lamMax = (trace + disc) / 2;
  /* Eigenvector for lamMin (flatter meridian): direction of flat axis. */
  var vx = bq, vy = lamMin - a;
  if (Math.hypot(vx, vy) < 1e-9) { vx = lamMin - c; vy = bq; }
  if (Math.hypot(vx, vy) < 1e-9) { vx = 1; vy = 0; }
  var axis = ((Math.atan2(vy, vx) * 180 / Math.PI) % 180 + 180) % 180;
  var apex = solveLinear([[2 * a, bq], [bq, 2 * c]], [-coef[3], -coef[4]]) || [0, 0];
  var fit = {
    flatK: clamp(675 * lamMin, 35, 55), steepK: clamp(675 * lamMax, 35, 56),
    axis: axis, ecc: fixedEcc != null ? clamp(fixedEcc, 0, 0.95) : 0.5,
    x0: clamp(apex[0], -1, 1), y0: clamp(apex[1], -1, 1), z0: coef[5]
  };
  if (fit.steepK < fit.flatK) fit.steepK = fit.flatK;
  /* Coordinate descent on subsampled points within the measured radius. */
  var sample = points.filter(function (p) { return Math.hypot(p.x, p.y) <= measuredRadius + 0.01; });
  var stride = Math.max(1, Math.floor(sample.length / 1500));
  sample = sample.filter(function (_, i3) { return i3 % stride === 0; });
  function rms(f) {
    var s = 0;
    sample.forEach(function (p) { var d = fittedConicSag(f, p.x, p.y) - p.z; s += d * d; });
    return Math.sqrt(s / Math.max(1, sample.length));
  }
  var keys = fixedEcc != null
    ? ["flatK", "steepK", "axis", "x0", "y0", "z0"]
    : ["flatK", "steepK", "axis", "ecc", "x0", "y0", "z0"];
  var steps = { flatK: 0.5, steepK: 0.5, axis: 4, ecc: 0.06, x0: 0.08, y0: 0.08, z0: 0.02 };
  var bounds = { flatK: [32, 58], steepK: [32, 60], axis: [-90, 270], ecc: [0, 0.95],
    x0: [-1.2, 1.2], y0: [-1.2, 1.2], z0: [-1, 1] };
  var best = rms(fit);
  for (var round = 0; round < 60; round++) {
    var improved = false;
    keys.forEach(function (key) {
      [1, -1].forEach(function (dir) {
        var trial = Object.assign({}, fit);
        trial[key] = clamp(fit[key] + dir * steps[key], bounds[key][0], bounds[key][1]);
        var v = rms(trial);
        if (v < best - 1e-9) { fit = trial; best = v; improved = true; }
      });
    });
    if (!improved) {
      var done = true;
      keys.forEach(function (key) { steps[key] *= 0.5; if (steps[key] > 1e-4) done = false; });
      if (done) break;
    }
  }
  fit.axis = ((fit.axis % 180) + 180) % 180;
  if (fit.steepK < fit.flatK) {
    var t = fit.flatK; fit.flatK = fit.steepK; fit.steepK = t;
    fit.axis = (fit.axis + 90) % 180;
  }
  fit.rmsUm = best * 1000;
  return fit;
}

var surfaceCounter = 0;
/**
 * Reconstruct a corneal surface from sag points:
 *  - resample onto a polar grid (0.05 mm × 2°) by binning + harmonic fill
 *    of empty bins (measured bins fixed; centre filled from inner rings /
 *    fitted conic),
 *  - blend to the fitted toric conic over 0.5 mm around the measured
 *    radius and extrapolate with the conic beyond it (lens landing zones
 *    can exceed the ~5.0–5.5 mm Placido coverage),
 *  - precompute a Cartesian grid (0.1 mm) so per-pixel tear-layer maths is
 *    a bilinear lookup, never a search over raw points.
 * Returns a surface object consumed by surfaceSagXY / corneaSag.
 */
function reconstructCornea(points, options) {
  var opts = options || {};
  if (!points || points.length < 30) throw topoError("Too few points to reconstruct a cornea.");
  /* Measured radius: 10th percentile of per-sector (5°) maximum radius, so
   * square cartesian grids do not overstate coverage at the corners. */
  var sectorMax = new Array(72).fill(0);
  points.forEach(function (p) {
    var r = Math.hypot(p.x, p.y);
    var s = Math.floor((((Math.atan2(p.y, p.x) * 180 / Math.PI) + 360) % 360) / 5) % 72;
    if (r > sectorMax[s]) sectorMax[s] = r;
  });
  var covered = sectorMax.filter(function (v) { return v > 0; }).sort(function (a, b) { return a - b; });
  var measuredRadius = covered[Math.floor(covered.length * 0.1)] || 0;
  if (measuredRadius < 2.5) {
    throw topoError("Measured coverage radius is only " + measuredRadius.toFixed(2) +
      " mm — too small to reconstruct (need at least ~2.5 mm).");
  }
  var fit = fitToricConic(points, measuredRadius);
  /* Normalise: sag at the corneal centre = 0. */
  var zShift = fittedConicSag(fit, 0, 0);
  fit.z0 -= zShift;
  var pts = points.map(function (p) { return { x: p.x, y: p.y, z: p.z - zShift }; });

  /* Resample onto the Cartesian cache grid by moving least squares:
   * local weighted quadratic fit (Gaussian weights, sigma 0.3 mm) of the
   * residual against the fitted conic, over points within 0.45 mm
   * (expanding to 0.7 mm where sparse), via a spatial hash, with
   * occlusion guards + ridge regularisation in mlsSag() below. This
   * preserves local slope far better than binning + diffusion, which
   * flattened the tear-layer gradients. Beyond the measured radius the
   * fitted conic takes over, blended over 0.5 mm. */
  var cell = 0.5, hash = {};
  /* Subsample very dense exports for the MLS grid (fit/indices keep all). */
  var mlsStride = Math.max(1, Math.floor(pts.length / 4000));
  pts.filter(function (_, i) { return i % mlsStride === 0; }).forEach(function (p) {
    var key = Math.floor(p.x / cell) + "," + Math.floor(p.y / cell);
    (hash[key] = hash[key] || []).push(p);
  });
  function neighbours(x, y, rad) {
    var out = [];
    for (var i = Math.floor((x - rad) / cell); i <= Math.floor((x + rad) / cell); i++) {
      for (var j = Math.floor((y - rad) / cell); j <= Math.floor((y + rad) / cell); j++) {
        var a = hash[i + "," + j];
        if (a) a.forEach(function (p) {
          if (Math.hypot(p.x - x, p.y - y) <= rad) out.push(p);
        });
      }
    }
    return out;
  }
  /* MLS fits the residual against the fitted conic, not absolute sag:
   * in a lid/lash-occluded sector the neighbours are sparse and one-sided,
   * and an unregularised quadratic through them extrapolates millimetres
   * away (a real Piccolo export reconstructed to −4.4…+5.4 mm sag in the
   * superior hole, and lens seating then lifted the lens ~2.3 mm, giving
   * all-over deep pooling). Guards: no measured point within 0.30 mm, or
   * neighbours whose centroid sits >0.30 mm away (one-sided hole), falls
   * back to the conic; the residual itself is clamped to ±0.20 mm. */
  function mlsSag(x, y, conic) {
    var nb = neighbours(x, y, 0.45);
    if (nb.length < 10) nb = neighbours(x, y, 0.7);
    if (nb.length < 6) return null;
    if (nb.length > 48) {
      nb.sort(function (a, b) {
        return ((a.x - x) * (a.x - x) + (a.y - y) * (a.y - y)) -
               ((b.x - x) * (b.x - x) + (b.y - y) * (b.y - y));
      });
      nb = nb.slice(0, 48);
    }
    var nearest = Infinity, cx = 0, cy = 0, angles = [];
    nb.forEach(function (p) {
      nearest = Math.min(nearest, Math.hypot(p.x - x, p.y - y));
      cx += p.x; cy += p.y;
      angles.push(Math.atan2(p.y - y, p.x - x));
    });
    if (nearest > 0.25) return null;
    if (Math.hypot(cx / nb.length - x, cy / nb.length - y) > 0.25) return null;
    /* Neighbours must surround the point, not sit in one half-plane
     * (hole edge / coverage edge): largest angular gap ≤ 210°. */
    angles.sort(function (a, b) { return a - b; });
    var maxGap = 0;
    for (var ai = 0; ai < angles.length; ai++) {
      var next = ai + 1 < angles.length ? angles[ai + 1] : angles[0] + 2 * Math.PI;
      maxGap = Math.max(maxGap, next - angles[ai]);
    }
    if (maxGap > 210 * Math.PI / 180) return null;
    var A = [], bb = [], sumW = 0;
    for (var i = 0; i < 6; i++) { A.push([0, 0, 0, 0, 0, 0]); bb.push(0); }
    nb.forEach(function (p) {
      var dx = p.x - x, dy = p.y - y;
      var w = Math.exp(-(dx * dx + dy * dy) / (2 * 0.3 * 0.3)) + 1e-6;
      sumW += w;
      var row = [1, dx, dy, dx * dx, dx * dy, dy * dy];
      var residual = p.z - fittedConicSag(fit, p.x, p.y);
      for (var a = 0; a < 6; a++) {
        bb[a] += w * row[a] * residual;
        for (var b = 0; b < 6; b++) A[a][b] += w * row[a] * row[b];
      }
    });
    /* Ridge on the quadratic terms: sparse/one-sided neighbourhoods are
     * ill-conditioned and otherwise swing the residual by ~200 µm;
     * dense neighbourhoods are unaffected at this weight. */
    for (var q = 3; q < 6; q++) A[q][q] += 0.001 * sumW;
    var coef = solveLinear(A, bb);
    return coef ? conic + clamp(coef[0], -0.20, 0.20) : null;
  }
  function blendedSag(x, y) {
    var r = Math.hypot(x, y);
    var conic = fittedConicSag(fit, x, y);
    if (r >= measuredRadius + 0.25) return conic;
    var measured = mlsSag(x, y, conic);
    if (measured == null) return conic;
    if (r <= measuredRadius - 0.25) return measured;
    var f = (r - (measuredRadius - 0.25)) / 0.5;
    f = f * f * (3 - 2 * f); // smoothstep blend over 0.5 mm
    return measured * (1 - f) + conic * f;
  }
  /* Cartesian cache grid for fast bilinear lookup. */
  var extent = 6.5, step = 0.1, n = Math.round(2 * extent / step) + 1;
  var cart = new Float64Array(n * n);
  for (var gy = 0; gy < n; gy++) {
    for (var gx = 0; gx < n; gx++) {
      cart[gy * n + gx] = blendedSag(-extent + gx * step, -extent + gy * step);
    }
  }
  var surface = {
    id: ++surfaceCounter, grid: cart, extent: extent, step: step, n: n,
    measuredRadius: measuredRadius, fitted: fit, pointCount: points.length,
    format: opts.format || null, valueType: opts.valueType || null,
    warnings: opts.warnings || []
  };
  surface.centralFit = fitToricConic(pts, Math.min(2.5, measuredRadius), { fixedEcc: fit.ecc });
  surface.indices = derivedIndices(surface, pts);
  return surface;
}

/** Sag (mm) of a reconstructed surface at (x, y): bilinear on the cached
 *  Cartesian grid; fitted-conic extrapolation outside the grid extent. */
function surfaceSagXY(surface, x, y) {
  var e = surface.extent, step = surface.step, n = surface.n;
  if (Math.abs(x) > e || Math.abs(y) > e) return fittedConicSag(surface.fitted, x, y);
  var fx = clamp((x + e) / step, 0, n - 1.001), fy = clamp((y + e) / step, 0, n - 1.001);
  var x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  var g = surface.grid;
  var v00 = g[y0 * n + x0], v10 = g[y0 * n + x0 + 1];
  var v01 = g[(y0 + 1) * n + x0], v11 = g[(y0 + 1) * n + x0 + 1];
  return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
}

/** Catmull-Rom cubic interpolation for 4 evenly spaced samples. Reproduces
 *  polynomials up to degree 2 (and Hermite cubics) exactly, avoiding the
 *  bilinear midpoint bias that creates ±11% striping in second derivatives. */
function catmullRom(p0, p1, p2, p3, t) {
  var t2 = t * t, t3 = t2 * t;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

/** Sag (mm) of a reconstructed surface at (x, y): Catmull-Rom bicubic on
 *  the cached Cartesian grid; fitted-conic extrapolation outside extent. */
function surfaceSagCubicXY(surface, x, y) {
  var e = surface.extent, step = surface.step, n = surface.n;
  if (Math.abs(x) > e || Math.abs(y) > e) return fittedConicSag(surface.fitted, x, y);
  var fx = clamp((x + e) / step, 0, n - 1.001), fy = clamp((y + e) / step, 0, n - 1.001);
  var ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
  var g = surface.grid;
  var rowVals = [0, 0, 0, 0];
  for (var dy = -1; dy <= 2; dy++) {
    var ry = clamp(iy + dy, 0, n - 1) * n;
    var x0 = clamp(ix - 1, 0, n - 1), x1 = clamp(ix, 0, n - 1);
    var x2 = clamp(ix + 1, 0, n - 1), x3 = clamp(ix + 2, 0, n - 1);
    rowVals[dy + 1] = catmullRom(g[ry + x0], g[ry + x1], g[ry + x2], g[ry + x3], tx);
  }
  return catmullRom(rowVals[0], rowVals[1], rowVals[2], rowVals[3], ty);
}

/** Central-fit (5 mm toric conic) power (D) in the meridian through
 *  (x, y): flat K on the flat axis, steep K 90° away, sinusoidal between;
 *  mean of the two at the centre where the meridian is undefined. */
function centralFitKAt(surface, x, y) {
  var cf = surface.centralFit || surface.fitted;
  var r = Math.hypot(x, y);
  if (r < 1e-9) return (cf.flatK + cf.steepK) / 2;
  var s = Math.sin(Math.atan2(y, x) - cf.axis * Math.PI / 180);
  return cf.flatK + (cf.steepK - cf.flatK) * s * s;
}

/** Axial (sagittal) power (D) at (x, y) from the radial slope of the
 *  reconstructed surface: R_axial = r·sqrt(1+slope²)/slope. Near the
 *  centre (r < 0.2 mm) and where the slope vanishes (flat spot / hole
 *  fill), fall back to the central-fit power in that meridian rather
 *  than jumping to a single flat K. */
function axialPowerAt(surface, x, y) {
  var r = Math.hypot(x, y);
  if (r < 0.2) return centralFitKAt(surface, x, y);
  var ux = x / r, uy = y / r, h = 0.05;
  var slope = (surfaceSagXY(surface, x + ux * h, y + uy * h) -
               surfaceSagXY(surface, x - ux * h, y - uy * h)) / (2 * h);
  if (slope <= 0.01) return centralFitKAt(surface, x, y);
  var R = r * Math.sqrt(1 + slope * slope) / slope;
  return KERATOMETRIC / R;
}

/** Tangential (instantaneous) power (D) at (x, y) from the radial
 *  curvature of the reconstructed surface:
 *  R_tan = (1+slope²)^1.5 / curvature. Uses bicubic (Catmull-Rom)
 *  sampling rather than bilinear so second derivatives have no grid-phase
 *  striping artifact; wider step (0.15 mm) damps high-frequency noise. */
function tangentialPowerAt(surface, x, y) {
  var r = Math.hypot(x, y);
  if (r < 0.2) return centralFitKAt(surface, x, y);
  var ux = x / r, uy = y / r, h = 0.15;
  var zp = surfaceSagCubicXY(surface, x + ux * h, y + uy * h);
  var z0 = surfaceSagCubicXY(surface, x, y);
  var zm = surfaceSagCubicXY(surface, x - ux * h, y - uy * h);
  var slope = (zp - zm) / (2 * h);
  var curv = (zp - 2 * z0 + zm) / (h * h);
  if (curv <= 0.005) return centralFitKAt(surface, x, y);
  var R = Math.pow(1 + slope * slope, 1.5) / curv;
  return KERATOMETRIC / R;
}

/**
 * Derived indices: SimK from the central-fit toric conic (5 mm diameter
 * fit, surface.centralFit), eccentricity + apex offset from the full
 * conic fit, measured coverage, elevation RMS vs fitted conic
 * (irregularity).
 */
function derivedIndices(surface, shiftedPoints) {
  /* SimK: simulated keratometry estimated from a toric-conic fit over the
   * central 5 mm diameter. Raw axial power at r = 1.5 mm reads ~0.5 D
   * flatter than apical K on an eccentric cornea and is bump-sensitive;
   * topographer SimK algorithms likewise estimate apical curvature. */
  var cf = surface.centralFit || surface.fitted;
  var flat = cf.flatK, steep = cf.steepK, flatAngle = cf.axis;
  var fit = surface.fitted;
  var rms = fit.rmsUm;
  if (shiftedPoints && shiftedPoints.length) {
    var s2 = 0, n2 = 0;
    shiftedPoints.forEach(function (p) {
      if (Math.hypot(p.x, p.y) > surface.measuredRadius) return;
      var d = p.z - fittedConicSag(fit, p.x, p.y);
      s2 += d * d; n2++;
    });
    if (n2) rms = Math.sqrt(s2 / n2) * 1000;
  }
  return {
    simKFlat: flat, simKSteep: steep, simKAxis: ((flatAngle % 180) + 180) % 180,
    ecc: fit.ecc, apexOffsetMm: Math.hypot(fit.x0, fit.y0),
    apexX: fit.x0, apexY: fit.y0,
    measuredRadiusMm: surface.measuredRadius,
    measuredDiameterMm: surface.measuredRadius * 2,
    rmsVsConicUm: rms, pointCount: surface.pointCount
  };
}

/**
 * Synthetic sample topography (clearly labelled; NOT patient data):
 * toric conic K 42.50/44.00 axis 175 e 0.55 plus a decentered anterior
 * bump and mild asymmetry, cartesian x,y,z_um grid to r = 5.25 mm.
 * The same generator produces data/sample-topography.csv.
 */
function syntheticTopographyText() {
  var fit = { flatK: 42.50, steepK: 44.00, axis: 175, ecc: 0.55, x0: 0, y0: 0, z0: 0 };
  var lines = [
    "# SYNTHETIC sample topography - generated, not patient data",
    "# toric conic K 42.50/44.00 axis 175 e 0.55 + decentered bump/asymmetry",
    "# x,y in mm (x right, y up); z_um = sag depth posterior-positive, centre = 0",
    "x_mm,y_mm,z_um"
  ];
  for (var yi = -21; yi <= 21; yi++) {
    for (var xi = -21; xi <= 21; xi++) {
      var x = xi * 0.25, y = yi * 0.25, r = Math.hypot(x, y);
      if (r > 5.25) continue;
      var z = fittedConicSag(fit, x, y);
      /* Anterior bump (less sag) centred (3.1, -2.0), 20 µm, sigma 0.8:
       * outside the 3 mm SimK zone so derived SimK still recovers the
       * underlying conic, but clearly visible on the elevation map. */
      var d2 = (x - 3.1) * (x - 3.1) + (y + 2.0) * (y + 2.0);
      z -= 0.020 * Math.exp(-d2 / (2 * 0.8 * 0.8));
      /* Mild inferior steepening asymmetry. */
      z += 0.0025 * Math.pow(Math.max(0, -y) / 5.25, 2) * (r / 5.25);
      lines.push(x.toFixed(2) + "," + y.toFixed(2) + "," + (z * 1000).toFixed(1));
    }
  }
  return lines.join("\n") + "\n";
}

/*
 * Alignment-baseline calibration.
 *
 * A fixed dioptric offset for the alignment curve (the original model used
 * Ref-K − 1.25 D) only matches the peripheral cornea near the eccentricity /
 * diameter it was tuned at: at high e, steep K or large diameter the
 * peripheral cornea flattens far more, the fixed alignment sphere is much
 * steeper than the cornea it lands on, and the rigid lens perches on the
 * alignment zone and vaults the centre (deep pooling everywhere for a
 * guide-conformant order). The fixed reverse curve has the same flaw at the
 * reverse/alignment junction.
 *
 * Instead, for dK-4 / Euclid / Contex / DreamLens the alignment baseline
 * power is SOLVED from the demo cornea shape (K, e, diameter, and the base
 * zone set by the target): bisection for the alignment power whose raw
 * clearance at the outer alignment radius, along the flat meridian, is
 * ALIGN_KISS_UM above the central raw clearance — an alignment "kiss" once
 * seated. The reverse curve is tied to the solved alignment power by each
 * design's original offset, so the junction sag tracks the landing instead
 * of perching. The fitter's deviation is then added on top (Ref-K − flat K
 * for dK-4, alignment offset for Euclid/DreamLens, design-code K − flat K
 * and the e-value sag shift for Contex), preserving adjustment directions:
 * steepening tightens, loosening loosens.
 *
 * Still an approximation: manufacturers do not publish zone radii/sags, and
 * a real lab designs from topography, not from this conic demo cornea.
 */
var ALIGN_KISS_UM = 9; // raw clearance at outer alignment radius vs centre

/**
 * Solve alignment power A (D) so raw clearance at rOut along the flat
 * meridian equals ALIGN_KISS_UM. makeZones(A) must return zones whose sag
 * at rOut increases monotonically with A (steeper alignment/reverse =
 * more sag = less clearance), which holds for all builders below.
 */
function solveAlignmentPower(cornea, makeZones, rOut) {
  var axisRad = (cornea.axis * Math.PI) / 180;
  var cornealSag = corneaSag(rOut, axisRad, cornea);
  function clearanceUm(a) {
    return (cornealSag - zonesSag(rOut, makeZones(a))) * 1000;
  }
  var lo = cornea.flatK - 20, hi = cornea.flatK + 15;
  for (var i = 0; i < 45; i++) {
    var mid = (lo + hi) / 2;
    if (clearanceUm(mid) > ALIGN_KISS_UM) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Same calibration for sag-parameterised designs (CRT, Menicon): solve a
 * baseline sag shift S (mm, ramped across the reverse zone, constant over
 * the landing zone) so the MINIMUM raw clearance over the landing zone
 * (rIn..rOut, flat meridian) is ALIGN_KISS_UM for the design's baseline
 * parameter set. Minimum, not outer point: a tangent landing's clearance
 * dips mid-zone, and solving at the outer radius alone leaves that dip
 * perching and vaulting the centre. The fitter's sag deviations
 * (RZD/LZA steps) are added on top of S.
 */
function solveBaselineSagShift(cornea, makeZones, rIn, rOut) {
  var axisRad = (cornea.axis * Math.PI) / 180;
  function minClearanceUm(s) {
    var zones = makeZones(s), min = Infinity;
    for (var r = rIn; r <= rOut + 1e-9; r += 0.05) {
      var c = (corneaSag(r, axisRad, cornea) - zonesSag(r, zones)) * 1000;
      if (c < min) min = c;
    }
    return min;
  }
  var lo = -0.4, hi = 0.4;
  for (var i = 0; i < 45; i++) {
    var mid = (lo + hi) / 2;
    if (minClearanceUm(mid) > ALIGN_KISS_UM) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Build the dK-4 lens approximation from order parameters.
 * Zone powers (documented assumptions, not manufacturer data):
 *  - base optic zone: Ref-K + target − Jessen (flatter than cornea)
 *  - alignment zone:  baseline solved from corneal shape (see above),
 *                     plus (Ref-K − flat K) so a steeper Ref-K tightens
 *                     and the guide's one-step-looser Ref-K loosens
 *  - reverse zone:    alignment + 2.25 D (the original model's
 *                     reverse−alignment relationship, now tracking the
 *                     solved baseline instead of a fixed Ref-K offset)
 *  - peripheral zone: alignment − 7.00 D (edge lift)
 * CVA shifts the base optic zone sag by ∓10 µm (central volume), EV shifts the
 * peripheral zone by ±10 µm (edge elevation).
 *
 * Toric variant (second-meridian parameters: asymmetricity band A1–A5 and
 * cylinder target): the flat meridian is built exactly as spherical; the
 * steep meridian carries an extra sag differential from the band (see
 * dk4BandSagDiffMm), ramped across the reverse zone and constant over
 * alignment/peripheral zones, rendered as a toric periphery. The cylinder
 * target is the guide's treatment effect (to −4.00 DC) and is assessed,
 * not rendered — the band is what shapes the landing. Diagnostic marks
 * should sit on the steepest meridian (guide).
 */
function buildOrthoKLens(p, cornea) {
  var radius = p.oad / 2;
  var bcD = p.refK + p.target - p.jessen;
  var alignTo = Math.max(4.0, radius - 0.4);
  var cvaShift = (p.cva || 0) / 1000;
  var evShift = (p.ev || 0) / 1000;
  function zonesFor(alignD, steepShift, withCvaEv) {
    var s = steepShift || 0;
    var cva = withCvaEv ? cvaShift : 0;
    var ev = withCvaEv ? evShift : 0;
    /* Differential ramps with radius (corneal sag difference grows ~r²):
     * full value only at the outer alignment radius, else the steep
     * reverse zone perches and vaults the centre. CVA shifts the BOZ by
     * −cva and ramps back to 0 across the reverse zone (C0 continuous,
     * preserving lensSag(0) = −cva); EV ramps to −ev across the
     * peripheral zone (raising the edge with no boundary step). */
    var revFrac = Math.pow(3.9 / alignTo, 2);
    return buildZones([
      { to: 3.0, powerD: bcD, shiftStart: -cva, shiftEnd: -cva },
      { to: 3.9, powerD: alignD + 2.25, shiftStart: -cva, shiftEnd: s * revFrac },
      { to: alignTo, powerD: alignD, shiftStart: s * revFrac, shiftEnd: s },
      { to: radius, powerD: alignD - 7.0, shiftStart: s, shiftEnd: s - ev }
    ]);
  }
  var alignD = cornea
    ? solveAlignmentPower(cornea, function (a) { return zonesFor(a, 0, false); }, alignTo) + (p.refK - cornea.flatK)
    : p.refK - 1.25; // no cornea supplied (legacy direct call): old offset
  var lens = { radius: radius, zones: zonesFor(alignD, 0, true), bcD: bcD, alignD: alignD };
  if (p.dk4Variant === "dk4-toric" && cornea) {
    var band = effectiveDk4Band(p, cornea);
    var diff = dk4BandSagDiffMm(band, cornea, alignTo);
    lens.band = band;
    lens.toricSagDiffUm = diff * 1000;
    if (diff > 0) {
      lens.zonesFlat = lens.zones;
      lens.zonesSteep = zonesFor(alignD, diff, true);
      lens.toricAxisRad = (cornea.axis * Math.PI) / 180;
    }
  }
  return lens;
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

/*
 * Other designs. Every mapping below is an APPROXIMATION: manufacturers do
 * not publish zone radii/sags. Published parameter systems, diameter rules
 * and adjustment directions are encoded; zone powers/widths marked
 * "assumption" are modelling choices calibrated only for plausibility.
 * Common assumptions unless stated: peripheral curve = alignment − 7.00 D
 * (as in the dK-4 model); Euclid/Contex/DreamLens alignment baselines are
 * solved from corneal shape like dK-4 (see solveAlignmentPower), with the
 * reverse curve tied to the solved alignment power by the design's
 * original reverse−alignment offset.
 */

/**
 * Paragon CRT: ordered by BC (mm), return zone depth RZD (µm) and landing
 * zone angle LZA (°). Optic zone 6.0 mm and return zone 1.0 mm wide are
 * fixed; the landing zone is tangent (modelled as a linear segment with
 * slope tan(LZA)). The baseline sag is calibrated to the cornea (see
 * solveBaselineSagShift): RZD 550 / LZA 33 is solved to an alignment kiss
 * at the outer landing radius for this cornea/diameter/BC, so changing BC
 * alone does not change the fit (per the CRT guide, BC is only adjusted
 * for refraction over lens). Deeper RZD = more sag on top of that
 * baseline: one 25 µm RZD step = 25 µm more sag/vault. Steeper LZA adds
 * ≈15 µm sag per degree (ramped across the landing zone) and narrows edge
 * lift via the steeper tangent slope. Dual Axis: second RZD/LZA pair for
 * the steep meridian (pair 1 = flat meridian; assignment is an
 * assumption), rendered as a toric periphery.
 */
function crtZones(p, cornea, rzd, lza) {
  var radius = p.crtDia / 2;
  var rzdShift = (rzd - 550) / 1000;          // mm of extra sag vs 550 µm baseline
  var lzaShift = ((lza - 33) * 15) / 1000;    // ≈15 µm sag per degree vs 33°
  function zonesWith(baseShift, rShift, lShift, angle) {
    return buildZones([
      { to: 3.0, R: p.crtBc },
      { to: 4.0, powerD: cornea.flatK + 1.0, shiftStart: 0, shiftEnd: baseShift + rShift },
      { to: radius, slope: Math.tan((angle * Math.PI) / 180) * 0.97, // calibration factor: assumption
        shiftStart: baseShift + rShift, shiftEnd: baseShift + rShift + lShift }
    ]);
  }
  var baseShift = solveBaselineSagShift(cornea,
    function (s) { return zonesWith(s, 0, 0, 33); }, 4.0, Math.max(4.1, radius - 0.4));
  return zonesWith(baseShift, rzdShift, lzaShift, lza);
}
function buildCrtLens(p, cornea) {
  var radius = p.crtDia / 2;
  var lens = { radius: radius, bcD: kFromRadius(p.crtBc), zones: crtZones(p, cornea, p.crtRzd, p.crtLza) };
  if (p.crtDual) {
    lens.zonesFlat = crtZones(p, cornea, p.crtRzd, p.crtLza);
    lens.zonesSteep = crtZones(p, cornea, p.crtRzd2, p.crtLza2);
    lens.toricAxisRad = (cornea.axis * Math.PI) / 180;
  }
  return lens;
}

/**
 * Euclid Emerald / MAX (Three Factor Fitting: flat K, target, HVID).
 * Five curves with guide zone widths at 10.6 mm OAD — BOZ 6.2, reverse 0.5,
 * alignment 1 0.7, alignment 2 0.5, peripheral 0.5 mm — scaled
 * proportionally for other diameters (assumption). Alignment 2 =
 * alignment 1 − 1.50 D (Euclid certification material); the alignment 1
 * baseline is solved from corneal shape (alignment kiss at the outer
 * alignment-2 radius — certification material's "alignment 1 = flat K"
 * perches and vaults the centre at high e / large diameter, like the old
 * dK-4 fixed offset), and the fitter's alignment offset (D, step size an
 * assumption — guide states none) shifts both alignment curves. Reverse
 * curve = alignment 1 + 3.00 D (original reverse−alignment relationship).
 * Base curve = flat K + target − 0.75 Jessen (target already includes
 * +0.75 overcorrection per guide; formula is an assumption). Toric
 * variant: alignment 2 toric. The fitter sets the toricity the lens is
 * built for as an elevation difference in µm (second-meridian parameter;
 * blank/auto = estimated corneal elevation difference at the 8 mm chord,
 * the guide's toric criterion). Modelling assumption: that toricity is
 * rendered as a steep-meridian sag differential of exactly that many µm
 * at the outer alignment-2 radius, ramped across alignment 2 and constant
 * over the peripheral zone — so toricity matching the corneal elevation
 * difference evens the alignment tear layer between meridians.
 */
function euclidZones(p, cornea, toricShiftMm) {
  var radius = p.euDia / 2;
  var scale = p.euDia / 10.6;
  var bcD = cornea.flatK + p.euTarget - 0.75;
  var s = toricShiftMm || 0;
  function zonesFor(a1) {
    var a2 = a1 - 1.50;
    return buildZones([
      { to: 3.1 * scale, powerD: bcD },
      { to: 3.6 * scale, powerD: a1 + 3.0 },
      { to: 4.3 * scale, powerD: a1 },
      { to: 4.8 * scale, powerD: a2, shiftStart: 0, shiftEnd: s },
      { to: radius, powerD: a2 - 7.0, shiftStart: s, shiftEnd: s } // peripheral offset: assumption
    ]);
  }
  var a1 = solveAlignmentPower(cornea, function (a) {
    // solve on the flat meridian (no toric shift)
    var saved = s; s = 0; var z = zonesFor(a); s = saved; return z;
  }, 4.8 * scale) + p.euAlign;
  return zonesFor(a1);
}
/** Effective Euclid toricity (µm): fitter input, or auto = estimated
 *  corneal elevation difference at the 8 mm chord. */
function effectiveEuclidToricityUm(p, cornea) {
  return (p.euToricityUm != null && isFinite(p.euToricityUm))
    ? clamp(p.euToricityUm, 0, 150)
    : sagDifferenceUm(cornea, 8);
}
function buildEuclidLens(p, cornea) {
  var bcD = cornea.flatK + p.euTarget - 0.75;
  var lens = { radius: p.euDia / 2, bcD: bcD, zones: euclidZones(p, cornea, 0) };
  if (p.euVariant === "toric") {
    var toricityUm = effectiveEuclidToricityUm(p, cornea);
    lens.toricityUm = toricityUm;
    if (toricityUm > 0) {
      lens.zonesFlat = lens.zones;
      lens.zonesSteep = euclidZones(p, cornea, toricityUm / 1000);
      lens.toricAxisRad = (cornea.axis * Math.PI) / 180;
    }
  }
  return lens;
}

/**
 * Contex OK E-System: design code flat K / target / e-value. Base curve =
 * flat K + target − 0.75 (Jessen; consistent with the literature example
 * 43.00/−2.00 → BC 40.25 D). Alignment baseline solved from corneal shape
 * (like dK-4; reverse = alignment + 2.25 D, peripheral = alignment −
 * 7.00 D), plus (design-code K − corneal flat K) so ordering a steeper K
 * than the cornea tightens. Fit is adjusted by e-value: ±0.05 e ≈ 11 µm,
 * higher e loosens — mapped as a sag shift of −(e − corneal e) × 220 µm
 * ramping across reverse/alignment/peripheral zones on top of the solved
 * baseline, so a lens designed for the cornea's own e is neutral.
 * Aspheric periphery approximated by a flat peripheral curve (assumption).
 * Optic zone 6.0 mm standard. Spherical only in this simulator: our
 * sources give no standard second-meridian (toric) parameter system for
 * this design.
 */
function buildContexLens(p, cornea) {
  var radius = p.cxDia / 2;
  var bcD = p.cxK + p.cxTarget - 0.75;
  var eShift = -((p.cxE - cornea.ecc) * 220) / 1000; // mm; higher e = less sag = looser
  var ozR = p.cxOz / 2;
  var alignTo = Math.max(ozR + 1.0, radius - 0.4);
  function zonesFor(alignD, shift) {
    return buildZones([
      { to: ozR, powerD: bcD },
      { to: ozR + 0.9, powerD: alignD + 2.25, shiftStart: 0, shiftEnd: shift },
      { to: alignTo, powerD: alignD, shiftStart: shift, shiftEnd: shift },
      { to: radius, powerD: alignD - 7.0, shiftStart: shift, shiftEnd: shift }
    ]);
  }
  var alignD = solveAlignmentPower(cornea, function (a) { return zonesFor(a, 0); }, alignTo)
    + (p.cxK - cornea.flatK);
  var zones = zonesFor(alignD, eShift);
  return { radius: radius, zones: zones, bcD: bcD, alignD: alignD };
}

/**
 * DreamLens: topography-designed five-curve lens. Modelled like the other
 * five-curve designs: base = flat K + target − 0.75 Jessen, alignment 1
 * baseline solved from corneal shape (alignment kiss at the outer
 * alignment-2 radius, like dK-4/Euclid) plus the fitter's alignment
 * offset (adjusted in ≥0.50 D steps for high/low riding), alignment 2 =
 * alignment 1 − 1.00 D, reverse = alignment 1 + 1.00 D (original
 * reverse−alignment relationship), peripheral = alignment 2 − 7.00 D
 * (widths/powers are assumptions). Spherical only in this simulator: our
 * sources give no standard second-meridian (toric) parameter system for
 * this design.
 */
function buildDreamLens(p, cornea) {
  var radius = p.dlDia / 2;
  var bcD = cornea.flatK + p.dlTarget - 0.75;
  var ozR = p.dlOz / 2;
  var a1To = Math.max(ozR + 0.6, radius - 1.0);
  var a2To = Math.max(ozR + 0.7, radius - 0.5);
  function zonesFor(a1) {
    var a2 = a1 - 1.0;
    return buildZones([
      { to: ozR, powerD: bcD },
      { to: ozR + 0.5, powerD: a1 + 1.0 },
      { to: a1To, powerD: a1 },
      { to: a2To, powerD: a2 },
      { to: radius, powerD: a2 - 7.0 }
    ]);
  }
  var a1 = solveAlignmentPower(cornea, zonesFor, a2To) + p.dlAlign;
  return { radius: radius, zones: zonesFor(a1), bcD: bcD, alignD: a1 };
}

/**
 * Menicon Bloom Night / Z Night: tangential periphery calculated from
 * topography by Easyfit. Modelled as base (6.0 mm optic zone) + reverse
 * zone + linear tangential landing whose slope follows the corneal slope
 * at the landing radius, reduced for edge lift (×0.87, assumption). The
 * baseline sag is calibrated to the cornea (see solveBaselineSagShift):
 * landing kiss at the outer landing radius, seated to ≈10 µm apical
 * clearance, so changing the compression factor (Jessen, adjustable
 * 0.50–1.50 D, default 0.75) maintains apical clearance rather than
 * tightening/loosening the fit — as the Bloom Night spline is described
 * as doing. Without the calibration the fixed reverse curve perches at
 * high e and vaults the centre well past 10 µm.
 *
 * Toric variants (Bloom Night Toric / Z Night Toric): second-meridian
 * parameter is a tangential sag differential in µm (blank/auto =
 * estimated corneal sag difference between meridians at the landing
 * radius). Modelling assumption: rendered as a steep-meridian sag shift
 * of that many µm, ramped across the reverse zone and constant over the
 * tangential landing, on top of the flat-meridian solved baseline — so a
 * differential matching the cornea evens the landing tear layer.
 */
function meniconIsToric(p) { return /toric/.test(p.mnVariant || ""); }
function meniconIsBloom(p) { return (p.mnVariant || "bloom-night").indexOf("bloom") === 0; }
/** Effective Menicon toric differential (µm): fitter input, or auto =
 *  estimated corneal sag difference at the landing radius. */
function effectiveMeniconToricUm(p, cornea) {
  if (p.mnToricUm != null && isFinite(p.mnToricUm)) return clamp(p.mnToricUm, 0, 300);
  var landR = Math.max(3.5, p.mnDia / 2 - 0.4);
  return sagDifferenceUm(cornea, landR * 2);
}
function buildMeniconLens(p, cornea) {
  var radius = p.mnDia / 2;
  var bcD = cornea.flatK + p.mnTarget - p.mnCompression;
  var landR = Math.max(3.5, radius - 0.4);
  /* Landing slope from the actual corneal surface at landR along the
   * flat meridian (both sides averaged): corneaSag reads the imported
   * reconstruction when present, the demo conic otherwise — not a
   * flatK/ecc conic formula that ignores measured shape. */
  var axisRad = (cornea.axis || 0) * Math.PI / 180, slopeH = 0.05;
  function radialSlope(angle) {
    return (corneaSag(landR + slopeH, angle, cornea) -
            corneaSag(landR - slopeH, angle, cornea)) / (2 * slopeH);
  }
  var cornealSlope = (radialSlope(axisRad) + radialSlope(axisRad + Math.PI)) / 2;
  function zonesWith(baseShift, steepShift) {
    var s = steepShift || 0;
    /* Differential ramps with radius (corneal sag difference grows ~r²):
     * full value at the lens edge, ~ (3.9/landR)² of it at the reverse-zone
     * junction, else the steep reverse zone perches and vaults the centre
     * past the ≈10 µm apical clearance. */
    var revFrac = Math.pow(3.9 / landR, 2);
    return buildZones([
      { to: 3.0, powerD: bcD },
      { to: 3.9, powerD: cornea.flatK + 1.0, shiftStart: 0, shiftEnd: baseShift + s * revFrac },
      { to: radius, slope: cornealSlope * 0.87,
        shiftStart: baseShift + s * revFrac, shiftEnd: baseShift + s }
    ]);
  }
  var baseShift = solveBaselineSagShift(cornea,
    function (s) { return zonesWith(s, 0); }, 3.9, landR);
  var lens = { radius: radius, zones: zonesWith(baseShift, 0), bcD: bcD, seatUm: 10 };
  if (meniconIsToric(p)) {
    var diffUm = effectiveMeniconToricUm(p, cornea);
    lens.toricSagDiffUm = diffUm;
    if (diffUm > 0) {
      lens.zonesFlat = lens.zones;
      lens.zonesSteep = zonesWith(baseShift, diffUm / 1000);
      lens.toricAxisRad = (cornea.axis * Math.PI) / 180;
    }
  }
  return lens;
}

/**
 * Generic custom design: direct zone radii and widths — the escape hatch
 * for other designs (GOV, WAVE, Alpha, DRL, …) and for contributors to
 * calibrate against contributed cases. Optional second-meridian alignment
 * radius (gnAlignR2, mm; blank/0 = spherical) renders a toric periphery:
 * steep-meridian zones use that alignment radius, all other zones shared.
 */
function buildGenericLens(p, cornea) {
  var radius = p.gnDia / 2;
  var ozR = p.gnBoz / 2;
  var revTo = ozR + p.gnRevW;
  var alignTo = Math.min(radius - 0.1, revTo + p.gnAlignW);
  function zonesWith(alignR) {
    return buildZones([
      { to: ozR, R: p.gnBcR },
      { to: revTo, R: p.gnRevR },
      { to: alignTo, R: alignR },
      { to: radius, R: p.gnPerR }
    ]);
  }
  var lens = { radius: radius, zones: zonesWith(p.gnAlignR), bcD: kFromRadius(p.gnBcR) };
  if (p.gnAlignR2 > 0) {
    lens.zonesFlat = lens.zones;
    lens.zonesSteep = zonesWith(p.gnAlignR2);
    lens.toricAxisRad = cornea ? (cornea.axis * Math.PI) / 180 : 0;
  }
  return lens;
}

var DESIGNS = ["dk4", "crt", "euclid", "contex", "dreamlens", "menicon", "generic", "rgp"];
function buildLens(p, cornea) {
  switch (p.design) {
    case "crt": return buildCrtLens(p, cornea);
    case "euclid": return buildEuclidLens(p, cornea);
    case "contex": return buildContexLens(p, cornea);
    case "dreamlens": return buildDreamLens(p, cornea);
    case "menicon": return buildMeniconLens(p, cornea);
    case "generic": return buildGenericLens(p, cornea);
    case "rgp": return buildRgpLens(p);
    default: return buildOrthoKLens(p, cornea); // dk4
  }
}

/**
 * Tear-layer thickness field. Lens centre may be decentred by (decX, decY).
 * Tilt: a decentred rigid lens tilts to lie tangent to the cornea rather
 * than floating parallel to the apex plane (without tilt, a 0.5 mm shift
 * lifts the centre ~370 µm). Uses the local corneal slope (tiltX, tiltY)
 * at (decX, decY) in the small-angle approximation (tilt = 0 when centred
 * on a symmetric cornea).
 * Seating: shift lens vertically so minimum TLT over the optic/alignment
 * footprint is seatUm (default ~3 µm).
 * Returns { tltAt(x,y)->µm|null, seatMm, tiltX, tiltY }.
 */
function makeTltField(cornea, lens, decX, decY) {
  decX = decX || 0; decY = decY || 0;
  function corneaSagXY(x, y) {
    return corneaSag(Math.hypot(x, y), Math.atan2(y, x), cornea);
  }
  var tiltX = 0, tiltY = 0;
  if (decX !== 0 || decY !== 0) {
    var h = 0.2;
    tiltX = (corneaSagXY(decX + h, decY) - corneaSagXY(decX - h, decY)) / (2 * h);
    tiltY = (corneaSagXY(decX, decY + h) - corneaSagXY(decX, decY - h)) / (2 * h);
  }
  function rawClearanceMm(x, y) {
    var lx = x - decX, ly = y - decY;
    var lr = Math.hypot(lx, ly);
    var ls = lensSag(lr, lens, Math.atan2(ly, lx));
    if (ls == null) return null;
    var cs = corneaSagXY(x, y);
    return cs - (ls + tiltX * lx + tiltY * ly);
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
  var seat = (lens.seatUm != null ? lens.seatUm : 3) / 1000 - min; // min TLT = seatUm (default 3 µm)
  return {
    seatMm: seat,
    tiltX: tiltX,
    tiltY: tiltY,
    tltAt: function (x, y) {
      var c = rawClearanceMm(x, y);
      return c == null ? null : (c + seat) * 1000; // µm
    }
  };
}

/* ---------------- metrics & assessment ---------------- */

/**
 * Tear-layer metrics sampled along BOTH principal meridians through the
 * lens centre (decX, decY), so vertical decentration and steep-meridian
 * mismatch on toric/imported corneas are captured — not just the
 * horizontal meridian through the corneal centre. axisDeg is the flat
 * meridian direction (default 180° = horizontal flat, for legacy calls).
 *
 * Thresholds (single source of truth; comments and code agree):
 *   bearing:  TLT < 18 µm (thin tear layer / touch zone)
 *   edge lift: TLT > 35 µm counted inward from each lens edge
 * Combined values average the two meridians; per-meridian values are
 * returned alongside (bearingFlatMm / bearingSteepMm, edgeLiftFlatMm /
 * edgeLiftSteepMm). pts/flatPts/steepPts carry signed distance s (mm)
 * from the lens centre along each meridian for the profile chart.
 */
var BEARING_TLT_UM = 18;
var EDGE_LIFT_TLT_UM = 35;
function profileMetrics(field, lens, decX, decY, axisDeg) {
  decX = decX || 0; decY = decY || 0;
  var axis = (axisDeg == null ? 180 : axisDeg) * Math.PI / 180;
  function sampleMeridian(angle) {
    var ux = Math.cos(angle), uy = Math.sin(angle), pts = [];
    for (var s = -lens.radius - 0.5; s <= lens.radius + 0.5; s += 0.02) {
      var x = decX + s * ux, y = decY + s * uy;
      pts.push({ s: s, x: x, y: y, tlt: field.tltAt(x, y) });
    }
    return pts;
  }
  var flatPts = sampleMeridian(axis);
  var steepPts = sampleMeridian(axis + Math.PI / 2);
  /* Central bearing width: TLT < BEARING_TLT_UM within |s| < 3.0 mm. */
  function bearingWidth(pts) {
    var w = 0;
    pts.forEach(function (p) {
      if (p.tlt != null && Math.abs(p.s) < 3.0 && p.tlt < BEARING_TLT_UM) w += 0.02;
    });
    return w;
  }
  /* Edge-lift width: from each edge inward while TLT > EDGE_LIFT_TLT_UM,
   * averaged over the two ends of the meridian (capped at 1.5 mm so wide
   * steep-meridian pooling is reported accurately without entering the OZ). */
  function edgeWidth(angle) {
    var ux = Math.cos(angle), uy = Math.sin(angle), total = 0;
    var maxEdge = Math.min(1.5, Math.max(0.8, lens.radius - 3.0));
    [1, -1].forEach(function (side) {
      for (var d = 0; d < maxEdge; d += 0.02) {
        var s = side * (lens.radius - 0.005 - d); // just inside edge: exact radius can round outside off-axis
        var tlt = field.tltAt(decX + s * ux, decY + s * uy);
        if (tlt != null && tlt > EDGE_LIFT_TLT_UM) total += 0.02; else break;
      }
    });
    return total / 2;
  }
  /* Alignment-zone evenness: SD of TLT between r 4.0 and radius−0.4,
   * pooled over both meridians (steep-meridian mismatch widens SD). */
  var vals = [];
  flatPts.concat(steepPts).forEach(function (p) {
    var r = Math.abs(p.s);
    if (p.tlt != null && r >= 4.0 && r <= lens.radius - 0.4) vals.push(p.tlt);
  });
  var mean = vals.length ? vals.reduce(function (a, b) { return a + b; }, 0) / vals.length : 0;
  var sd = vals.length
    ? Math.sqrt(vals.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / vals.length)
    : 0;
  var maxTlt = 0;
  flatPts.concat(steepPts).forEach(function (p) {
    if (p.tlt != null && p.tlt > maxTlt) maxTlt = p.tlt;
  });
  var bearingFlat = bearingWidth(flatPts), bearingSteep = bearingWidth(steepPts);
  var edgeFlat = edgeWidth(axis), edgeSteep = edgeWidth(axis + Math.PI / 2);
  return {
    pts: flatPts,
    flatPts: flatPts,
    steepPts: steepPts,
    centralBearingMm: (bearingFlat + bearingSteep) / 2,
    bearingFlatMm: bearingFlat,
    bearingSteepMm: bearingSteep,
    edgeLiftMm: (edgeFlat + edgeSteep) / 2,
    edgeLiftFlatMm: edgeFlat,
    edgeLiftSteepMm: edgeSteep,
    alignmentMeanUm: mean,
    alignmentSdUm: sd,
    centreTltUm: field.tltAt(decX, decY),
    maxTltUm: maxTlt
  };
}

function assess(p, cornea, lens, m) {
  var checks = [];
  function add(status, title, detail) { checks.push({ status: status, title: title, detail: detail }); }
  function bearing(min, max, guideLabel, detail) {
    add(m.centralBearingMm >= min && m.centralBearingMm <= max ? "pass" : "warn",
      "Central bearing ≈ " + m.centralBearingMm.toFixed(1) + " mm (" + guideLabel + ")",
      (detail || "Read from simulated tear layer (TLT < 18 µm within the optic zone).") +
      (m.bearingFlatMm != null
        ? " Flat meridian " + m.bearingFlatMm.toFixed(1) + " mm, steep meridian " +
          m.bearingSteepMm.toFixed(1) + " mm (mean shown)."
        : "") +
      (m.centralBearingMm < min
        ? " Suggestion: bearing too small — lens vaulting / too much sag; loosen the fit (flatter alignment or less sag depth) one step and re-check."
        : m.centralBearingMm > max
          ? " Suggestion: bearing too wide — heavy central touch; steepen / add sag one step, or reduce target, and re-check centration."
          : ""));
  }
  function edge(min, max, guideLabel, narrowDetail, wideDetail) {
    add(m.edgeLiftMm >= min && m.edgeLiftMm <= max ? "pass" : "warn",
      "Edge-lift width ≈ " + m.edgeLiftMm.toFixed(2) + " mm (" + guideLabel + ")",
      m.edgeLiftMm < min ? narrowDetail : m.edgeLiftMm > max ? wideDetail
        : "Within the guide range in simulation.");
  }
  function alignment(detail) {
    add(m.alignmentSdUm <= 15 ? "pass" : "warn",
      "Alignment tear layer mean " + m.alignmentMeanUm.toFixed(0) + " µm, SD " + m.alignmentSdUm.toFixed(0) + " µm",
      detail + (m.alignmentSdUm > 15
        ? " Suggestion: uneven alignment — check decentration first, then consider a toric periphery / asymmetricity step if one meridian pools while the other bears."
        : ""));
  }
  function diameter(chosen, suggested, ruleLabel) {
    var cov = coveragePct(chosen, cornea.hvid);
    add(Math.abs(chosen - suggested) <= 0.25 ? "pass" : "warn",
      "Diameter " + chosen.toFixed(1) + " mm (" + cov.toFixed(1) + "% of HVID; " + ruleLabel +
      " suggests " + suggested.toFixed(1) + " mm)",
      chosen < suggested - 0.25
        ? "Smaller than suggested — expect more movement / decentration."
        : chosen > suggested + 0.25
          ? "Larger than suggested — watch limbal impingement and tight fitting."
          : "Matches the diameter rule for HVID " + cornea.hvid.toFixed(1) + " mm.");
  }
  var design = p.design || p.mode || "dk4";

  if (design === "dk4") {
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

    bearing(3, 4, "guide optimal 3–4 mm",
      m.centreTltUm > 25
        ? "Central pooling in simulation — guide suggests CVA −10 µm when central pooling occurs."
        : "Read from simulated tear layer (TLT < 18 µm within the optic zone).");
    edge(0.3, 0.55, "guide ≈ 0.4 mm",
      "Narrow edge lift — consider EV +10 µm or a looser Ref-K step.",
      "Wide edge lift — consider EV −10 µm if excessive / bubble ingress.");
    alignment("Guide: tear layer evenly distributed beneath the alignment zone (anchor vs elevation point).");

    var sphEffect = Math.abs(p.target);
    add(sphEffect <= 5.0 ? "pass" : "warn",
      "Sphere effect " + sphEffect.toFixed(2) + " D (guide suggested range ≤ 5.00 D)",
      "Suggested treatment range: sphere to −5.00 D, cylinder to −1.50 D, K 39.0–46.5 D." +
      (sphEffect > 5.0 ? " Suggestion: beyond guide range — expect incomplete correction / regression; discuss partial treatment or alternative correction, do not just steepen further." : ""));
    var dk4Toric = p.dk4Variant === "dk4-toric";
    add(Math.abs(cornea.rxCyl) <= (dk4Toric ? 4.0 : 1.5) ? "pass" : "warn",
      "Refractive cylinder " + cornea.rxCyl.toFixed(2) + " D (" +
      (dk4Toric ? "dK-4 Toric effect to −4.00 DC" : "spherical dK-4 suggested ≤ 1.50 D") + ")",
      dk4Toric ? "Within the toric guide range." : "Beyond this, consider the toric design (effect to −4.00 DC).");
    var kIn = cornea.flatK >= 39 && cornea.steepK <= 46.5;
    add(kIn ? "pass" : "warn",
      "Keratometry " + cornea.flatK.toFixed(2) + " / " + cornea.steepK.toFixed(2) + " D (guide 39.0–46.5 D)",
      kIn ? "Within suggested range."
        : "Outside the guide's suggested keratometry range. Suggestion: flat K < 39 D seats loosely (watch decentration, consider larger OAD); steep K > 46.5 D seats tight (looser Ref-K step, watch staining) — trial-lens assessment essential.");

    // 7 mm-zone power difference estimate (rough proxy — measure on the
    // tangential map for real fitting).
    var pd7 = estimatePd7(cornea);
    var estBand = bandForPd7(pd7);
    if (dk4Toric) {
      var chosenBand = effectiveDk4Band(p, cornea);
      var bandDiff = DK4_BANDS.indexOf(chosenBand) - DK4_BANDS.indexOf(estBand);
      add(bandDiff === 0 ? "pass" : "warn",
        "Asymmetricity " + chosenBand + " vs est. 7 mm-zone power difference ≈ " +
        pd7.toFixed(2) + " D → " + estBand,
        (bandDiff === 0
          ? "Band matches the estimated power difference; alignment tear layer should be even between meridians. "
          : Math.abs(bandDiff) === 1
            ? "One band " + (bandDiff > 0 ? "above" : "below") + " the estimate — " +
              (bandDiff > 0 ? "steep meridian may bear tight / flat meridian pool."
                            : "steep meridian may pool / lens may rock on the flat meridian.") + " "
            : "Band mismatches the estimate by " + Math.abs(bandDiff) + " bands — recheck the 7 mm-zone " +
              "power difference on the tangential map (S/I/N/T at 3.5 mm). ") +
        "Guide: if horizontal edge lift is correct but vertical pooling is excessive, keep Ref-K and " +
        "increase asymmetricity. Diagnostic marks should sit on the steepest meridian. " +
        "Band-to-sag mapping is a modelling assumption (see README).");
      var cylTarget = p.dk4CylTarget != null ? p.dk4CylTarget : cornea.rxCyl;
      add(cylTarget >= -4.0 && cylTarget <= 0 ? "pass" : "warn",
        "Cylinder target " + cylTarget.toFixed(2) + " DC (guide effect to −4.00 DC)",
        cylTarget < -4.0 ? "Beyond the guide's toric effect range — expect residual cylinder. Suggestion: plan spectacle / soft-lens top-up for the remainder rather than over-torquing the band."
          : "Within the guide's toric range.");
    } else {
      add(pd7 <= 1.5 ? "pass" : "warn",
        "Est. 7 mm-zone power difference ≈ " + pd7.toFixed(2) + " D → " + asymmetricityBand(pd7),
        pd7 > 1.5
          ? "Guide: consider dK-4 Toric when corneal cyl at 7 mm zone > 1.50 DC; band by power difference (A1 <2.00 … A5 <4.00 D). Estimate only — measure S/I/N/T tangential values at 3.5 mm."
          : "Spherical design territory (≤1.50 D). Estimate only — measure on the tangential map.");
    }
  } else if (design === "crt") {
    diameter(p.crtDia, suggestCrtDiameter(cornea.hvid), "CRT HVID − 1.0 mm");
    bearing(3, 4, "CRT treatment zone 3–4 mm",
      m.centreTltUm > 25
        ? "Central pooling / vaulting in simulation — sag too deep: decrease RZD one 25 µm step."
        : "Centred dark zone under 3 mm suggests too much sag — decrease RZD one step.");
    edge(0.35, 0.65, "CRT ≈ 0.5 mm",
      "Tight edge lift — flatten LZA 1° and/or decrease RZD.",
      "Excessive edge lift — steepen LZA 1° (adds ≈15 µm sag).");
    alignment("Landing zone should show moderate, even tear-film touch in the mid-periphery.");
    add("pass", "Refraction over lens (ROL) target +0.50 to +1.00 D",
      "BC is changed only for ROL, never to change the fit: ROL more myopic than +0.50 → flatten BC 0.1 mm; " +
      "more hyperopic than +1.00 → steepen BC 0.1 mm. Jessen factor +0.50 D is built in.");
    add("pass", "Adjustment order (CRT guide)",
      "Lateral decentration: increase diameter, then increase RZD. Inferior decentration: increase " +
      "diameter and/or flatten LZA. Tight edge: flatten LZA, then decrease RZD.");
    if (p.crtDual) {
      var rzdDiff = Math.abs(p.crtRzd2 - p.crtRzd);
      add(rzdDiff <= 200 && Math.abs(p.crtLza2 - p.crtLza) <= 5 ? "pass" : "warn",
        "Dual Axis RZD difference " + rzdDiff + " µm, LZA difference " +
        Math.abs(p.crtLza2 - p.crtLza) + "° (guide max 200 µm / 5°)",
        "Guide starting point: 0.75–1.50 D cyl ≈ 50 µm RZD difference; 1.50–1.75 D ≈ 75 µm. " +
        "Rendered as toric periphery (pair 1 = flat meridian, pair 2 = steep — assumption)." +
        (rzdDiff > 200 || Math.abs(p.crtLza2 - p.crtLza) > 5
          ? " Suggestion: bring the difference back inside 200 µm / 5° — excess differential risks rocking and uneven treatment."
          : ""));
    } else {
      var cyl = Math.abs(cornea.steepK - cornea.flatK);
      add(cyl < 0.75 ? "pass" : "warn",
        "Corneal cylinder " + cyl.toFixed(2) + " D",
        cyl < 0.75 ? "Spherical CRT territory."
          : "Consider CRT Dual Axis (guide: ~50 µm RZD difference for 0.75–1.50 D cyl).");
    }
  } else if (design === "euclid") {
    diameter(p.euDia, suggestEuclidOAD(cornea.hvid), "Euclid HVID − 1.0 mm");
    bearing(3, 5, "assumption — guide gives no bearing width",
      m.centreTltUm > 25
        ? "Central pooling / central island pattern = too tight — loosen via alignment curves and/or diameter."
        : "Bull's-eye: central bearing, pooling ring, even alignment, thin edge ring.");
    edge(0.3, 0.65, "assumption — guide gives no edge-lift width",
      "Narrow edge lift — loosen alignment curves / check diameter.",
      "Wide edge lift — tighten alignment curves / check diameter.");
    alignment("Decentration: adjust reverse curve, alignment curves and diameter first; toric last. " +
      "Smiley (superior decentration) → tighten; frowny (inferior) → loosen.");
    var myopia = Math.abs(Math.min(0, cornea.rxSph));
    var kEu = cornea.flatK >= 39 && cornea.flatK <= 47;
    add(myopia <= 5 && Math.abs(cornea.rxCyl) <= 1.5 && kEu ? "pass" : "warn",
      "Candidate range: myopia " + myopia.toFixed(2) + " D, cyl " + Math.abs(cornea.rxCyl).toFixed(2) +
      " D, flat K " + cornea.flatK.toFixed(2) + " D (guide ≤5.00 / ≤1.50 / 39.00–47.00, age ≥6)",
      "Euclid fitting guide treatment range. Target = spherical equivalent + 0.75 D overcorrection; " +
      "lens power fixed +0.50 D; target over-refraction +0.50 D." +
      (myopia > 5 || Math.abs(cornea.rxCyl) > 1.5 || !kEu
        ? " Suggestion: outside guide range — " +
          (Math.abs(cornea.rxCyl) > 1.5 ? "consider the toric variant; " : "") +
          (myopia > 5 ? "expect residual myopia / slower effect; " : "") +
          (!kEu ? "flat K outside 39–47 D seats unpredictably, trial lens essential; " : "") +
          "confirm candidacy before ordering."
        : ""));
    var sagDiff = sagDifferenceUm(cornea, 8);
    add(sagDiff <= 30 ? "pass" : "warn",
      "Est. elevation difference at 8 mm chord ≈ " + sagDiff.toFixed(0) + " µm (toric if > 30 µm)",
      sagDiff > 30
        ? "Guide toric criteria: elevation difference > 30 µm between principal meridians, limbus-to-limbus " +
          "astigmatism (≥8 mm extent), or cyl ≤1.50 D with decentration uncorrectable by reverse/alignment/" +
          "diameter changes. Apical astigmatism confined to the central 4–6 mm is not a toric indication."
        : "Spherical territory by the elevation criterion (estimate from the conic model — measure on topography).");
    if (p.euVariant === "toric") {
      var toricity = effectiveEuclidToricityUm(p, cornea);
      var torDiff = toricity - sagDiff;
      add(Math.abs(torDiff) <= 15 ? "pass" : "warn",
        "Toricity built for " + toricity.toFixed(0) + " µm vs est. elevation difference " +
        sagDiff.toFixed(0) + " µm",
        Math.abs(torDiff) <= 15
          ? "Toricity matches the estimated elevation difference; alignment 2 should kiss evenly on both meridians. "
          : torDiff > 0
            ? "Toricity exceeds the corneal elevation difference — steep meridian may bear tight. "
            : "Toricity below the corneal elevation difference — steep meridian may pool / lens may rock. " +
              "Rendered as a steep-meridian sag differential across alignment 2 (modelling assumption).");
    }
    if (cornea.ecc < 0.35) {
      add("warn", "Low corneal e-value (" + cornea.ecc.toFixed(2) + ")",
        "Guide: low e-values may need longer adaptation / enhanced design. Suggestion: warn the patient about slower / incomplete flattening and schedule closer topography follow-up.");
    }
    add("pass", "Follow-up (guide)", "1 day, 1 week, 1 month, then 3, 6 and 12 months.");
  } else if (design === "contex") {
    diameter(p.cxDia, suggestContexDiameter(cornea.hvid), "Contex 10.0–10.6 mm centres best");
    bearing(3, 5, "quick fit guide 3–5 mm",
      "Base curve should show 2–4 mm of central bearing and cover the pupil; checklist: 3–5 mm bearing, " +
      "narrow brilliant 360° pooling ring, wide heavy mid-peripheral bearing, ~1 mm blink movement.");
    edge(0.25, 0.65, "assumption",
      "Narrow edge lift — raise e-value 0.05 (≈11 µm looser).",
      "Wide edge lift — lower e-value 0.05 (≈11 µm tighter).");
    alignment("Alignment curve forces centration; medium-to-heavy bearing expected.");
    add(Math.abs(p.cxE - cornea.ecc) <= 0.1 ? "pass" : "warn",
      "Design e " + p.cxE.toFixed(2) + " vs corneal e " + cornea.ecc.toFixed(2),
      "Tight lens → raise e (+0.05 loosens ≈11 µm); loose lens → lower e (−0.05 tightens ≈11 µm). " +
      "Design code " + p.cxK.toFixed(2) + "/" + p.cxTarget.toFixed(2) + " (" + p.cxE.toFixed(2) + "e).");
  } else if (design === "dreamlens") {
    diameter(p.dlDia, suggestDreamLensDiameter(cornea.hvid), "10.0/10.5/10.9 mm sizes");
    bearing(3, 5, "assumption",
      "Topography-designed lens; judge centration and treatment zone on topography, pattern as a guide.");
    edge(0.3, 0.65, "assumption",
      "Narrow edge lift — flatten alignment (≥0.50 D steps).",
      "Wide edge lift — steepen alignment (≥0.50 D steps).");
    alignment("Lens riding high or low is corrected through the alignment zone in changes of at least 0.50 D.");
    add(p.dlOz >= 5.0 && p.dlOz <= 6.2 ? "pass" : "warn",
      "Optic zone " + p.dlOz.toFixed(1) + " mm (reported range 5.0–6.2 mm)",
      "Smaller optic zones increase relative peripheral plus; watch night-vision symptoms with large pupils." +
      (p.dlOz < 5.0 ? " Suggestion: below reported range — check pupil size; enlarge OZ if night glare is a concern."
        : p.dlOz > 6.2 ? " Suggestion: above reported range — peripheral plus effect weakens; reduce OZ if myopia control is the goal." : ""));
  } else if (design === "menicon") {
    diameter(p.mnDia, suggestMeniconDiameter(cornea.hvid), "diameter from corneal diameter (assumption HVID − 0.9)");
    bearing(3, 5, "assumption",
      "Tangential periphery should land evenly; fluorescence alone is not sufficiently accurate — " +
      "confirm with topography difference maps.");
    edge(0.3, 0.65, "assumption",
      "Narrow edge lift — tangential landing too steep / lens too tight.",
      "Wide edge lift — tangential landing too flat / bubble ingress risk.");
    alignment("Periphery is built from peripheral corneal shape (tangents); uneven alignment suggests toric variant.");
    add(m.centreTltUm >= 5 && m.centreTltUm <= 20 ? "pass" : "warn",
      "Apical clearance ≈ " + m.centreTltUm.toFixed(0) + " µm (design target ≈10 µm)",
      "Bloom Night maintains central clearance when compression factor changes; Z Night clearance " +
      "changes with base curve. Simulated value depends on seating assumption." +
      (m.centreTltUm < 5 ? " Suggestion: clearance too low — central touch risk; flatten base curve / reduce compression factor."
        : m.centreTltUm > 20 ? " Suggestion: clearance too high — vaulting; steepen base curve / increase compression factor." : ""));
    var bloom = meniconIsBloom(p);
    add(!bloom || Math.abs(Math.min(0, cornea.rxSph)) <= 4 ? "pass" : "warn",
      bloom ? "Bloom Night range: myopia to −4.00 D (CE myopia management)" : "Z Night: myopia correction design",
      "Material Menicon Z (tisilfocon A), Dk 163. Toric variant available for higher corneal astigmatism. " +
      "Fitting via Easyfit software from topography; certified fitters only." +
      (bloom && Math.abs(Math.min(0, cornea.rxSph)) > 4
        ? " Suggestion: myopia beyond Bloom Night CE range — Z Night is the myopia-correction design to consider instead."
        : ""));
    if (meniconIsToric(p)) {
      var landR = Math.max(3.5, p.mnDia / 2 - 0.4);
      var estDiff = sagDifferenceUm(cornea, landR * 2);
      var mnDiff = effectiveMeniconToricUm(p, cornea);
      add(Math.abs(mnDiff - estDiff) <= 20 ? "pass" : "warn",
        "Toric sag differential " + mnDiff.toFixed(0) + " µm vs est. corneal sag difference " +
        estDiff.toFixed(0) + " µm at the landing radius",
        Math.abs(mnDiff - estDiff) <= 20
          ? "Differential matches the cornea; tangential landing should be even between meridians. "
          : mnDiff > estDiff
            ? "Differential exceeds the corneal sag difference — steep meridian may bear tight. "
            : "Differential below the corneal sag difference — steep meridian may pool. " +
              "Rendered as a steep-meridian sag shift over the landing (modelling assumption; " +
              "Easyfit calculates the real tangential periphery from topography).");
    } else if (Math.abs(cornea.steepK - cornea.flatK) >= 1.5) {
      add("warn", "Corneal cylinder " + Math.abs(cornea.steepK - cornea.flatK).toFixed(2) + " D",
        "Consider the toric variant (Bloom Night Toric / Z Night Toric) for higher corneal astigmatism.");
    }
  } else if (design === "generic") {
    diameter(p.gnDia, suggestGenericDiameter(cornea.hvid), "95% HVID starting point (assumption)");
    bearing(3, 5, "generic bull's-eye",
      "Central bearing with a pooling ring and even alignment is the generic target pattern.");
    edge(0.3, 0.65, "generic ≈0.4–0.5 mm",
      "Narrow edge lift — flatten peripheral curve or reduce alignment sag.",
      "Wide edge lift — steepen peripheral curve or increase alignment sag.");
    alignment("Uneven alignment on a toric cornea suggests a toric periphery design.");
    if (p.gnAlignR2 > 0) {
      add("pass", "Toric periphery: alignment radius flat " + p.gnAlignR.toFixed(2) +
        " mm / steep " + p.gnAlignR2.toFixed(2) + " mm",
        "Steep-meridian alignment radius rendered as a toric periphery (other zones shared). " +
        (p.gnAlignR2 < p.gnAlignR
          ? "Steeper steep-meridian alignment = more sag on the steep meridian."
          : "Steep-meridian alignment is flatter than the flat meridian — check the radii are not swapped."));
    }
    add("pass", "Generic design — calibrate against cases",
      "Zone radii/widths are direct inputs. Contribute anonymised cases for this design so the " +
      "community can fit real zone geometry (see CONTRIBUTING.md).");
  } else { // rgp
    var covR = coveragePct(p.rgpDia, cornea.hvid);
    add("pass", "Diameter " + p.rgpDia.toFixed(1) + " mm (" + covR.toFixed(0) + "% of HVID)",
      "Typical RGP diameters sit well inside the limbus; assess movement and lid interaction on eye.");
    add(m.centreTltUm < 12 ? "pass" : "warn",
      "Central tear layer ≈ " + m.centreTltUm.toFixed(0) + " µm",
      m.centreTltUm < 12 ? "Central alignment / light touch."
        : "Central pooling — base curve may be steep relative to flat K. Suggestion: flatten base curve 0.05 mm and re-check the pattern.");
    add(m.edgeLiftMm >= 0.2 ? "pass" : "warn",
      "Edge-lift width ≈ " + m.edgeLiftMm.toFixed(2) + " mm",
      m.edgeLiftMm >= 0.2 ? "Adequate edge lift supports tear exchange and lens removal."
        : "Edge lift too narrow — tear exchange and removal suffer. Suggestion: flatten peripheral curve / increase edge lift one step.");
  }
  return checks;
}

function powerOutputs(p, cornea, lens) {
  var rxCornealSph = vertexConvert(cornea.rxSph, cornea.vertex);
  var rxCornealCyl = vertexConvert(cornea.rxSph + cornea.rxCyl, cornea.vertex) - rxCornealSph;
  var out = [];
  out.push(["Rx at corneal plane", rxCornealSph.toFixed(2) + " / " + rxCornealCyl.toFixed(2) + " D"]);
  var design = p.design || p.mode || "dk4";
  if (design === "rgp") {
    var tearLens = lens.bcD - cornea.flatK;
    out.push(["Base curve", lens.bcD.toFixed(2) + " D  (" + p.rgpBc.toFixed(2) + " mm)"]);
    out.push(["Tear lens (BC − flat K)", (tearLens >= 0 ? "+" : "") + tearLens.toFixed(2) + " D"]);
    out.push(["Recommended lens power", (rxCornealSph - tearLens).toFixed(2) + " D sphere"]);
    out.push(["Residual cyl (corneal, uncorrected by sphere RGP)",
      (rxCornealCyl + (cornea.steepK - cornea.flatK)).toFixed(2) + " D approx."]);
    return out;
  }
  var flattening = (design === "dk4" ? p.refK : cornea.flatK) - lens.bcD;
  out.push(["Base curve (approx.)", lens.bcD.toFixed(2) + " D  (" + radiusFromK(lens.bcD).toFixed(2) + " mm)"]);
  out.push(["Corneal flattening vs flat K", flattening.toFixed(2) + " D"]);
  if (design === "dk4") {
    if (p.dk4Variant === "dk4-toric") {
      out.push(["Asymmetricity / cyl target", effectiveDk4Band(p, cornea) + " / " +
        (p.dk4CylTarget != null ? p.dk4CylTarget : cornea.rxCyl).toFixed(2) + " DC"]);
    }
    out.push(["Lens power (estimate)", (rxCornealSph + flattening).toFixed(2) + " D"]);
    out.push(["Predicted morning residual", (rxCornealSph + flattening).toFixed(2) + " D sphere (before daytime regression)"]);
  } else if (design === "crt") {
    out.push(["Lens designation", p.crtBc.toFixed(1) + "-" + p.crtRzd +
      (p.crtDual ? "/" + p.crtRzd2 : "") + "-" + p.crtLza + (p.crtDual ? "/" + p.crtLza2 : "") +
      "  ⌀" + p.crtDia.toFixed(1)]);
    out.push(["Target / Jessen", p.crtTarget.toFixed(2) + " D / +0.50 D built in"]);
    out.push(["Predicted morning residual", (rxCornealSph + flattening).toFixed(2) + " D sphere (ROL target +0.50 to +1.00 D over lens)"]);
  } else if (design === "euclid") {
    out.push(["Target (sph. equiv. + 0.75)", p.euTarget.toFixed(2) + " D"]);
    if (p.euVariant === "toric") {
      out.push(["Toricity (elevation diff. built for)",
        effectiveEuclidToricityUm(p, cornea).toFixed(0) + " µm"]);
    }
    out.push(["Lens power (guide)", "+0.50 D fixed; target over-refraction +0.50 D"]);
    out.push(["Predicted morning residual", (rxCornealSph + flattening).toFixed(2) + " D sphere (before daytime regression)"]);
  } else if (design === "contex") {
    out.push(["Design code", p.cxK.toFixed(2) + "/" + p.cxTarget.toFixed(2) +
      " (" + p.cxE.toFixed(2) + "e) / " + radiusFromK(lens.bcD).toFixed(2) + " / " + p.cxDia.toFixed(1)]);
    out.push(["Predicted morning residual", (rxCornealSph + flattening).toFixed(2) + " D sphere (before daytime regression)"]);
  } else if (design === "menicon") {
    out.push(["Compression factor", p.mnCompression.toFixed(2) + " D"]);
    if (meniconIsToric(p)) {
      out.push(["Toric sag differential", effectiveMeniconToricUm(p, cornea).toFixed(0) + " µm"]);
    }
    out.push(["Predicted morning residual", (rxCornealSph + flattening).toFixed(2) + " D sphere (before daytime regression)"]);
  } else if (design === "generic") {
    out.push(["Zone radii BC/rev/align/periph",
      [p.gnBcR, p.gnRevR, p.gnAlignR, p.gnPerR].map(function (r) { return r.toFixed(2); }).join(" / ") + " mm"]);
    if (p.gnAlignR2 > 0) {
      out.push(["Alignment radius, steep meridian", p.gnAlignR2.toFixed(2) + " mm (toric periphery)"]);
    }
    out.push(["Target / Jessen", p.gnTarget.toFixed(2) + " D / " + p.gnJessen.toFixed(2) + " D"]);
    out.push(["Predicted morning residual", (rxCornealSph + flattening).toFixed(2) + " D sphere (before daytime regression)"]);
  } else { // dreamlens
    out.push(["Target / Jessen", p.dlTarget.toFixed(2) + " D / +0.75 D"]);
    out.push(["Predicted morning residual", (rxCornealSph + flattening).toFixed(2) + " D sphere (before daytime regression)"]);
  }
  return out;
}

/* ---------------- browser UI ---------------- */

var DESIGN_PANELS = {
  dk4: "dk4Inputs", crt: "crtInputs", euclid: "euclidInputs", contex: "contexInputs",
  dreamlens: "dreamlensInputs", menicon: "meniconInputs", generic: "genericInputs", rgp: "rgpInputs"
};
var INPUT_IDS = ["flatK", "steepK", "axis", "ecc", "hvid", "rxSph", "rxCyl", "vertex",
  "dk4Variant", "refK", "target", "oad", "jessen", "cva", "ev", "dk4Band", "dk4CylTarget",
  "crtBc", "crtRzd", "crtLza", "crtDia", "crtTarget", "crtDual", "crtRzd2", "crtLza2",
  "euVariant", "euTarget", "euDia", "euAlign", "euToricityUm",
  "cxK", "cxTarget", "cxE", "cxDia", "cxOz",
  "dlDia", "dlTarget", "dlAlign", "dlOz",
  "mnVariant", "mnDia", "mnTarget", "mnCompression", "mnToricUm",
  "gnBcR", "gnRevR", "gnAlignR", "gnAlignR2", "gnPerR", "gnBoz", "gnRevW", "gnAlignW",
  "gnDia", "gnTarget", "gnJessen",
  "rgpBc", "rgpDia", "decX", "decY"];

function readInputs() {
  function num(id) { return parseFloat(document.getElementById(id).value) || 0; }
  /* Optional numeric: blank = null (auto/default derived from cornea). */
  function optNum(id) {
    var v = document.getElementById(id).value;
    return v === "" || v == null ? null : parseFloat(v);
  }
  function val(id) { return document.getElementById(id).value; }
  var cornea = {
    flatK: num("flatK"), steepK: num("steepK"), axis: num("axis"), ecc: num("ecc"),
    hvid: num("hvid"), rxSph: num("rxSph"), rxCyl: num("rxCyl"), vertex: num("vertex")
  };
  /* Imported topography overrides the demo conic shape (K/axis/e inputs
   * remain as derived values for suggestions and checks). */
  if (document.getElementById("corneaSource").value === "imported" && importedSurface) {
    cornea.surface = importedSurface;
  }
  var p = {
    design: val("design"),
    dk4Variant: val("dk4Variant"), refK: num("refK"), target: num("target"), oad: num("oad"),
    jessen: num("jessen"), cva: num("cva"), ev: num("ev"),
    dk4Band: val("dk4Band"), dk4CylTarget: num("dk4CylTarget"),
    crtBc: num("crtBc"), crtRzd: num("crtRzd"), crtLza: num("crtLza"), crtDia: num("crtDia"),
    crtTarget: num("crtTarget"), crtDual: document.getElementById("crtDual").checked,
    crtRzd2: num("crtRzd2"), crtLza2: num("crtLza2"),
    euVariant: val("euVariant"), euTarget: num("euTarget"), euDia: num("euDia"), euAlign: num("euAlign"),
    euToricityUm: optNum("euToricityUm"),
    cxK: num("cxK"), cxTarget: num("cxTarget"), cxE: num("cxE"), cxDia: num("cxDia"), cxOz: num("cxOz"),
    dlDia: num("dlDia"), dlTarget: num("dlTarget"), dlAlign: num("dlAlign"), dlOz: num("dlOz"),
    mnVariant: val("mnVariant"), mnDia: num("mnDia"), mnTarget: num("mnTarget"),
    mnCompression: num("mnCompression"), mnToricUm: optNum("mnToricUm"),
    gnBcR: num("gnBcR"), gnRevR: num("gnRevR"), gnAlignR: num("gnAlignR"),
    gnAlignR2: num("gnAlignR2"), gnPerR: num("gnPerR"),
    gnBoz: num("gnBoz"), gnRevW: num("gnRevW"), gnAlignW: num("gnAlignW"),
    gnDia: num("gnDia"), gnTarget: num("gnTarget"), gnJessen: num("gnJessen"),
    rgpBc: num("rgpBc"), rgpDia: num("rgpDia"),
    decX: num("decX"), decY: num("decY")
  };
  p.mode = p.design; // legacy field
  return { cornea: cornea, p: p };
}

function suggestionText(cornea, p) {
  switch (p.design) {
    case "crt":
      return "CRT guide: diameter = HVID − 1.0 mm → " + suggestCrtDiameter(cornea.hvid).toFixed(1) +
        " mm (0.5 mm steps). Starting BC ≈ flat K + target − 0.50 Jessen = " +
        radiusFromK(cornea.flatK + p.crtTarget - 0.5).toFixed(2) + " mm.";
    case "euclid":
      return "Euclid guide (Three Factor Fitting): diameter = HVID − 1.0 mm → " +
        suggestEuclidOAD(cornea.hvid).toFixed(1) + " mm. Target = spherical equivalent + 0.75 D." +
        (p.euVariant === "toric"
          ? " Toricity auto = est. elevation difference at 8 mm chord ≈ " +
            sagDifferenceUm(cornea, 8).toFixed(0) + " µm (guide toric if > 30 µm)."
          : "");
    case "contex":
      return "Contex: 10.0–10.6 mm diameters centre best → suggested " +
        suggestContexDiameter(cornea.hvid).toFixed(1) + " mm. Start e at the corneal e (" +
        cornea.ecc.toFixed(2) + ").";
    case "dreamlens":
      return "DreamLens sizes 10.0 / 10.5 / 10.9 mm → nearest suggested " +
        suggestDreamLensDiameter(cornea.hvid).toFixed(1) + " mm (sizing rule an assumption).";
    case "menicon":
      return "Menicon: diameter calculated from corneal diameter by Easyfit → assumed " +
        suggestMeniconDiameter(cornea.hvid).toFixed(1) + " mm (HVID − 0.9)." +
        (meniconIsToric(p)
          ? " Toric differential auto = est. corneal sag difference at landing radius ≈ " +
            effectiveMeniconToricUm({ mnDia: p.mnDia, mnToricUm: null }, cornea).toFixed(0) + " µm."
          : "");
    case "generic":
      return "Generic starting point: diameter 95% of HVID → " +
        suggestGenericDiameter(cornea.hvid).toFixed(1) + " mm (assumption).";
    case "rgp":
      return "RGP: base curve near flat K (" + radiusFromK(cornea.flatK).toFixed(2) +
        " mm), diameter well inside the limbus.";
    default:
      return "Guide suggestions: Ref-K " + suggestRefK(cornea.flatK, cornea.steepK).toFixed(2) +
        " D (= flattest K); OAD " + suggestOAD(cornea.hvid).toFixed(1) + " mm (95% of HVID " +
        cornea.hvid.toFixed(1) + " mm, coverage " + coveragePct(suggestOAD(cornea.hvid), cornea.hvid).toFixed(1) +
        "%). Current coverage " + coveragePct(p.oad, cornea.hvid).toFixed(1) + "%." +
        (p.dk4Variant === "dk4-toric"
          ? " Est. 7 mm-zone power difference ≈ " + estimatePd7(cornea).toFixed(2) +
            " D → asymmetricity " + bandForPd7(estimatePd7(cornea)) + "."
          : "");
  }
}

var GUIDE_NOTES = {
  dk4: "Criteria summarised from the Oculus OCUVIQ dK-4 / dK-4 Toric Quick Fitting Guides (see README).",
  crt: "Criteria summarised from the Paragon CRT fitting guide (see README). RZD/LZA-to-sag mapping is a documented approximation.",
  euclid: "Criteria summarised from the Euclid Fitting Guide and Euclid Fitting Guide Toric (see README). Zone radii are not published; alignment step size is an assumption.",
  contex: "Criteria summarised from the Contex OK E-System quick fit guide (see README).",
  dreamlens: "DreamLens is topography-designed; published parameters are sparse, so most geometry here is assumption (see README).",
  menicon: "Menicon Bloom Night / Z Night are fitted from topography with Easyfit; tangential-landing geometry here is an approximation (see README).",
  generic: "Generic custom design: direct zone radii/widths for any other design. Calibrate against contributed cases.",
  rgp: "Simple spherical RGP assessment."
};

function tltColour(tlt) {
  // µm -> fluorescein-like colour: dark bearing -> green pooling -> pale deep.
  if (tlt == null) return null;
  var stops = [
    [0, [4, 18, 12]], [8, [8, 38, 24]], [20, [12, 64, 36]],
    [45, [20, 110, 58]], [80, [52, 150, 84]], [130, [120, 190, 130]]
  ];
  if (tlt <= stops[0][0]) return stops[0][1];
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
      var x = (px - W / 2) / scale, y = (H / 2 - py) / scale; // +y superior
      var idx = (py * W + px) * 4;
      var r = Math.hypot(x, y);
      var col;
      if (r > cornea.hvid / 2) col = [30, 41, 59];           // outside cornea
      else {
        var t = field.tltAt(x, y);
        col = t == null ? [71, 85, 105] : tltColour(t);       // cornea w/o lens vs pattern
        /* Imported topography: hatch the fitted-conic extrapolation zone
         * beyond the measured radius so it is never mistaken for data. */
        if (cornea.surface && r > cornea.surface.measuredRadius) {
          col = col.map(function (v) { return Math.round(v * 0.55); });
          if ((px + py) % 9 < 2) col = col.map(function (v) { return Math.min(255, v + 70); });
        }
      }
      img.data[idx] = col[0]; img.data[idx + 1] = col[1]; img.data[idx + 2] = col[2]; img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  ctx.strokeStyle = "rgba(226,232,240,0.85)"; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(W / 2 + p.decX * scale, H / 2 - p.decY * scale, lens.radius * scale, 0, 2 * Math.PI); ctx.stroke();
  if (cornea.surface) {
    ctx.strokeStyle = "rgba(248,250,252,0.75)"; ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, cornea.surface.measuredRadius * scale, 0, 2 * Math.PI); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(248,250,252,0.9)"; ctx.font = "12px system-ui";
    ctx.fillText("measured " + cornea.surface.measuredRadius.toFixed(1) + " mm",
      W / 2 + cornea.surface.measuredRadius * scale * 0.72,
      H / 2 + cornea.surface.measuredRadius * scale * 0.72);
  }
  ctx.strokeStyle = "rgba(148,163,184,0.6)";
  ctx.beginPath(); ctx.arc(W / 2, H / 2, (cornea.hvid / 2) * scale, 0, 2 * Math.PI); ctx.stroke();
  ctx.fillStyle = "rgba(226,232,240,0.9)"; ctx.font = "12px system-ui";
  ctx.fillText("lens edge", W / 2 + p.decX * scale + lens.radius * scale * 0.72, H / 2 - p.decY * scale - lens.radius * scale * 0.72);
  ctx.fillText("HVID", W / 2 + (cornea.hvid / 2) * scale * 0.72, H / 2 - (cornea.hvid / 2) * scale * 0.72);
}

function drawProfile(canvas, m, lens) {
  var ctx = canvas.getContext("2d");
  var W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  var xMax = lens.radius + 0.5;
  var yMax = Math.max(60, m.maxTltUm * 1.15);
  function X(s) { return ((s + xMax) / (2 * xMax)) * (W - 50) + 40; }
  function Y(t) { return H - 24 - (t / yMax) * (H - 44); }
  ctx.strokeStyle = "rgba(148,163,184,0.5)"; ctx.fillStyle = "rgba(148,163,184,0.95)";
  ctx.font = "11px system-ui"; ctx.lineWidth = 1;
  [0, 25, 50, 100].forEach(function (t) {
    if (t > yMax) return;
    ctx.beginPath(); ctx.moveTo(40, Y(t)); ctx.lineTo(W - 10, Y(t)); ctx.stroke();
    ctx.fillText(t + "µm", 2, Y(t) + 3);
  });
  /* Flat vs steep meridian through the lens centre (s = signed distance
   * from lens centre along each meridian). */
  function plotLine(pts, colour) {
    ctx.strokeStyle = colour; ctx.lineWidth = 2; ctx.beginPath();
    var started = false;
    pts.forEach(function (pt) {
      if (pt.tlt == null) { started = false; return; }
      if (!started) { ctx.moveTo(X(pt.s), Y(pt.tlt)); started = true; }
      else ctx.lineTo(X(pt.s), Y(pt.tlt));
    });
    ctx.stroke();
  }
  plotLine(m.flatPts || m.pts, "#4ade80");
  if (m.steepPts) plotLine(m.steepPts, "#fbbf24");
  ctx.font = "11px system-ui";
  ctx.fillStyle = "#4ade80"; ctx.fillText("— flat meridian", W - 210, 16);
  ctx.fillStyle = "#fbbf24"; ctx.fillText("— steep meridian", W - 115, 16);
  ctx.strokeStyle = "rgba(226,232,240,0.7)"; ctx.setLineDash([4, 4]);
  [-lens.radius, lens.radius].forEach(function (s) {
    ctx.beginPath(); ctx.moveTo(X(s), 8); ctx.lineTo(X(s), H - 24); ctx.stroke();
  });
  ctx.setLineDash([]);
  ctx.fillStyle = "rgba(148,163,184,0.95)";
  ctx.fillText("−" + xMax.toFixed(1) + " mm", 40, H - 8);
  ctx.fillText("+" + xMax.toFixed(1) + " mm", W - 62, H - 8);
  ctx.fillText("0 = lens centre", W / 2 - 34, H - 8);
}

/* ---- topography import UI state ---- */
var importedSurface = null;
var topoMapCache = null;

function topoOptNum(id) {
  var v = document.getElementById(id).value;
  return v === "" || v == null ? null : parseFloat(v);
}
function applyParsedTopography(parsed, label) {
  var status = document.getElementById("topoStatus");
  var surface = reconstructCornea(parsed.points, parsed);
  importedSurface = surface;
  topoMapCache = null;
  document.getElementById("corneaSource").value = "imported";
  /* Auto-fill demo inputs from derived indices (HVID stays manual). */
  var idx = surface.indices;
  document.getElementById("flatK").value = idx.simKFlat.toFixed(2);
  document.getElementById("steepK").value = idx.simKSteep.toFixed(2);
  document.getElementById("axis").value = idx.simKAxis.toFixed(0);
  document.getElementById("ecc").value = idx.ecc.toFixed(2);
  status.className = "hint";
  status.textContent = "Imported " + label + ": " + parsed.format + " / " + parsed.valueType +
    ", " + surface.pointCount + " points, measured radius " +
    surface.measuredRadius.toFixed(2) + " mm (fitted-conic extrapolation beyond). " +
    ((parsed.warnings || []).concat(surface.warnings || []).join(" ") || "");
  render();
}
function topoLoadError(e) {
  var status = document.getElementById("topoStatus");
  status.className = "hint error";
  status.textContent = e && e.message ? e.message : "Could not read that file.";
}
function loadTopographyText(text, filename, label) {
  try {
    var parsed = parseTopography(text, {
      filename: filename,
      format: document.getElementById("topoFormat").value,
      valueType: document.getElementById("topoValueType").value,
      zUnit: document.getElementById("topoZUnit").value,
      sign: document.getElementById("topoSign").value,
      firstRadius: topoOptNum("topoFirstRadius"),
      radiusStep: topoOptNum("topoRadiusStep"),
      meridianCount: topoOptNum("topoMeridians")
    });
    applyParsedTopography(parsed, label);
  } catch (e) { topoLoadError(e); }
}
/* File import: Keratron .ZLB (+ optional companion .XLB dropped/selected
 * together) is parsed as binary; anything else as topography text. */
function loadTopographyFiles(fileList) {
  var files = Array.prototype.slice.call(fileList || []);
  if (!files.length) return;
  var zlb = null, xlb = null, other = null;
  files.forEach(function (f) {
    if (/\.zlb$/i.test(f.name)) zlb = f;
    else if (/\.xlb$/i.test(f.name)) xlb = f;
    else other = other || f;
  });
  if (zlb) {
    var reads = [zlb.arrayBuffer()];
    if (xlb) reads.push(xlb.arrayBuffer());
    Promise.all(reads).then(function (bufs) {
      try {
        var parsed = parseKeratronZlb(bufs[0], bufs[1] || null);
        applyParsedTopography(parsed,
          zlb.name + (xlb ? " + " + xlb.name : " (no .XLB companion)"));
      } catch (e) { topoLoadError(e); }
    }).catch(topoLoadError);
  } else if (xlb) {
    topoLoadError(topoError("That is the .XLB radial-distance companion on its own. " +
      "Drop the matching .ZLB elevation file together with it."));
  } else if (other) {
    if (/\.(alb|tlb|rad|pup|prc|vid|cal|pat|mdb|tms)$/i.test(other.name)) {
      topoLoadError(topoError(other.name + " is not imported directly. For Keratron " +
        "Scout, drop the .ZLB elevation file (with its companion .XLB); " +
        ".ALB/.TLB power maps are not needed. Tomey .tms import is not supported."));
      return;
    }
    other.text().then(function (t) { loadTopographyText(t, other.name, other.name); })
      .catch(topoLoadError);
  }
}
function updateTopoIndices(cornea) {
  var el = document.getElementById("topoIndices");
  /* Key off the surface actually in use: switching source back to Demo
   * must clear the indices even though importedSurface still exists. */
  if (!cornea.surface) { el.innerHTML = ""; return; }
  var idx = cornea.surface.indices;
  var rows = [
    ["SimK (central fit)", idx.simKFlat.toFixed(2) + " / " + idx.simKSteep.toFixed(2) +
      " D @ " + idx.simKAxis.toFixed(0) + "°"],
    ["Eccentricity (fit)", idx.ecc.toFixed(2)],
    ["Apex offset", idx.apexOffsetMm.toFixed(2) + " mm"],
    ["Measured diameter", idx.measuredDiameterMm.toFixed(2) + " mm (" +
      (idx.measuredDiameterMm / cornea.hvid * 100).toFixed(0) + "% of HVID)"],
    ["Elevation RMS vs conic", idx.rmsVsConicUm.toFixed(1) + " µm"]
  ];
  el.innerHTML = rows.map(function (r) {
    return "<dt>" + r[0] + "</dt><dd>" + r[1] + "</dd>";
  }).join("");
}

function elevColour(um) {
  var stops = [[-60, [37, 99, 235]], [-25, [147, 197, 253]], [0, [248, 250, 252]],
    [25, [252, 165, 165]], [60, [220, 38, 38]]];
  return colourStops(stops, um);
}
function axialColour(d) {
  var stops = [[38, [29, 78, 216]], [40.5, [6, 182, 212]], [43, [34, 197, 94]],
    [45.5, [234, 179, 8]], [48, [220, 38, 38]]];
  return colourStops(stops, d);
}
function colourStops(stops, v) {
  if (v <= stops[0][0]) return stops[0][1];
  for (var i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      var a = stops[i - 1], b = stops[i], f = (v - a[0]) / (b[0] - a[0]);
      return a[1].map(function (c, k) { return Math.round(c + (b[1][k] - c) * f); });
    }
  }
  return stops[stops.length - 1][1];
}

/* Elevation (vs fitted conic) + axial + tangential power maps. Base images are cached
 * per surface; rings/lens overlay are redrawn each render. */
function drawTopoMaps(cornea, lens, p) {
  var wrap = document.getElementById("topoMaps");
  if (!cornea.surface) { wrap.hidden = true; return; }
  wrap.hidden = false;
  var surface = cornea.surface, viewR = 6.2;
  if (!topoMapCache || topoMapCache.id !== surface.id) {
    topoMapCache = { id: surface.id, elev: null, axial: null, tangential: null };
    [["elev", function (x, y) {
        return elevColour(-(surfaceSagXY(surface, x, y) -
          fittedConicSag(surface.fitted, x, y)) * 1000);
      }],
     ["axial", function (x, y) { return axialColour(axialPowerAt(surface, x, y)); }],
     ["tangential", function (x, y) { return axialColour(tangentialPowerAt(surface, x, y)); }]]
    .forEach(function (pair) {
      var c = document.createElement("canvas"); c.width = 260; c.height = 260;
      var ctx = c.getContext("2d"), scale = 130 / viewR;
      var img = ctx.createImageData(260, 260);
      for (var py = 0; py < 260; py++) {
        for (var px = 0; px < 260; px++) {
          var x = (px - 130) / scale, y = (130 - py) / scale;
          var r = Math.hypot(x, y), idx = (py * 260 + px) * 4, col;
          if (r > viewR) col = [30, 41, 59];
          else {
            col = pair[1](x, y);
            if (r > surface.measuredRadius) {
              col = col.map(function (v) { return Math.round(v * 0.45); });
            }
          }
          img.data[idx] = col[0]; img.data[idx + 1] = col[1];
          img.data[idx + 2] = col[2]; img.data[idx + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      topoMapCache[pair[0]] = c;
    });
  }
  [["elevMap", topoMapCache.elev], ["axialMap", topoMapCache.axial],
   ["tangentialMap", topoMapCache.tangential]].forEach(function (pair) {
    var canvas = document.getElementById(pair[0]);
    var ctx = canvas.getContext("2d"), scale = 130 / viewR;
    ctx.drawImage(pair[1], 0, 0);
    ctx.strokeStyle = "rgba(15,23,42,0.55)"; ctx.lineWidth = 1;
    [1.5, 2.5, 3.5].forEach(function (r) {
      ctx.beginPath(); ctx.arc(130, 130, r * scale, 0, 2 * Math.PI); ctx.stroke();
    });
    ctx.strokeStyle = "rgba(248,250,252,0.9)"; ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(130, 130, surface.measuredRadius * scale, 0, 2 * Math.PI); ctx.stroke();
    ctx.setLineDash([]);
    if (document.getElementById("overlayLens").checked) {
      ctx.strokeStyle = "rgba(15,23,42,0.95)"; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(130 + p.decX * scale, 130 - p.decY * scale, lens.radius * scale, 0, 2 * Math.PI);
      ctx.stroke();
    }
  });
}

var lastRender = null; // {cornea, lens, field, p} for hover readouts
function render() {
  var inp = readInputs(), cornea = inp.cornea, p = inp.p;
  /* Second-meridian inputs only apply to toric variants. */
  document.getElementById("dk4ToricInputs").hidden = p.dk4Variant !== "dk4-toric";
  document.getElementById("euToricInputs").hidden = p.euVariant !== "toric";
  document.getElementById("mnToricInputs").hidden = !meniconIsToric(p);
  /* Blank toricity/differential = auto; show the auto value as placeholder. */
  document.getElementById("euToricityUm").placeholder =
    "auto ≈ " + sagDifferenceUm(cornea, 8).toFixed(0);
  document.getElementById("mnToricUm").placeholder =
    "auto ≈ " + effectiveMeniconToricUm({ mnDia: p.mnDia, mnToricUm: null }, cornea).toFixed(0);
  var lens = buildLens(p, cornea);
  var field = makeTltField(cornea, lens, p.decX, p.decY);
  lastRender = { cornea: cornea, lens: lens, field: field, p: p };
  var m = profileMetrics(field, lens, p.decX, p.decY, cornea.axis);

  document.getElementById("decXVal").textContent = p.decX.toFixed(1);
  document.getElementById("decYVal").textContent = p.decY.toFixed(1);
  document.getElementById("suggestions").textContent = suggestionText(cornea, p);
  document.getElementById("guideNote").textContent =
    (GUIDE_NOTES[p.design] || "") +
    " Metrics are read off the simulated tear layer, so treat pass/warn as indicative.";

  drawPattern(document.getElementById("pattern"), cornea, lens, field, p);
  drawProfile(document.getElementById("profile"), m, lens);
  drawTopoMaps(cornea, lens, p);
  updateTopoIndices(cornea);
  if (cornea.surface) {
    document.getElementById("guideNote").textContent +=
      " Cornea: imported topography (measured radius " +
      cornea.surface.measuredRadius.toFixed(2) + " mm; fitted-conic extrapolation beyond, hatched)" +
      (lens.radius > cornea.surface.measuredRadius
        ? " — lens landing extends past measured data, treat edge assessment with caution." : ".");
  }

  document.getElementById("powerOut").innerHTML = powerOutputs(p, cornea, lens)
    .map(function (r) { return "<dt>" + r[0] + "</dt><dd>" + r[1] + "</dd>"; }).join("");

  document.getElementById("checks").innerHTML = assess(p, cornea, lens, m)
    .map(function (c) {
      var badge = c.status === "pass" ? "✓ PASS" : c.status === "warn" ? "⚠ WARN" : "✗ FAIL";
      return '<li class="' + c.status + '"><span class="badge">' + badge + "</span>" +
        c.title + '<span class="detail">' + c.detail + "</span></li>";
    }).join("");
}

/* ---- hover readouts (pattern + topography maps) ---- */
function hoverText(x, y) {
  if (!lastRender) return "";
  var cornea = lastRender.cornea, field = lastRender.field;
  var r = Math.hypot(x, y);
  var parts = ["x " + x.toFixed(2) + " mm, y " + y.toFixed(2) +
    " mm (r " + r.toFixed(2) + ")"];
  var sag = corneaSag(r, Math.atan2(y, x), cornea);
  parts.push("corneal sag " + sag.toFixed(3) + " mm");
  if (cornea.surface) {
    var elevUm = -(surfaceSagXY(cornea.surface, x, y) -
      fittedConicSag(cornea.surface.fitted, x, y)) * 1000;
    parts.push("elevation vs conic " + (elevUm >= 0 ? "+" : "") + elevUm.toFixed(0) + " µm");
    parts.push("axial " + axialPowerAt(cornea.surface, x, y).toFixed(2) + " D");
    parts.push("tangential " + tangentialPowerAt(cornea.surface, x, y).toFixed(2) + " D");
    if (r > cornea.surface.measuredRadius) parts.push("(extrapolated zone)");
  }
  var tlt = field.tltAt(x, y);
  parts.push(tlt == null ? "outside lens" : "tear layer " + tlt.toFixed(0) + " µm");
  return parts.join(" · ");
}
function canvasMm(canvas, ev, viewR) {
  var rect = canvas.getBoundingClientRect();
  var px = (ev.clientX - rect.left) / rect.width * canvas.width;
  var py = (ev.clientY - rect.top) / rect.height * canvas.height;
  var scale = (canvas.width / 2) / viewR;
  return { x: (px - canvas.width / 2) / scale, y: (canvas.height / 2 - py) / scale };
}
function attachHover() {
  var pattern = document.getElementById("pattern");
  var patternOut = document.getElementById("patternReadout");
  pattern.addEventListener("mousemove", function (ev) {
    if (!lastRender) return;
    var viewR = Math.max(lastRender.cornea.hvid / 2, lastRender.lens.radius) + 0.8;
    var mm = canvasMm(pattern, ev, viewR);
    patternOut.textContent = hoverText(mm.x, mm.y);
  });
  pattern.addEventListener("mouseleave", function () {
    patternOut.textContent = "Hover the pattern for x/y, sag and tear-layer readout.";
  });
  var topoOut = document.getElementById("topoReadout");
  ["elevMap", "axialMap", "tangentialMap"].forEach(function (id) {
    var c = document.getElementById(id);
    if (!c) return;
    c.addEventListener("mousemove", function (ev) {
      var mm = canvasMm(c, ev, 6.2);
      topoOut.textContent = hoverText(mm.x, mm.y);
    });
    c.addEventListener("mouseleave", function () {
      topoOut.textContent = "Hover a map for x/y, elevation, axial/tangential power and tear-layer readout.";
    });
  });
}

/* parameter sets: localStorage + JSON export/import */
var LS_KEY = "ortho-k-simulator-sets";
function loadSets() {
  try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch (e) { return {}; }
}
function refreshSetList() {
  var sel = document.getElementById("setList");
  sel.innerHTML = Object.keys(loadSets()).sort()
    .map(function (n) {
      return '<option value="' + escapeHtml(n) + '">' + escapeHtml(n) + "</option>";
    }).join("");
}
function collectState() {
  var s = { design: document.getElementById("design").value };
  INPUT_IDS.forEach(function (id) {
    var el = document.getElementById(id);
    s[id] = el.type === "checkbox" ? el.checked : el.value;
  });
  return s;
}
/* Legacy sets saved {mode: "dk4"|"rgp", ...} with no design field. */
function legacyDesign(s) {
  return (s && s.design) || (s && s.mode === "rgp" ? "rgp" : "dk4");
}
function applyState(s) {
  if (!s) return;
  /* Parameter sets store demo-conic inputs; loading one returns to demo. */
  document.getElementById("corneaSource").value = "demo";
  var design = legacyDesign(s);
  setDesign(DESIGNS.indexOf(design) >= 0 ? design : "dk4");
  /* Second-meridian fields absent in older saved sets default to
   * auto/blank/spherical rather than retaining current UI values. */
  var defaults = { dk4Band: "auto", dk4CylTarget: "-1.00", euToricityUm: "",
    mnToricUm: "", gnAlignR2: "0" };
  Object.keys(defaults).forEach(function (id) {
    if (!(id in s)) document.getElementById(id).value = defaults[id];
  });
  Object.keys(s).forEach(function (id) {
    if (id === "design" || id === "mode") return;
    var el = document.getElementById(id);
    if (!el) return;
    if (el.type === "checkbox") el.checked = !!s[id];
    else el.value = s[id];
  });
  render();
}
function setDesign(design) {
  document.getElementById("design").value = design;
  Object.keys(DESIGN_PANELS).forEach(function (d) {
    document.getElementById(DESIGN_PANELS[d]).hidden = d !== design;
  });
}

function applySuggestions() {
  var inp = readInputs(), cornea = inp.cornea, p = inp.p;
  function set(id, v) { document.getElementById(id).value = v; }
  switch (p.design) {
    case "crt":
      set("crtDia", suggestCrtDiameter(cornea.hvid).toFixed(1));
      set("crtBc", (Math.round(radiusFromK(cornea.flatK + p.crtTarget - 0.5) * 10) / 10).toFixed(1));
      break;
    case "euclid":
      set("euDia", suggestEuclidOAD(cornea.hvid).toFixed(1));
      if (p.euVariant === "toric") set("euToricityUm", sagDifferenceUm(cornea, 8).toFixed(0));
      break;
    case "contex":
      set("cxDia", suggestContexDiameter(cornea.hvid).toFixed(1));
      set("cxK", cornea.flatK.toFixed(2));
      set("cxE", cornea.ecc.toFixed(2));
      break;
    case "dreamlens": set("dlDia", suggestDreamLensDiameter(cornea.hvid).toFixed(1)); break;
    case "menicon":
      set("mnDia", suggestMeniconDiameter(cornea.hvid).toFixed(1));
      if (meniconIsToric(p)) {
        set("mnToricUm", effectiveMeniconToricUm(
          { mnDia: suggestMeniconDiameter(cornea.hvid), mnToricUm: null }, cornea).toFixed(0));
      }
      break;
    case "generic": set("gnDia", suggestGenericDiameter(cornea.hvid).toFixed(1)); break;
    case "rgp": set("rgpBc", radiusFromK(cornea.flatK).toFixed(2)); break;
    default:
      set("refK", suggestRefK(cornea.flatK, cornea.steepK).toFixed(2));
      set("oad", suggestOAD(cornea.hvid).toFixed(1));
      if (p.dk4Variant === "dk4-toric") {
        set("dk4Band", bandForPd7(estimatePd7(cornea)));
        set("dk4CylTarget", clamp(cornea.rxCyl, -4, 0).toFixed(2));
      }
  }
  render();
}

function init() {
  document.querySelectorAll("input, select").forEach(function (el) {
    el.addEventListener("input", render);
    el.addEventListener("change", render);
  });
  document.getElementById("design").addEventListener("change", function (ev) {
    setDesign(ev.target.value); render();
  });
  document.getElementById("applyGuide").addEventListener("click", applySuggestions);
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
  document.getElementById("topoFile").addEventListener("change", function (ev) {
    loadTopographyFiles(ev.target.files);
    ev.target.value = ""; // allow re-selecting the same files
  });
  var drop = document.getElementById("topoDrop");
  ["dragover", "dragenter"].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add("dragOver"); });
  });
  ["dragleave", "drop"].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove("dragOver"); });
  });
  drop.addEventListener("drop", function (e) {
    if (e.dataTransfer.files && e.dataTransfer.files.length) {
      loadTopographyFiles(e.dataTransfer.files);
    } else if (e.dataTransfer.getData("text")) {
      loadTopographyText(e.dataTransfer.getData("text"), "", "dropped text");
    }
  });
  document.getElementById("topoLoadPaste").addEventListener("click", function () {
    loadTopographyText(document.getElementById("topoPaste").value, "", "pasted data");
  });
  document.getElementById("topoClear").addEventListener("click", function () {
    importedSurface = null; topoMapCache = null;
    document.getElementById("corneaSource").value = "demo";
    var st = document.getElementById("topoStatus");
    st.className = "hint"; st.textContent = "Imported topography cleared; demo conic in use.";
    render();
  });
  setDesign(document.getElementById("design").value || "dk4");
  attachHover();
  refreshSetList();
  render();
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", init);
}
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    DESIGNS: DESIGNS,
    suggestOAD: suggestOAD, coveragePct: coveragePct, suggestRefK: suggestRefK,
    suggestCrtDiameter: suggestCrtDiameter, suggestEuclidOAD: suggestEuclidOAD,
    suggestContexDiameter: suggestContexDiameter,
    suggestDreamLensDiameter: suggestDreamLensDiameter,
    suggestMeniconDiameter: suggestMeniconDiameter,
    suggestGenericDiameter: suggestGenericDiameter,
    sagDifferenceUm: sagDifferenceUm,
    vertexConvert: vertexConvert, asymmetricityBand: asymmetricityBand,
    estimatePd7: estimatePd7, bandForPd7: bandForPd7,
    effectiveDk4Band: effectiveDk4Band, dk4BandSagDiffMm: dk4BandSagDiffMm,
    effectiveEuclidToricityUm: effectiveEuclidToricityUm,
    effectiveMeniconToricUm: effectiveMeniconToricUm,
    meniconIsToric: meniconIsToric,
    buildZones: buildZones, lensSag: lensSag,
    buildOrthoKLens: buildOrthoKLens, buildCrtLens: buildCrtLens,
    buildEuclidLens: buildEuclidLens, buildContexLens: buildContexLens,
    buildDreamLens: buildDreamLens, buildMeniconLens: buildMeniconLens,
    buildGenericLens: buildGenericLens, buildRgpLens: buildRgpLens,
    buildLens: buildLens,
    makeTltField: makeTltField, profileMetrics: profileMetrics, tltColour: tltColour,
    assess: assess, powerOutputs: powerOutputs, legacyDesign: legacyDesign,
    parseTopography: parseTopography, parseKeratronZlb: parseKeratronZlb,
    reconstructCornea: reconstructCornea,
    surfaceSagXY: surfaceSagXY, axialPowerAt: axialPowerAt,
    tangentialPowerAt: tangentialPowerAt, escapeHtml: escapeHtml,
    fitToricConic: fitToricConic, fittedConicSag: fittedConicSag,
    syntheticTopographyText: syntheticTopographyText,
    isKeratronBinaryName: isKeratronBinaryName,
    solveAlignmentPower: solveAlignmentPower
  };
}
