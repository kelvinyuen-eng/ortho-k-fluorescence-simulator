# Contributed fitting data

Anonymised ortho-k / RGP fitting cases, one JSON file per eye per fitting
attempt, in [`cases/`](cases/). Each file validates against
[`case.schema.json`](case.schema.json). Start from
[`cases/example-case.json`](cases/example-case.json) (fictional).

## Why

The simulator's lens geometry is an approximation because manufacturers do not
publish zone radii/sags. Cases that pair **ordered parameters** with the
**observed fluorescein pattern** and **outcome** let us fit the model's zone
offsets empirically — e.g. how central bearing width actually responds to
Ref-K steps, CVA/EV changes, and diameter relative to HVID. Failed first
lenses and parameter changes are as valuable as clean fits.

## Rules

The de-identification rules in [`../CONTRIBUTING.md`](../CONTRIBUTING.md) are
mandatory. In short: **no names, dates of birth, exact dates, patient/clinic
IDs, clinic or practitioner names, or identifiable exports/images.** The
schema enforces this structurally (`additionalProperties: false`, age bands
instead of age, relative `followUpWeeks` instead of dates, random `caseId`),
but free-text fields (`contributorNotes`, `parameterChange`) are on you —
keep them purely clinical.

## Fields

- `baseline` — refraction (with vertex distance, cycloplegic flag), flat/steep
  K and flat axis, eccentricity, HVID, dim-light pupil, axial length, and the
  7 mm-zone corneal power difference from the tangential map
  (`|(S+I)/2 − (N+T)/2|` sampled 3.5 mm from centre) if you measured it.
- `lens` — design (`dk4`, `dk4-toric`, `crt`, `crt-dual-axis`,
  `euclid-emerald`, `euclid-max`, `euclid-toric`, `contex-ok-e`, `dreamlens`,
  `menicon-bloom-night`, `menicon-bloom-night-toric`, `menicon-z-night`,
  `menicon-z-night-toric`, `generic`, `rgp`, `other`) plus
  the design's own parameters, all optional: Ref-K, target sphere/cylinder,
  asymmetricity band, CVA/EV (dK-4); base curve, `rzdUm`/`rzd2Um`,
  `lzaDeg`/`lza2Deg` (CRT/Dual Axis); `alignmentOffsetD` (Euclid/DreamLens);
  `toricityUm` (second-meridian toricity as elevation/sag difference:
  Euclid Toric, Menicon toric); `eValue` (Contex); `compressionFactorD`
  (Menicon); `jessenFactorD`, `opticZoneMm`; generic zone radii/widths
  (`reverseCurveMm`, `alignmentCurveMm`, `alignmentCurveSteepMm` for a
  toric periphery, `peripheralCurveMm`, `reverseZoneWidthMm`,
  `alignmentZoneWidthMm`); OAD, lens power, material, centre thickness,
  attempt number.
- `observedPattern` — measured central bearing width, central pooling flag,
  edge-lift width, centration direction and amount, blink movement,
  alignment evenness, toric rotation, binding/bubbles.
- `outcome` — relative follow-up timing, morning refraction, unaided VA
  (logMAR), treatment-zone size/centration, wearing hours, axial-length
  change, adverse events (fixed vocabulary), disposition, and what parameter
  change was made next.
- `contributorNotes` — short clinical notes, no identifiers.

Only `schemaVersion`, `caseId`, `eye`, `baseline` (refraction sphere, Ks,
HVID), `lens` (design, OAD) and `observedPattern` are required; add whatever
else you have.

## Validate before submitting

```bash
python3 - <<'EOF'
import json, glob
from jsonschema import Draft202012Validator
schema = json.load(open("data/case.schema.json"))
v = Draft202012Validator(schema)
for path in sorted(glob.glob("data/cases/*.json")):
    errors = list(v.iter_errors(json.load(open(path))))
    print(path, "OK" if not errors else [e.message for e in errors])
EOF
```

(`pip install jsonschema` if needed; any JSON Schema 2020-12 validator works.)

`sample-topography.csv` is a synthetic (generated, not patient) topography
grid for trying the import/reconstruction feature; accepted formats are in
[topography-format.md](topography-format.md). It is not case data.
