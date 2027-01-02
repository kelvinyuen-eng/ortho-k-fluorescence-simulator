"use strict";
/* Unit tests: node --test tests/  (no dependencies) */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const app = require("../app.js");

const cornea = { flatK: 42.5, steepK: 43.75, axis: 180, ecc: 0.5, hvid: 11.6, rxSph: -4, rxCyl: -1, vertex: 12 };
const base = {
  dk4Variant: "dk4", refK: 42.5, target: -4, oad: 11.0, jessen: 0.75, cva: 0, ev: 0,
  dk4Band: "auto", dk4CylTarget: -1,
  crtBc: 8.9, crtRzd: 550, crtLza: 33, crtDia: 10.5, crtTarget: -4, crtDual: false, crtRzd2: 600, crtLza2: 34,
  euVariant: "emerald", euTarget: -4, euDia: 10.6, euAlign: 0, euToricityUm: null,
  cxK: 42.5, cxTarget: -4, cxE: 0.5, cxDia: 10.6, cxOz: 6,
  dlDia: 10.5, dlTarget: -4, dlAlign: 0, dlOz: 6,
  mnVariant: "bloom-night", mnDia: 10.6, mnTarget: -4, mnCompression: 0.75, mnToricUm: null,
  gnBcR: 8.94, gnRevR: 7.76, gnAlignR: 8.18, gnAlignR2: 0, gnPerR: 9.85, gnBoz: 6, gnRevW: 0.9,
  gnAlignW: 1.2, gnDia: 11.0, gnTarget: -4, gnJessen: 0.75,
  rgpBc: 7.94, rgpDia: 9.6, decX: 0, decY: 0
};
function metrics(design, extra) {
  const p = Object.assign({}, base, { design }, extra || {});
  const lens = app.buildLens(p, cornea);
  const field = app.makeTltField(cornea, lens, 0, 0);
  return { p, lens, field, m: app.profileMetrics(field, lens, 0, 0, cornea.axis) };
}

test("diameter suggestion rules", () => {
  // dK-4 guide examples (95% HVID, cap 11.6)
  assert.strictEqual(app.suggestOAD(12.5), 11.6);
  assert.strictEqual(app.suggestOAD(11.2), 10.6);
  assert.strictEqual(app.suggestOAD(11.0), 10.4);
  assert.strictEqual(app.suggestOAD(11.6), 11.0);
  // CRT guide: HVID − 1.0 rounded to nearest 0.5 (guide example)
  assert.strictEqual(app.suggestCrtDiameter(11.38), 10.5);
  assert.strictEqual(app.suggestCrtDiameter(11.6), 10.5);
  assert.strictEqual(app.suggestCrtDiameter(12.5), 11.5);
  // Euclid guide: HVID − 1.0 (standard OAD 10.6 at HVID 11.6)
  assert.strictEqual(app.suggestEuclidOAD(11.6), 10.6);
  assert.strictEqual(app.suggestEuclidOAD(12.0), 11.0);
  assert.strictEqual(app.suggestEuclidOAD(11.8), 10.8);
  assert.strictEqual(app.suggestEuclidOAD(11.0), 10.0);
  assert.strictEqual(app.suggestEuclidOAD(13.0), 11.6); // available-range cap
  // Contex / DreamLens / Menicon / generic
  assert.strictEqual(app.suggestContexDiameter(11.6), 10.6);
  assert.strictEqual(app.suggestDreamLensDiameter(11.6), 10.5);
  assert.strictEqual(app.suggestMeniconDiameter(11.5), 10.6);
  assert.strictEqual(app.suggestGenericDiameter(11.6), 11.0);
});

test("CRT RZD/LZA sag step directions", () => {
  const sagAt = (extra) => app.lensSag(4.6, metrics("crt", extra).lens);
  // Deeper RZD = more sag in the landing zone (25 µm step ≈ 25 µm)
  const dRzd = (sagAt({ crtRzd: 575 }) - sagAt({ crtRzd: 550 })) * 1000;
  assert.ok(Math.abs(dRzd - 25) < 1, `RZD step sag ${dRzd} µm`);
  // Steeper LZA = more sag at the edge and narrower edge lift
  assert.ok(sagAt({ crtLza: 34 }) > sagAt({ crtLza: 33 }));
  assert.ok(metrics("crt", { crtLza: 35 }).m.edgeLiftMm <
            metrics("crt", { crtLza: 31 }).m.edgeLiftMm);
  // Deeper RZD vaults the centre (more central clearance once seated)
  assert.ok(metrics("crt", { crtRzd: 650 }).m.centreTltUm >
            metrics("crt", { crtRzd: 450 }).m.centreTltUm);
});

test("CRT Dual Axis renders toric periphery", () => {
  const { lens } = metrics("crt", { crtDual: true });
  const flat = app.lensSag(4.6, lens, Math.PI);       // flat meridian (axis 180)
  const steep = app.lensSag(4.6, lens, Math.PI / 2);  // steep meridian
  assert.ok(steep > flat, "steeper RZD2/LZA2 meridian has more sag");
});

test("Contex e-value loosens/tightens by ≈11 µm per 0.05", () => {
  const sagAt = (e) => app.lensSag(4.6, metrics("contex", { cxE: e }).lens);
  const d = (sagAt(0.55) - sagAt(0.50)) * 1000;
  assert.ok(Math.abs(d + 11) < 1, `+0.05e sag change ${d} µm (higher e = less sag = looser)`);
  assert.ok(sagAt(0.45) > sagAt(0.50), "lower e tightens (more sag)");
});

test("Euclid toric alignment and sag-difference estimate", () => {
  const { lens } = metrics("euclid", { euVariant: "toric" });
  assert.ok(app.lensSag(4.6, lens, Math.PI / 2) > app.lensSag(4.6, lens, Math.PI));
  const flat = Object.assign({}, cornea, { steepK: 42.5 });
  assert.ok(app.sagDifferenceUm(flat, 8) < 1);
  assert.ok(app.sagDifferenceUm(cornea, 8) > app.sagDifferenceUm(flat, 8));
});

test("every design at defaults: finite, plausible metrics and checks", () => {
  for (const design of app.DESIGNS) {
    const { p, lens, m } = metrics(design);
    for (const k of ["centralBearingMm", "edgeLiftMm", "centreTltUm", "maxTltUm", "alignmentSdUm"]) {
      assert.ok(Number.isFinite(m[k]), `${design} ${k} finite`);
    }
    assert.ok(m.centralBearingMm > (design === "rgp" ? 1.2 : 1.5) && m.centralBearingMm < 5.5,
      `${design} bearing ${m.centralBearingMm}`);
    assert.ok(m.edgeLiftMm >= 0 && m.edgeLiftMm <= 1.5, `${design} edge ${m.edgeLiftMm}`);
    assert.ok(m.maxTltUm > 20 && m.maxTltUm < 250, `${design} maxTLT ${m.maxTltUm}`);
    const checks = app.assess(p, cornea, lens, m);
    assert.ok(checks.length >= 3, `${design} checks`);
    assert.ok(app.powerOutputs(p, cornea, lens).length >= 3, `${design} power outputs`);
  }
});

/* Minimal JSON-Schema check sufficient for the example case:
   required, enum, const, type, range, pattern, additionalProperties. */
function validate(schema, value, at) {
  const errors = [];
  at = at || "$";
  if (schema.const !== undefined && value !== schema.const) errors.push(`${at} != const`);
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${at} not in enum`);
  if (schema.type === "object") {
    if (typeof value !== "object" || value === null) return [`${at} not object`];
    for (const req of schema.required || []) {
      if (!(req in value)) errors.push(`${at}.${req} required`);
    }
    for (const [k, v] of Object.entries(value)) {
      const sub = (schema.properties || {})[k];
      if (!sub) {
        if (schema.additionalProperties === false) errors.push(`${at}.${k} not allowed`);
      } else errors.push(...validate(sub, v, `${at}.${k}`));
    }
  } else if (schema.type === "array") {
    if (!Array.isArray(value)) errors.push(`${at} not array`);
    else value.forEach((v, i) => errors.push(...validate(schema.items || {}, v, `${at}[${i}]`)));
  } else if (schema.type === "number" || schema.type === "integer") {
    if (typeof value !== "number") errors.push(`${at} not number`);
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${at} < minimum`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${at} > maximum`);
  } else if (schema.type === "string") {
    if (typeof value !== "string") errors.push(`${at} not string`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${at} pattern`);
    if (schema.maxLength && value.length > schema.maxLength) errors.push(`${at} too long`);
  } else if (schema.type === "boolean") {
    if (typeof value !== "boolean") errors.push(`${at} not boolean`);
  }
  return errors;
}

test("case schema: example valid, identifiers rejected, design enum complete", () => {
  const root = path.join(__dirname, "..");
  const schema = JSON.parse(fs.readFileSync(path.join(root, "data/case.schema.json"), "utf8"));
  const example = JSON.parse(fs.readFileSync(path.join(root, "data/cases/example-case.json"), "utf8"));
  assert.deepStrictEqual(validate(schema, example), []);
  const withId = JSON.parse(JSON.stringify(example));
  withId.patientName = "Should Be Rejected";
  assert.ok(validate(schema, withId).length > 0, "identifier field rejected");
  const withLensId = JSON.parse(JSON.stringify(example));
  withLensId.lens.clinicId = "x";
  assert.ok(validate(schema, withLensId).length > 0, "nested identifier rejected");
  const designs = schema.properties.lens.properties.design.enum;
  for (const d of ["dk4", "dk4-toric", "crt", "crt-dual-axis", "euclid-emerald", "euclid-max",
    "euclid-toric", "contex-ok-e", "dreamlens", "menicon-bloom-night", "menicon-bloom-night-toric",
    "menicon-z-night", "menicon-z-night-toric", "generic", "rgp", "other"]) {
    assert.ok(designs.includes(d), `design enum has ${d}`);
  }
  // A CRT case with design-specific fields validates
  const crtCase = JSON.parse(JSON.stringify(example));
  crtCase.lens = { design: "crt-dual-axis", overallDiameterMm: 10.5, baseCurveMm: 8.9,
    rzdUm: 550, rzd2Um: 600, lzaDeg: 33, lza2Deg: 34, opticZoneMm: 6.0, material: "Paragon HDS 100" };
  assert.deepStrictEqual(validate(schema, crtCase), []);
  // Toric second-meridian fields validate (dK-4 band/cyl, Euclid/Menicon
  // toricity µm, generic steep alignment radius)
  const toricCase = JSON.parse(JSON.stringify(example));
  toricCase.lens = { design: "dk4-toric", overallDiameterMm: 11.0, refKD: 42.5,
    asymmetricity: "A3", targetSphereD: -3.75, targetCylinderD: -2.5, cvaUm: 0, evUm: 0 };
  assert.deepStrictEqual(validate(schema, toricCase), []);
  const euCase = JSON.parse(JSON.stringify(example));
  euCase.lens = { design: "euclid-toric", overallDiameterMm: 10.6, toricityUm: 69 };
  assert.deepStrictEqual(validate(schema, euCase), []);
  const mnCase = JSON.parse(JSON.stringify(example));
  mnCase.lens = { design: "menicon-bloom-night-toric", overallDiameterMm: 10.6, toricityUm: 126 };
  assert.deepStrictEqual(validate(schema, mnCase), []);
  const gnCase = JSON.parse(JSON.stringify(example));
  gnCase.lens = { design: "generic", overallDiameterMm: 11.0, alignmentCurveMm: 8.18,
    alignmentCurveSteepMm: 7.90 };
  assert.deepStrictEqual(validate(schema, gnCase), []);
});

/* --- Alignment-baseline calibration regression tests ---
   Kelvin's case (2026-12-28): guide-conformant dK-4 Ref-K = flat K on a
   flat, high-e, large-HVID cornea rendered deep pooling everywhere with
   centre TLT ≈50 µm because the alignment/reverse curves were fixed
   dioptric offsets from Ref-K. Baselines are now solved from corneal
   shape; these tests pin the acceptance sweep. */
const kelvinCornea = { flatK: 40.0, steepK: 41.25, axis: 8, ecc: 0.71, hvid: 12.3, rxSph: -1.75, rxCyl: -0.75, vertex: 10 };
function metricsOn(design, cornea, extra) {
  const p = Object.assign({}, base, { design }, extra || {});
  const lens = app.buildLens(p, cornea);
  const field = app.makeTltField(cornea, lens, 0, 0);
  return { p, lens, field, m: app.profileMetrics(field, lens, 0, 0, cornea.axis) };
}

test("Kelvin's dK-4 case: bull's-eye, not deep pooling", () => {
  const { m } = metricsOn("dk4", kelvinCornea,
    { refK: 40.0, target: -2.25, oad: 11.5, jessen: 0.75, cva: 0, ev: -10 });
  assert.ok(m.centreTltUm <= 15, `centre TLT ${m.centreTltUm} µm`);
  assert.ok(m.centralBearingMm >= 2.5, `bearing ${m.centralBearingMm} mm`);
  assert.ok(m.edgeLiftMm >= 0.2 && m.edgeLiftMm <= 1.0, `edge lift ${m.edgeLiftMm} mm`);
  // Centre 3 µm; flat-meridian bearing ≈3.76 mm (the old horizontal-only
  // pin). Combined bearing is now the flat/steep mean (steep ≈3.12 mm on
  // this 1.25 D cyl cornea), so ≈3.44 mm.
  assert.ok(Math.abs(m.centreTltUm - 3) < 0.5, `centre TLT ${m.centreTltUm} µm ≈ 3`);
  assert.ok(Math.abs(m.bearingFlatMm - 3.76) < 0.1, `flat bearing ${m.bearingFlatMm} mm ≈ 3.76`);
  assert.ok(Math.abs(m.centralBearingMm - 3.44) < 0.1, `mean bearing ${m.centralBearingMm} mm ≈ 3.44`);
});

test("guide-conformant dK-4 sweep: K × e × target all bear centrally", () => {
  for (const k of [40, 43, 46]) for (const e of [0.35, 0.55, 0.75]) for (const t of [-2, -4]) {
    const c = { flatK: k, steepK: k + 1.25, axis: 180, ecc: e, hvid: 11.6, rxSph: t, rxCyl: -1, vertex: 12 };
    const { m } = metricsOn("dk4", c,
      { refK: k, target: t, oad: 11.0, jessen: 0.75, cva: 0, ev: 0 });
    assert.ok(m.centreTltUm <= 20, `K${k} e${e} t${t} centre ${m.centreTltUm} µm`);
    assert.ok(m.centralBearingMm >= 2.5, `K${k} e${e} t${t} bearing ${m.centralBearingMm} mm`);
    assert.ok(Number.isFinite(m.edgeLiftMm) && m.edgeLiftMm >= 0.1 && m.edgeLiftMm <= 1.2,
      `K${k} e${e} t${t} edge ${m.edgeLiftMm} mm`);
  }
});

test("adjustment directions preserved after calibration", () => {
  const dk = (extra) => metricsOn("dk4", kelvinCornea,
    Object.assign({ refK: 40.0, target: -2.25, oad: 11.5, jessen: 0.75, cva: 0, ev: 0 }, extra));
  const baseDk = dk({});
  // Steeper Ref-K tightens (centre vaults, alignment clearance falls);
  // looser Ref-K loosens (alignment clearance and edge lift rise).
  assert.ok(dk({ refK: 40.5 }).m.centreTltUm > baseDk.m.centreTltUm, "Ref-K +0.50 vaults centre");
  assert.ok(dk({ refK: 40.5 }).m.alignmentMeanUm < baseDk.m.alignmentMeanUm, "Ref-K +0.50 tightens alignment");
  assert.ok(dk({ refK: 39.5 }).m.alignmentMeanUm > baseDk.m.alignmentMeanUm, "Ref-K −0.50 loosens alignment");
  assert.ok(dk({ refK: 39.5 }).m.edgeLiftMm > baseDk.m.edgeLiftMm, "Ref-K −0.50 widens edge lift");
  // CVA: +10 vaults the base zone (central raw clearance up), −10 bears
  // harder. (Seated centre TLT is floored by the touch point, so assert
  // on central sag / raw clearance.)
  const sagCentre = (extra) => app.lensSag(0, dk(extra).lens) * 1000;
  assert.ok(sagCentre({ cva: 10 }) < sagCentre({}) - 9, "CVA +10 increases central clearance");
  assert.ok(sagCentre({ cva: -10 }) > sagCentre({}) + 9, "CVA −10 decreases central clearance");
  assert.ok(dk({ cva: 10 }).m.centreTltUm >= baseDk.m.centreTltUm, "CVA +10 does not reduce centre TLT");
  // CVA/EV ramp smoothly with zero zone-boundary step discontinuity.
  const cvaEvLens = dk({ cva: 10, ev: 10 }).lens;
  for (let i = 0; i < cvaEvLens.zones.length - 1; i++) {
    const r = cvaEvLens.zones[i].to;
    assert.ok(Math.abs(app.lensSag(r + 1e-7, cvaEvLens) - app.lensSag(r - 1e-7, cvaEvLens)) * 1000 < 0.01,
      `C0 continuous at r=${r}`);
  }
  // EV +10 raises the edge: wider edge lift, less edge sag.
  assert.ok(dk({ ev: 10 }).m.edgeLiftMm > dk({ ev: -10 }).m.edgeLiftMm, "EV +10 widens edge lift");
  assert.ok(app.lensSag(5.7, dk({ ev: 10 }).lens) < app.lensSag(5.7, dk({ ev: -10 }).lens),
    "EV +10 increases edge clearance");
  // Contex e-value still ≈11 µm sag per 0.05 on the calibrated baseline.
  const cxSag = (e) => app.lensSag(4.6, metricsOn("contex", kelvinCornea,
    { cxK: 40.0, cxTarget: -2.25, cxE: e, cxDia: 10.6, cxOz: 6 }).lens) * 1000;
  assert.ok(Math.abs((cxSag(0.76) - cxSag(0.71)) + 11) < 1, "Contex +0.05e loosens ≈11 µm");
  // Euclid / DreamLens alignment offset +0.50 tightens.
  for (const [design, key, extra] of [
    ["euclid", "euAlign", { euTarget: -2.125, euDia: 11.3 }],
    ["dreamlens", "dlAlign", { dlTarget: -2.25, dlDia: 10.5, dlOz: 6 }]
  ]) {
    const b = metricsOn(design, kelvinCornea, Object.assign({}, extra, { [key]: 0 }));
    const tight = metricsOn(design, kelvinCornea, Object.assign({}, extra, { [key]: 0.5 }));
    assert.ok(tight.m.centreTltUm > b.m.centreTltUm, `${design} alignment +0.50 vaults centre`);
    assert.ok(tight.m.alignmentMeanUm < b.m.alignmentMeanUm, `${design} alignment +0.50 tightens`);
  }
});

test("other designs at Kelvin's cornea with guide/default parameters", () => {
  const cases = [
    // Euclid: OAD = HVID − 1.0 = 11.3, target from Rx spherical equivalent
    ["euclid", { euVariant: "emerald", euTarget: -2.125, euDia: 11.3, euAlign: 0 }],
    ["contex", { cxK: 40.0, cxTarget: -2.25, cxE: 0.71, cxDia: 10.6, cxOz: 6 }],
    ["dreamlens", { dlDia: 10.5, dlTarget: -2.25, dlAlign: 0, dlOz: 6 }],
    // CRT: dia HVID − 1.0 → 11.5, BC from flat K + target − 0.50 (9.1 mm), RZD 550, LZA 33
    ["crt", { crtBc: 9.1, crtRzd: 550, crtLza: 33, crtDia: 11.5, crtDual: false }],
    ["menicon", { mnVariant: "bloom-night", mnDia: 10.6, mnTarget: -2.25, mnCompression: 0.75 }]
  ];
  for (const [design, extra] of cases) {
    const { m } = metricsOn(design, kelvinCornea, extra);
    assert.ok(Number.isFinite(m.centreTltUm), `${design} centre finite`);
    assert.ok(m.centreTltUm <= 20, `${design} centre ${m.centreTltUm} µm`);
    assert.ok(m.centralBearingMm >= 2.0, `${design} bearing ${m.centralBearingMm} mm`);
    assert.ok(m.edgeLiftMm >= 0.15 && m.edgeLiftMm <= 1.2, `${design} edge ${m.edgeLiftMm} mm`);
    if (design === "menicon") {
      assert.ok(m.centreTltUm >= 8 && m.centreTltUm <= 12,
        `menicon apical clearance ≈10 µm, got ${m.centreTltUm}`);
    }
  }
});

test("legacy saved sets still resolve to a design", () => {
  assert.strictEqual(app.legacyDesign({ mode: "dk4", refK: "42.50" }), "dk4");
  assert.strictEqual(app.legacyDesign({ mode: "rgp", rgpBc: "7.94" }), "rgp");
  assert.strictEqual(app.legacyDesign({ design: "crt", mode: "dk4" }), "crt");
  assert.strictEqual(app.legacyDesign({}), "dk4");
});

/* --- Second-meridian (toric) parameters ---
   Toric cornea: flat 42.50 / steep 45.00, e 0.55, HVID 11.6.
   Est. 7 mm PD = 2.50 × (1 + 0.35×0.55) ≈ 2.98 D → band A3.
   Alignment TLT compared at the outer alignment radius on the flat
   meridian (axis 180: point (−r, 0)) vs steep meridian (0, r). */
const toricCornea = { flatK: 42.5, steepK: 45.0, axis: 180, ecc: 0.55, hvid: 11.6, rxSph: -4, rxCyl: -2.5, vertex: 12 };
function alignmentGap(design, extra, r) {
  const { field } = metricsOn(design, toricCornea, extra);
  return Math.abs(field.tltAt(0, r) - field.tltAt(-r, 0));
}

test("dK-4 Toric: matched band evens alignment TLT; band sag monotonic", () => {
  assert.strictEqual(app.bandForPd7(app.estimatePd7(toricCornea)), "A3");
  const dk = (extra) => Object.assign(
    { dk4Variant: "dk4-toric", refK: 42.5, target: -4, oad: 11.0, jessen: 0.75, cva: 0, ev: 0,
      dk4CylTarget: -2.5 }, extra);
  const r = 11.0 / 2 - 0.4; // outer alignment radius
  const sphericalGap = alignmentGap("dk4", dk({ dk4Band: "spherical" }), r);
  const matchedGap = alignmentGap("dk4", dk({ dk4Band: "A3" }), r);
  const autoGap = alignmentGap("dk4", dk({ dk4Band: "auto" }), r);
  assert.ok(sphericalGap > 30, `spherical alignment gap ${sphericalGap} µm (steep pooling)`);
  assert.ok(matchedGap < sphericalGap / 3,
    `A3 gap ${matchedGap} µm much more even than spherical ${sphericalGap} µm`);
  assert.ok(Math.abs(autoGap - matchedGap) < 1, "auto band = A3 for this cornea");
  // Higher band = monotonically more steep-meridian sag; spherical = none
  let prev = -Infinity;
  for (const band of ["spherical", "A1", "A2", "A3", "A4", "A5"]) {
    const { lens } = metricsOn("dk4", toricCornea, dk({ dk4Band: band }));
    const steepSag = app.lensSag(r, lens, Math.PI / 2) * 1000;
    assert.ok(steepSag > prev, `${band} steep sag ${steepSag} µm > previous ${prev}`);
    prev = steepSag;
    if (band === "spherical") {
      assert.ok(Math.abs(app.lensSag(r, lens, Math.PI / 2) - app.lensSag(r, lens, Math.PI)) < 1e-9,
        "spherical band: no meridional differential");
    }
  }
  // Checks mention band match and cyl target range
  const { p, lens, m } = metricsOn("dk4", toricCornea, dk({ dk4Band: "A3" }));
  const titles = app.assess(p, toricCornea, lens, m).map((c) => c.title).join(" | ");
  assert.ok(/Asymmetricity A3/.test(titles), "band check present");
  assert.ok(/Cylinder target -2.50/.test(titles), "cyl target check present");
});

test("Euclid Toric: toricity input drives steep-meridian clearance", () => {
  const est = app.sagDifferenceUm(toricCornea, 8);
  assert.ok(est > 30, `est. elevation difference ${est} µm > guide 30 µm toric criterion`);
  const eu = (t) => ({ euVariant: "toric", euTarget: -4, euDia: 10.6, euAlign: 0, euToricityUm: t });
  const r = 4.8; // outer alignment-2 radius at 10.6 OAD
  // Steep-meridian sag increases monotonically with toricity input
  let prev = -Infinity;
  for (const t of [0, 30, 60, 90]) {
    const { lens } = metricsOn("euclid", toricCornea, eu(t));
    const steepSag = app.lensSag(r, lens, Math.PI / 2) * 1000;
    assert.ok(steepSag > prev, `toricity ${t} steep sag ${steepSag} µm > previous ${prev}`);
    prev = steepSag;
  }
  // Toricity matching the estimate evens alignment TLT vs no toricity;
  // auto (null) = estimated elevation difference
  const gap0 = alignmentGap("euclid", eu(0), r);
  const gapMatched = alignmentGap("euclid", eu(Math.round(est)), r);
  const gapAuto = alignmentGap("euclid", eu(null), r);
  assert.ok(gapMatched < gap0 / 2, `matched toricity gap ${gapMatched} µm < half of ${gap0} µm`);
  assert.ok(Math.abs(gapAuto - gapMatched) < 2, "auto toricity ≈ estimated elevation difference");
});

test("Menicon Toric: differential drives steep-meridian landing clearance", () => {
  const mn = (variant, t) => ({ mnVariant: variant, mnDia: 10.6, mnTarget: -4,
    mnCompression: 0.75, mnToricUm: t });
  const r = 10.6 / 2 - 0.4; // landing radius
  let prev = -Infinity;
  for (const t of [0, 50, 100, 150]) {
    const { lens } = metricsOn("menicon", toricCornea, mn("bloom-night-toric", t));
    const steepSag = app.lensSag(r, lens, Math.PI / 2) * 1000;
    assert.ok(steepSag > prev, `differential ${t} steep sag ${steepSag} µm > previous ${prev}`);
    prev = steepSag;
  }
  const gap0 = alignmentGap("menicon", mn("bloom-night-toric", 0), r);
  const gapAuto = alignmentGap("menicon", mn("bloom-night-toric", null), r);
  assert.ok(gapAuto < gap0 / 2, `auto differential gap ${gapAuto} µm < half of ${gap0} µm`);
  // Z Night Toric renders toric too; spherical variants unchanged (no differential)
  const zToric = metricsOn("menicon", toricCornea, mn("z-night-toric", null)).lens;
  assert.ok(app.lensSag(r, zToric, Math.PI / 2) > app.lensSag(r, zToric, Math.PI),
    "Z Night Toric steep meridian has more sag");
  const spherical = metricsOn("menicon", toricCornea, mn("bloom-night", null)).lens;
  assert.ok(Math.abs(app.lensSag(r, spherical, Math.PI / 2) - app.lensSag(r, spherical, Math.PI)) < 1e-9,
    "spherical Bloom Night: no meridional differential");
  // Apical clearance stays ≈10 µm with toric differential
  const { m } = metricsOn("menicon", toricCornea, mn("bloom-night-toric", null));
  assert.ok(m.centreTltUm >= 8 && m.centreTltUm <= 12, `apical clearance ${m.centreTltUm} µm ≈ 10`);
});

test("Generic: second-meridian alignment radius renders toric periphery", () => {
  const r = 4.5; // within alignment zone (rev ends 3.9, align width 1.2 → 5.1)
  const spherical = metrics("generic", { gnAlignR2: 0 }).lens;
  assert.ok(Math.abs(app.lensSag(r, spherical, Math.PI / 2) - app.lensSag(r, spherical, Math.PI)) < 1e-9,
    "gnAlignR2 = 0: spherical");
  const toric = metricsOn("generic", toricCornea, { gnAlignR2: 7.90 }).lens;
  assert.ok(app.lensSag(r, toric, Math.PI / 2) > app.lensSag(r, toric, Math.PI),
    "steeper steep-meridian alignment radius = more steep-meridian sag");
  const { p, lens, m } = metricsOn("generic", toricCornea, { gnAlignR2: 7.90 });
  assert.ok(app.assess(p, toricCornea, lens, m).some((c) => /Toric periphery/.test(c.title)),
    "generic toric check present");
});

test("legacy parameter objects without toric fields load with defaults", () => {
  // Pre-toric saved sets have none of dk4Band/dk4CylTarget/euToricityUm/
  // mnToricUm/gnAlignR2; builders must default them (auto/blank/spherical).
  const legacy = Object.assign({}, base);
  delete legacy.dk4Band; delete legacy.dk4CylTarget; delete legacy.euToricityUm;
  delete legacy.mnToricUm; delete legacy.gnAlignR2;
  const cases = [
    ["dk4", { dk4Variant: "dk4-toric" }],
    ["euclid", { euVariant: "toric" }],
    ["menicon", { mnVariant: "bloom-night-toric" }],
    ["menicon", { mnVariant: "z-night" }], // old variant value still valid
    ["generic", {}]
  ];
  for (const [design, extra] of cases) {
    const p = Object.assign({}, legacy, { design }, extra);
    const lens = app.buildLens(p, toricCornea);
    const field = app.makeTltField(toricCornea, lens, 0, 0);
    const m = app.profileMetrics(field, lens, 0);
    assert.ok(Number.isFinite(m.centreTltUm), `${design} ${JSON.stringify(extra)} centre finite`);
    assert.ok(app.assess(p, toricCornea, lens, m).length >= 3, `${design} checks run`);
    assert.ok(app.powerOutputs(p, toricCornea, lens).length >= 3, `${design} power outputs run`);
  }
  // Auto defaults resolve to the estimated values
  assert.strictEqual(app.effectiveDk4Band({}, toricCornea), "A3");
  assert.ok(Math.abs(app.effectiveEuclidToricityUm({}, toricCornea) -
    app.sagDifferenceUm(toricCornea, 8)) < 1e-9);
  assert.ok(app.effectiveMeniconToricUm({ mnDia: 10.6 }, toricCornea) > 0);
});

/* ---- topography import & reconstruction ---- */
const synthFit = { flatK: 42.5, steepK: 44.0, axis: 175, ecc: 0.55, x0: 0, y0: 0, z0: 0 };
function conicSagAt(r, deg) {
  const th = deg * Math.PI / 180;
  return app.fittedConicSag(synthFit, r * Math.cos(th), r * Math.sin(th));
}
function cartesianText(unit, sign) {
  const lines = ["x_mm,y_mm,z"];
  for (let yi = -20; yi <= 20; yi++) for (let xi = -20; xi <= 20; xi++) {
    const x = xi * 0.25, y = yi * 0.25;
    if (Math.hypot(x, y) > 5.0) continue;
    let z = app.fittedConicSag(synthFit, x, y);
    if (sign === "height") z = -z;
    lines.push(`${x},${y},${unit === "um" ? (z * 1000).toFixed(1) : z.toFixed(5)}`);
  }
  return lines.join("\n");
}

test("topography cartesian parse: µm, mm and height sign agree", () => {
  const um = app.parseTopography(cartesianText("um", "sag"), {});
  const mm = app.parseTopography(cartesianText("mm", "sag"), {});
  const height = app.parseTopography(cartesianText("um", "height"), { sign: "height" });
  assert.strictEqual(um.format, "cartesian");
  assert.strictEqual(um.valueType, "elevation");
  assert.strictEqual(um.points.length, mm.points.length);
  const at = (pts) => pts.find((p) => Math.abs(p.x - 3) < 1e-9 && Math.abs(p.y) < 1e-9).z;
  assert.ok(Math.abs(at(um.points) - at(mm.points)) < 0.001);
  assert.ok(Math.abs(at(um.points) - at(height.points)) < 0.001);
  assert.ok(Math.abs(at(um.points) - conicSagAt(3, 0)) < 0.001);
});

test("topography polar long + polar matrix parse", () => {
  const lines = ["angle_deg,radius_mm,z_um"];
  for (let a = 0; a < 360; a += 10) for (let r = 0.5; r <= 5.01; r += 0.5) {
    lines.push(`${a},${r},${(conicSagAt(r, a) * 1000).toFixed(1)}`);
  }
  const polar = app.parseTopography(lines.join("\n"), {});
  assert.strictEqual(polar.format, "polar-long");
  const p0 = polar.points.find((p) => Math.abs(p.x - 3) < 0.01 && Math.abs(p.y) < 0.01);
  assert.ok(Math.abs(p0.z - conicSagAt(3, 0)) < 0.002);

  const matrix = [];
  for (let i = 0; i < 20; i++) {
    const r = 0.25 + i * 0.25, row = [];
    for (let j = 0; j < 36; j++) row.push((conicSagAt(r, j * 10) * 1000).toFixed(1));
    matrix.push(row.join(","));
  }
  const mat = app.parseTopography(matrix.join("\n"),
    { format: "polar-matrix", firstRadius: 0.25, radiusStep: 0.25, meridianCount: 36 });
  assert.strictEqual(mat.format, "polar-matrix");
  assert.strictEqual(mat.points.length, 20 * 36);
});

test("topography curvature grids reconstruct conic sag (axial <5 µm, tangential <15 µm)", () => {
  for (const [kind, tolUm] of [["axial", 5], ["tangential", 15]]) {
    const lines = [`angle_deg,radius_mm,${kind}_power_d`];
    for (let a = 0; a < 360; a += 5) for (let r = 0.25; r <= 5.01; r += 0.25) {
      const h = 0.01;
      const slope = (conicSagAt(r + h, a) - conicSagAt(r - h, a)) / (2 * h);
      let R;
      if (kind === "axial") R = r * Math.sqrt(1 + slope * slope) / slope;
      else {
        const d2 = (conicSagAt(r + h, a) - 2 * conicSagAt(r, a) + conicSagAt(r - h, a)) / (h * h);
        R = Math.pow(1 + slope * slope, 1.5) / d2;
      }
      lines.push(`${a},${r.toFixed(2)},${(337.5 / R).toFixed(3)}`);
    }
    const parsed = app.parseTopography(lines.join("\n"), {});
    assert.strictEqual(parsed.valueType, kind);
    const surface = app.reconstructCornea(parsed.points, parsed);
    let maxErr = 0;
    for (const r of [1.5, 3, 4.5]) for (let a = 0; a < 360; a += 30) {
      const th = a * Math.PI / 180;
      const err = Math.abs(app.surfaceSagXY(surface, r * Math.cos(th), r * Math.sin(th)) -
        conicSagAt(r, a)) * 1000;
      maxErr = Math.max(maxErr, err);
    }
    assert.ok(maxErr < tolUm, `${kind} max sag error ${maxErr.toFixed(1)} µm`);
  }
});

test("synthetic sample reconstruction recovers SimK and simulates", () => {
  const text = fs.readFileSync(path.join(__dirname, "..", "data/sample-topography.csv"), "utf8");
  assert.strictEqual(text, app.syntheticTopographyText());
  const parsed = app.parseTopography(text, { filename: "sample-topography.csv" });
  const surface = app.reconstructCornea(parsed.points, parsed);
  const idx = surface.indices;
  assert.ok(Math.abs(idx.simKFlat - 42.50) <= 0.25, `flat ${idx.simKFlat}`);
  assert.ok(Math.abs(idx.simKSteep - 44.00) <= 0.25, `steep ${idx.simKSteep}`);
  const axisErr = Math.min(Math.abs(idx.simKAxis - 175), 180 - Math.abs(idx.simKAxis - 175));
  assert.ok(axisErr <= 5, `axis ${idx.simKAxis}`);
  assert.ok(surface.measuredRadius > 4.8 && surface.measuredRadius < 5.4);
  /* Extrapolation blend continuity: no step >20 µm per 0.01 mm step. */
  let prev = app.surfaceSagXY(surface, surface.measuredRadius - 0.4, 0);
  for (let r = surface.measuredRadius - 0.39; r <= surface.measuredRadius + 0.4; r += 0.01) {
    const z = app.surfaceSagXY(surface, r, 0);
    assert.ok(Math.abs(z - prev) * 1000 < 20, `step at r=${r.toFixed(2)}`);
    prev = z;
  }
  /* Guide-conformant dK-4 on the imported surface: finite metrics, bearing. */
  const imported = Object.assign({}, cornea, {
    flatK: idx.simKFlat, steepK: idx.simKSteep, axis: idx.simKAxis,
    ecc: idx.ecc, surface
  });
  const p = Object.assign({}, base, { design: "dk4", refK: idx.simKFlat, oad: 11.0 });
  const lens = app.buildLens(p, imported);
  const field = app.makeTltField(imported, lens, 0, 0);
  const m = app.profileMetrics(field, lens, 0);
  assert.ok(isFinite(m.centreTltUm) && isFinite(m.alignmentMeanUm));
  assert.ok(m.centralBearingMm > 2, `bearing ${m.centralBearingMm}`);
  assert.ok(m.centreTltUm < 20, `centre ${m.centreTltUm}`);
});

test("topography malformed and Keratron binary inputs are rejected, not crashed", () => {
  assert.throws(() => app.parseTopography("hello world\nfoo bar baz\n", {}), /numeric|enough/i);
  assert.throws(() => app.parseTopography("", {}), /empty/i);
  assert.throws(() => app.parseTopography("binary", { filename: "exam.XLB" }),
    /Keratron binary.*\.ZLB/i);
  assert.throws(() => app.parseTopography("a\0b", { filename: "exam.csv" }), /Keratron binary/i);
  assert.throws(() => app.reconstructCornea([{ x: 0, y: 0, z: 0 }], {}), /Too few/);
});

/* Synthetic Keratron .ZLB/.XLB buffers from the known conic (no patient data):
 * 6-byte header + 29 blocks x 256 float32-LE, elevation height-sign mm,
 * XLB per-point radii with a small meridian wobble, some missing points. */
function syntheticKeratronBuffers() {
  const radii = [0, 0.170, 0.337, 0.506, 0.678, 0.848, 1.020, 1.202, 1.382,
    1.555, 1.731, 1.911, 2.094, 2.274, 2.452, 2.631, 2.815, 3.002, 3.188,
    3.394, 3.577, 3.769, 3.960, 4.152, 4.342, 4.526, 4.709, 4.875, 5.002];
  const mk = (tail) => {
    const buf = new ArrayBuffer(6 + 29 * 256 * 4 + tail);
    const v = new DataView(buf);
    v.setUint32(0, 610, true); v.setUint16(4, 0x41E0, true);
    return [buf, v];
  };
  const [zlb, zv] = mk(0), [xlb, xv] = mk(8);
  let missing = 0;
  for (let ring = 0; ring < 29; ring++) {
    for (let mer = 0; mer < 256; mer++) {
      const idx = ring * 256 + mer, off = 6 + idx * 4, deg = mer * 360 / 256;
      const r = ring === 0 ? 0 : radii[ring] * (1 + 0.01 * Math.cos(2 * deg * Math.PI / 180));
      xv.setFloat32(off, r, true);
      if (ring > 25 && mer % 3 === 0) { zv.setFloat32(off, 0, true); missing++; }
      else zv.setFloat32(off, ring === 0 ? 0 : -conicSagAt(r, deg), true);
    }
  }
  return { zlb, xlb, missing };
}

test("Keratron .ZLB + .XLB parse and reconstruction recovers SimK", () => {
  const { zlb, xlb, missing } = syntheticKeratronBuffers();
  const parsed = app.parseKeratronZlb(zlb, xlb);
  assert.strictEqual(parsed.format, "keratron-zlb");
  assert.strictEqual(parsed.radiiSource, "xlb");
  assert.strictEqual(parsed.missingCount, missing);
  assert.strictEqual(parsed.points.length, 1 + 28 * 256 - missing);
  const surface = app.reconstructCornea(parsed.points, parsed);
  const idx = surface.indices;
  assert.ok(Math.abs(idx.simKFlat - 42.50) <= 0.25, `flat ${idx.simKFlat}`);
  assert.ok(Math.abs(idx.simKSteep - 44.00) <= 0.25, `steep ${idx.simKSteep}`);
  const axisErr = Math.min(Math.abs(idx.simKAxis - 175), 180 - Math.abs(idx.simKAxis - 175));
  assert.ok(axisErr <= 5, `axis ${idx.simKAxis}`);
  assert.ok(surface.measuredRadius > 4.6 && surface.measuredRadius < 5.3);
});

test("Keratron .ZLB without .XLB uses median radii; malformed rejected", () => {
  const { zlb } = syntheticKeratronBuffers();
  const parsed = app.parseKeratronZlb(zlb, null);
  assert.strictEqual(parsed.radiiSource, "median");
  assert.ok(parsed.warnings.join(" ").includes(".XLB"));
  assert.throws(() => app.parseKeratronZlb(new ArrayBuffer(100), null), /too small/i);
  const bad = zlb.slice(0);
  new DataView(bad).setUint16(4, 0x1234, true);
  assert.throws(() => app.parseKeratronZlb(bad, null), /header marker/i);
  assert.throws(() => app.parseKeratronZlb(zlb, new ArrayBuffer(10)), /companion.*too small/i);
});

test("occluded superior sector reconstructs sanely (no MLS blow-up / lens lift)", () => {
  /* Regression: a real Piccolo export with lid-occluded superior rings
   * reconstructed to −4.4…+5.4 mm sag in the hole (unregularised MLS
   * quadratic, sparse one-sided neighbours); seating on that artifact
   * lifted the lens ~2.3 mm → all-over deep pooling. Synthetic version:
   * known conic + 8 µm residual ripple, ~85% of superior-wedge points
   * (50–130°, r > 2.6 mm) deleted, sparse survivors. No patient data. */
  const pts = [{ x: 0, y: 0, z: 0 }];
  for (let ring = 1; ring <= 28; ring++) {
    const r = ring * 0.18;
    for (let mer = 0; mer < 128; mer++) {
      const deg = mer * 360 / 128;
      if (r > 2.6 && deg > 50 && deg < 130 && ((mer * 7 + ring * 13) % 20) >= 3) continue;
      const th = deg * Math.PI / 180, x = r * Math.cos(th), y = r * Math.sin(th);
      pts.push({ x, y, z: app.fittedConicSag(synthFit, x, y) + 0.008 * Math.sin(3 * th + r * 2) });
    }
  }
  const surface = app.reconstructCornea(pts, {});
  let worstUm = 0;
  for (let x = -5.5; x <= 5.5; x += 0.1) for (let y = -5.5; y <= 5.5; y += 0.1) {
    if (Math.hypot(x, y) > 5.5) continue;
    worstUm = Math.max(worstUm,
      Math.abs(app.surfaceSagXY(surface, x, y) - app.fittedConicSag(synthFit, x, y)) * 1000);
  }
  assert.ok(worstUm < 60, `worst deviation from conic ${worstUm.toFixed(1)} µm`);
  const imported = Object.assign({}, cornea, { surface });
  const p = Object.assign({}, base, { design: "dk4", refK: 42.5, oad: 11.0 });
  const lens = app.buildLens(p, imported);
  const m = app.profileMetrics(app.makeTltField(imported, lens, 0, 0), lens, 0);
  assert.ok(m.centreTltUm < 20, `centre ${m.centreTltUm} µm (lens not lifted by artifact)`);
  assert.ok(m.centralBearingMm > 2, `bearing ${m.centralBearingMm} mm`);
});

test("demo mode: Kelvin dK-4 case centre 3 µm, flat bearing 3.76 mm, mean 3.44 mm", () => {
  const kelvin = { flatK: 40, steepK: 41.25, axis: 8, ecc: 0.71, hvid: 12.3,
    rxSph: -1.75, rxCyl: -0.75, vertex: 10 };
  const p = Object.assign({}, base, { design: "dk4", refK: 40, target: -2.25,
    oad: 11.5, jessen: 0.75, cva: 0, ev: -10 });
  const lens = app.buildLens(p, kelvin);
  const m = app.profileMetrics(app.makeTltField(kelvin, lens, 0, 0), lens, 0, 0, kelvin.axis);
  assert.ok(Math.abs(m.centreTltUm - 3) < 0.6, `centre ${m.centreTltUm}`);
  assert.ok(Math.abs(m.bearingFlatMm - 3.76) < 0.15, `flat bearing ${m.bearingFlatMm}`);
  assert.ok(Math.abs(m.centralBearingMm - 3.44) < 0.15, `mean bearing ${m.centralBearingMm}`);
});

test("profileMetrics accounts for decY and steep meridian", () => {
  const p = Object.assign({}, base, { design: "dk4" });
  const lens = app.buildLens(p, cornea);
  const centred = app.profileMetrics(app.makeTltField(cornea, lens, 0, 0), lens, 0, 0, cornea.axis);
  /* Steep meridian captured: narrower bearing than flat on toric cornea. */
  assert.ok(centred.bearingSteepMm < centred.bearingFlatMm,
    `steep ${centred.bearingSteepMm} < flat ${centred.bearingFlatMm}`);
  assert.ok(centred.flatPts.length > 100 && centred.steepPts.length > 100);
  /* Vertical decentration moves the sampled centre: centre TLT is read at
   * (decX, decY), and metrics change vs centred (old code sampled y=0). */
  const fieldY = app.makeTltField(cornea, lens, 0, 0.5);
  const decY = app.profileMetrics(fieldY, lens, 0, 0.5, cornea.axis);
  assert.ok(Math.abs(decY.centreTltUm - fieldY.tltAt(0, 0.5)) < 1e-9,
    "centre TLT at lens centre (0, decY)");
  assert.ok(Math.abs(decY.centreTltUm - centred.centreTltUm) > 1 ||
            Math.abs(decY.centralBearingMm - centred.centralBearingMm) > 0.05,
    `decY changes metrics (centre ${centred.centreTltUm} -> ${decY.centreTltUm}, ` +
    `bearing ${centred.centralBearingMm} -> ${decY.centralBearingMm})`);
  /* Profile points pass through the decentred lens centre. */
  assert.ok(decY.flatPts.some((pt) => Math.abs(pt.y - 0.5) < 1e-9 && Math.abs(pt.s) < 0.02));
});

test("estimatePd7 samples imported surface; demo keeps conic proxy", () => {
  const parsed = app.parseTopography(app.syntheticTopographyText(), {});
  const surface = app.reconstructCornea(parsed.points, parsed);
  const imported = Object.assign({}, cornea, { surface });
  const pd7 = app.estimatePd7(imported);
  /* Synthetic cornea 42.50/44.00: tangential PD at r=3.5 mm is positive,
   * order of the 1.50 D cyl (peripheral tangential flattening differs by
   * meridian), and not identical to the demo proxy value. */
  assert.ok(pd7 > 0.5 && pd7 < 3.0, `imported PD7 ${pd7} D`);
  const proxy = Math.abs(cornea.steepK - cornea.flatK) * (1 + 0.35 * cornea.ecc);
  assert.ok(Math.abs(app.estimatePd7(cornea) - proxy) < 1e-9, "demo proxy unchanged");
  assert.ok(Math.abs(pd7 - proxy) > 0.05, `sampled ${pd7} vs proxy ${proxy}`);
});

test("axial/tangential power centre fallback uses central fit", () => {
  const parsed = app.parseTopography(app.syntheticTopographyText(), {});
  const surface = app.reconstructCornea(parsed.points, parsed);
  const cf = surface.centralFit;
  const mean = (cf.flatK + cf.steepK) / 2;
  assert.ok(Math.abs(app.axialPowerAt(surface, 0, 0) - mean) < 0.01,
    `axial centre ${app.axialPowerAt(surface, 0, 0)} vs central-fit mean ${mean}`);
  assert.ok(Math.abs(app.tangentialPowerAt(surface, 0, 0) - mean) < 0.01);
  /* Off-centre but r<0.2: meridian-interpolated, between flat and steep. */
  const near = app.axialPowerAt(surface, 0.1, 0);
  assert.ok(near >= Math.min(cf.flatK, cf.steepK) - 0.01 &&
            near <= Math.max(cf.flatK, cf.steepK) + 0.01, `near-centre ${near}`);
  /* Tangential at r=3.5: finite, flatter than central K on eccentric cornea. */
  const tan = app.tangentialPowerAt(surface, 3.5, 0);
  assert.ok(Number.isFinite(tan) && tan > 30 && tan < cf.steepK, `tangential ${tan}`);
});

test("escapeHtml escapes markup for saved-set names", () => {
  assert.strictEqual(app.escapeHtml('<a href="x">&\'</a>'),
    "&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
  assert.strictEqual(app.escapeHtml("plain name"), "plain name");
});

test("tangentialPowerAt has no bilinear grid-phase striping artifact", () => {
  const K = 337.5, kD = 43.0, ecc = 0.55, R0 = K / kD, q = 1 - ecc * ecc;
  const truth = { flatK: kD, steepK: kD, axis: 0, ecc, x0: 0, y0: 0, z0: 0 };
  const pts = [];
  for (let yi = -20; yi <= 20; yi++) {
    for (let xi = -20; xi <= 20; xi++) {
      const x = xi * 0.25, y = yi * 0.25;
      if (Math.hypot(x, y) <= 5.0) pts.push({ x, y, z: app.fittedConicSag(truth, x, y) });
    }
  }
  const surface = app.reconstructCornea(pts, { format: "cartesian", valueType: "elevation" });
  for (const r of [1.0, 2.0, 3.40, 3.45, 3.50, 3.55, 3.60]) {
    const z = (r * r / R0) / (1 + Math.sqrt(1 - q * r * r / (R0 * R0)));
    const zp = r / (R0 - q * z);
    const zpp = ((R0 - q * z) + q * r * zp) / Math.pow(R0 - q * z, 2);
    const exact = K / (Math.pow(1 + zp * zp, 1.5) / zpp);
    const got = app.tangentialPowerAt(surface, r, 0);
    assert.ok(Math.abs(got - exact) < 0.1,
      `r=${r}: tangential ${got.toFixed(3)} D vs exact ${exact.toFixed(3)} D`);
  }
});

test("centralFit holds eccentricity fixed to avoid K-e collinearity SimK bias", () => {
  const truth = { flatK: 42.5, steepK: 44.5, axis: 30, ecc: 0.55, x0: 0.15, y0: -0.10, z0: 0.02 };
  const pts = [];
  for (let yi = -20; yi <= 20; yi++) {
    for (let xi = -20; xi <= 20; xi++) {
      const x = xi * 0.25, y = yi * 0.25;
      if (Math.hypot(x, y) <= 5.0) pts.push({ x, y, z: app.fittedConicSag(truth, x, y) });
    }
  }
  const surface = app.reconstructCornea(pts, { format: "cartesian", valueType: "elevation" });
  assert.strictEqual(surface.centralFit.ecc, surface.fitted.ecc);
  assert.ok(Math.abs(surface.indices.simKFlat - truth.flatK) < 0.15,
    `simKFlat ${surface.indices.simKFlat} vs ${truth.flatK}`);
  assert.ok(Math.abs(surface.indices.simKSteep - truth.steepK) < 0.15,
    `simKSteep ${surface.indices.simKSteep} vs ${truth.steepK}`);
});

test("tltColour clamps below 0 µm and above 130 µm", () => {
  assert.deepStrictEqual(app.tltColour(-32), [4, 18, 12]);
  assert.deepStrictEqual(app.tltColour(0), [4, 18, 12]);
  assert.deepStrictEqual(app.tltColour(200), [120, 190, 130]);
  assert.strictEqual(app.tltColour(null), null);
});

test("makeTltField tilts decentred lens to stay seated on cornea", () => {
  const sph = Object.assign({}, cornea, { flatK: 42.5, steepK: 42.5 });
  const lens = app.buildLens(Object.assign({}, base, { design: "dk4" }), sph);
  const f0 = app.makeTltField(sph, lens, 0, 0);
  const fX = app.makeTltField(sph, lens, 0.5, 0);
  const fY = app.makeTltField(sph, lens, 0, 0.5);
  assert.strictEqual(f0.tiltX, 0);
  assert.strictEqual(f0.tiltY, 0);
  assert.ok(fX.tiltX > 0.05 && Math.abs(fX.tiltY) < 1e-9);
  assert.ok(Math.abs(fX.tiltX - fY.tiltY) < 1e-9, "symmetric tilt in X and Y");
  /* Without tilt, 0.5 mm decentration lifted the centre ~370 µm. */
  assert.ok(fX.tltAt(0.5, 0) < 80, `tilted centre TLT ${fX.tltAt(0.5, 0)} µm`);
  assert.ok(Math.abs(fX.tltAt(0.5, 0) - fY.tltAt(0, 0.5)) < 1e-6);
});


