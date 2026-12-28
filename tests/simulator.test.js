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
  crtBc: 8.9, crtRzd: 550, crtLza: 33, crtDia: 10.5, crtTarget: -4, crtDual: false, crtRzd2: 600, crtLza2: 34,
  euVariant: "emerald", euTarget: -4, euDia: 10.6, euAlign: 0,
  cxK: 42.5, cxTarget: -4, cxE: 0.5, cxDia: 10.6, cxOz: 6,
  dlDia: 10.5, dlTarget: -4, dlAlign: 0, dlOz: 6,
  mnVariant: "bloom-night", mnDia: 10.6, mnTarget: -4, mnCompression: 0.75,
  gnBcR: 8.94, gnRevR: 7.76, gnAlignR: 8.18, gnPerR: 9.85, gnBoz: 6, gnRevW: 0.9,
  gnAlignW: 1.2, gnDia: 11.0, gnTarget: -4, gnJessen: 0.75,
  rgpBc: 7.94, rgpDia: 9.6, decX: 0, decY: 0
};
function metrics(design, extra) {
  const p = Object.assign({}, base, { design }, extra || {});
  const lens = app.buildLens(p, cornea);
  const field = app.makeTltField(cornea, lens, 0, 0);
  return { p, lens, field, m: app.profileMetrics(field, lens, 0) };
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
    assert.ok(m.centralBearingMm > 1.5 && m.centralBearingMm < 5.5, `${design} bearing ${m.centralBearingMm}`);
    assert.ok(m.edgeLiftMm >= 0 && m.edgeLiftMm <= 0.8, `${design} edge ${m.edgeLiftMm}`);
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
    "euclid-toric", "contex-ok-e", "dreamlens", "menicon-bloom-night", "menicon-z-night",
    "generic", "rgp", "other"]) {
    assert.ok(designs.includes(d), `design enum has ${d}`);
  }
  // A CRT case with design-specific fields validates
  const crtCase = JSON.parse(JSON.stringify(example));
  crtCase.lens = { design: "crt-dual-axis", overallDiameterMm: 10.5, baseCurveMm: 8.9,
    rzdUm: 550, rzd2Um: 600, lzaDeg: 33, lza2Deg: 34, opticZoneMm: 6.0, material: "Paragon HDS 100" };
  assert.deepStrictEqual(validate(schema, crtCase), []);
});
