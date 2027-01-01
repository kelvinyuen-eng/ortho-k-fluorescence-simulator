# Ortho-K / RGP Fluorescence Pattern Simulator

An open-source, browser-based simulator of fluorescein fitting patterns for
orthokeratology lenses — OCUVIQ dK-4, Paragon CRT, Euclid Emerald/MAX,
Contex OK E-System, DreamLens, Menicon Bloom Night / Z Night, a generic
custom design — and simple spherical RGP lenses.
It exists so practitioners can **predict a pattern before fitting**, sanity-check
parameter choices against published fitting-guide criteria, and — most
importantly — **contribute anonymised fitting cases** so the model can be
calibrated against real on-eye outcomes.

**Live demo:** https://kelvinyuen-eng.github.io/ortho-k-fluorescence-simulator/
(GitHub Pages; enable Pages on the `main` branch root after cloning/forking.)

> ⚠️ **Educational tool, not a medical device.** Lens manufacturers do not
> publish zone radii or sagittal depths, so the lens geometry here is a
> documented reverse-geometry *approximation* for every design. Simulated tear-layer
> thickness is an estimate for learning and pre-fitting discussion — never a
> substitute for on-eye fluorescein assessment, topography, and clinical
> judgement.

## Run locally

No build step, no dependencies. Either open `index.html` directly in a browser
(works from `file://`), or serve the folder:

```bash
python3 -m http.server 8000
# then visit http://localhost:8000
```

## What it does

- **Demo cornea**: flat/steep K, flat axis, eccentricity, HVID, spectacle Rx
  with vertex-distance conversion.
- **Imported topography**: reconstruct the corneal surface and simulate on
  the measured shape, with elevation/axial/tangential maps, derived
  SimK/e/apex/coverage indices, and fitted-conic extrapolation (hatched)
  beyond the measured radius. Sources: Keratron Scout binary elevation
  (drop the `.ZLB` file together with its companion `.XLB` for per-point
  radii; in Scout, right-click a processed map → **Output binary data**,
  which writes silently to the export folder), or text/CSV exports
  (cartesian or polar elevation; axial/tangential curvature grids via
  slope integration). Everything is processed locally in the browser.
  Formats, sign conventions and export guidance:
  [data/topography-format.md](data/topography-format.md); offline decoders
  and extractors are in [tools/](tools/README.md).
  A labelled synthetic sample is in `data/sample-topography.csv`.
- **Design selector**: each ortho-k design with its own order parameters,
  diameter rule, fit checks and adjustment guidance (table below), plus a
  generic custom design with direct zone radii/widths and an RGP mode
  (base curve + diameter, tear lens and recommended power).
- **Canvas fluorescein rendering** from the simulated tear-layer thickness
  (dark = bearing, bright green = pooling), decentration sliders, a
  flat-vs-steep-meridian tear-layer profile chart, and hover readouts
  (x/y, sag/elevation, axial/tangential power, tear-layer µm) on the
  pattern and topography maps. Fit metrics sample both principal
  meridians through the (possibly decentred) lens centre.
- **Power outputs**: corneal-plane Rx, approximate base curve, corneal
  flattening, estimated lens power, predicted morning residual (ortho-k);
  tear lens and recommended power (RGP).
- **Fit assessment** against fitting-guide criteria (below) with pass/warn
  flags read off the simulated tear layer.
- **Parameter sets** saved in `localStorage`, plus JSON export/import.
  Nothing leaves your browser.

## Model description and limitations

- Cornea: toric conic demo (apical radius `R = 337.5 / K` per meridian, K
  varying sinusoidally between flat and steep meridians, single
  eccentricity), or a reconstructed imported surface: moving-least-squares
  resampling of the measured points onto a 0.1 mm grid, fitted toric conic
  for centre fill and extrapolation beyond the measured radius (0.5 mm
  blend, hatched in the pattern). Seating, solved alignment baselines,
  metrics and decentration all read the same `corneaSag()` surface, so
  every design works unchanged on imported shape. Curvature-grid import
  integrates slope along each meridian (axial exact given R_axial(r);
  tangential via dφ/dr = 1/(R_t·cos φ)) and is labelled approximate.
- Ortho-k lens: spherical (or, for CRT/Menicon landing zones, linear tangent)
  zones joined continuously. Zone powers/widths are derived from each
  design's order parameters with offsets documented per builder in
  `app.js`. **These offsets are assumptions, not manufacturer data.**
  The alignment/landing *baseline* is not a fixed offset: it is solved
  from the corneal shape (demo conic or imported surface; K, eccentricity, diameter, base zone) so
  the alignment zone lands with a thin “kiss” clearance (≈9 µm raw) for a
  guide-conformant order, and the fitter's deviation is added on top
  (dK-4 Ref-K − flat K; Euclid/DreamLens alignment offset; Contex
  design-code K − flat K plus e-value shift; CRT RZD/LZA deviation from
  550 µm/33°; Menicon tangential landing seated to ≈10 µm apical
  clearance). A fixed alignment offset (the original model) perched on
  the alignment zone and vaulted the centre at high eccentricity, steep K
  or large diameter. Sag-step parameters are mapped literally where
  guides state them: CRT RZD 25 µm step = 25 µm sag, LZA ≈15 µm sag per
  degree; Contex ±0.05 e ≈ 11 µm. Toric designs carry second-meridian
  parameters and are rendered as toric peripheries (sag interpolated
  between principal meridians): CRT Dual Axis RZD2/LZA2; dK-4 Toric
  asymmetricity band (band midpoint power difference converted to a
  steep-meridian conic sag differential at the alignment radius —
  assumption) plus cylinder target (assessed, guide effect to −4.00 DC);
  Euclid Toric toricity in µm elevation difference (blank/auto =
  estimated corneal elevation difference at the 8 mm chord), rendered as
  that many µm of steep-meridian sag differential across alignment 2;
  Menicon Bloom/Z Night Toric sag differential in µm (blank/auto =
  estimated corneal sag difference at the landing radius), rendered as a
  steep-meridian sag shift over the tangential landing; generic optional
  steep-meridian alignment radius. Contex and DreamLens are spherical
  only here — our sources give no standard toric parameter system for
  them. Generic/RGP zones are otherwise exactly as entered.
- The lens is seated so minimum tear-layer thickness ≈ 3 µm (touch point;
  ≈10 µm apical-clearance seating for Menicon); there is no lid force,
  tear-film dynamics, corneal biomechanics, or overnight moulding model.
- The 7 mm-zone power difference (dK-4) is sampled from the tangential
  power of the reconstructed surface when topography is imported, and is
  a rough conic proxy on the demo cornea; the 8 mm-chord elevation
  difference (Euclid) reads the same surface/conic via `corneaSag()`.
- Fluorescein colour is a tear-thickness visualisation, not a photometric
  simulation.

Contributed cases (parameters + observed pattern + outcome) are exactly what
is needed to fit the zone offsets empirically. See below.

## dK-4 fitting-guide rules summary

Summarised in our own words from the Oculus OCUVIQ dK-4 product guide and the
dK-4 / dK-4 Toric Quick Fitting Guides (practitioner documents; not reproduced
here). The simulator encodes these rules:

- **Diameter**: OAD ≈ 95% of corneal diameter (HVID), never larger
  (e.g. HVID 11.0 → 10.4 mm; 11.2 → 10.6; 11.6 → 11.0). Available OAD
  10.0–11.6 mm, so very large corneas cannot reach 95% (HVID 12.5 → 11.6 mm
  max = 92.8%).
- **Ref-K**: select from the flattest K reading / flattest Sim-K. Avoid tight
  fitting — try one step looser in Ref-K even when the fit looks optimal.
- **Optimal pattern**: edge lift / peripheral zone about 0.4 mm wide;
  alignment-zone tear layer evenly distributed; central bearing 3–4 mm; lens
  does not cross the limbus in any direction of gaze.
- **CVA**: central pooling → CVA −10 µm. (One guide sentence about pooling
  wider than 4 mm appears to contain a typo; verify with your supplier.)
- **Suggested range (spherical)**: sphere effect to −5.00 D, cylinder to
  −1.50 D, keratometry 39.0–46.5 D. Materials Boston XO (Dk/t 100) or
  Boston XO2 (Dk/t 146); centre thickness 0.20/0.22 mm.
- **Toric version**: consider when corneal cylinder at the 7 mm zone exceeds
  1.50 DC; effect to −4.00 DC. Asymmetricity band from 7 mm-zone power
  difference: spherical ≤1.50 D, A1 <2.00, A2 <2.50, A3 <3.00, A4 <3.50,
  A5 <4.00 D. If horizontal edge lift is correct but vertical pooling is
  excessive, keep Ref-K and increase asymmetricity.

## Designs

| Design | Ordered by | Diameter rule | Key published parameters | Model mapping (assumptions labelled) |
| --- | --- | --- | --- | --- |
| OCUVIQ dK-4 / dK-4 Toric | Ref-K, target, OAD, CVA/EV (Std/±10 µm); toric: asymmetricity band (auto/spherical/A1–A5) + cylinder target | OAD ≈ 95% HVID, ≤95% (10.0–11.6 mm) | Edge lift ≈0.4 mm; central bearing 3–4 mm; toric band by 7 mm-zone power difference, effect to −4.00 DC, marks on steepest meridian | Base = Ref-K + target − Jessen; alignment baseline solved from corneal shape (kiss) + (Ref-K − flat K); reverse = alignment + 2.25 D; peripheral = alignment − 7.00 D; toric steep meridian += band-midpoint conic sag differential at alignment radius (assumptions) |
| Paragon CRT / Dual Axis | BC (mm, 0.1 steps), RZD (µm, 25 µm steps), LZA (°, 1° steps) | HVID − 1.0 mm, nearest 0.5 (9.5–12.0 mm) | Optic zone 6.0 mm, return zone 1.0 mm, tangent landing; Jessen +0.50; ROL target +0.50 to +1.00 D; Dual Axis max RZD diff 200 µm / LZA diff 5° | Baseline sag solved from corneal shape at RZD 550/LZA 33 (BC change alone does not change fit); RZD deviation mapped as sag shift; landing = linear tangent slope tan(LZA)×0.97 (calibration assumption); LZA ≈15 µm sag/degree |
| Euclid Emerald / MAX / Toric | Three Factor Fitting: flat K, target, HVID; toric: toricity µm (blank = auto) | HVID − 1.0 mm (standard 10.6; available 9.8–11.6) | Target = sph. equiv. + 0.75 D; lens power +0.50 D fixed; over-refraction target +0.50 D; zone widths BOZ 6.2 / reverse 0.5 / align 1 0.7 / align 2 0.5 / peripheral 0.5 mm; range myopia ≤5.00, cyl ≤1.50, K 39–47, age ≥6; toric if elevation diff >30 µm | Alignment 2 = −1.50 D from alignment 1 (certification material); alignment 1 baseline solved from corneal shape + fitter offset; reverse = alignment 1 + 3.00 D, peripheral = alignment 2 − 7.00 D, width scaling and alignment step size are assumptions; toric = toricity µm steep-meridian sag differential ramped across alignment 2 (assumption) |
| Contex OK E-System | Design code flat K / target / e-value (spherical only here) | 10.0–10.6 mm centres best | Optic zone 6.0 mm (6.5/7.0 options); ±0.05 e ≈ 11 µm loosen/tighten, higher e loosens; bearing 3–5 mm | Base = design K + target − 0.75; alignment baseline solved from corneal shape + (design K − flat K); e mapped as sag shift −(e − corneal e)×220 µm on top; aspheric periphery approximated (assumptions) |
| DreamLens | Topography-designed; diameter, target, alignment offset (spherical only here) | 10.0 / 10.5 / 10.9 mm common | Five curves; optic zone 5.0–6.2 mm; Jessen +0.75; alignment changes ≥0.50 D for high/low riding | Five-curve geometry like Euclid; alignment baseline solved from corneal shape + fitter offset; assumed widths/powers; sizing rule assumed |
| Menicon Bloom Night / Z Night (+ Toric) | Topography + Easyfit software; diameter, target, compression factor; toric: sag differential µm (blank = auto) | From corneal diameter (HVID − 0.9 assumed; 10.6 common) | Tangential periphery; optic zone 6.0 mm; ≈10 µm apical clearance; Bloom Night myopia to −4.00 D; Menicon Z Dk 163; toric variants for higher corneal astigmatism | Landing = linear tangent following corneal slope ×0.87 (assumption); baseline sag solved from corneal shape (landing kiss), seated to 10 µm apical clearance; compression change maintains clearance; toric = differential µm steep-meridian sag shift over landing (assumption) |
| Generic custom | Direct zone radii (mm) + widths, diameter, target/Jessen; optional steep-meridian alignment radius | 95% HVID starting point (assumption) | — (escape hatch for GOV, WAVE, Alpha, DRL, …) | Zones exactly as entered; peripheral takes remaining width; second alignment radius renders toric periphery |
| RGP | Base curve + diameter | Well inside limbus | Tear-lens power calculation | Spherical BC + flattened peripheral curve |

### Sources

Rules above are summarised in our own words; no guide text or images are
reproduced. Sources: Oculus OCUVIQ dK-4 product guide and dK-4 / dK-4 Toric
Quick Fitting Guides (practitioner documents); Paragon CRT fitting guide
(Blanchard distribution) and CRT certification material; Euclid Fitting
Guide + Euclid Fitting Guide Toric (manufacturer PDFs via Showpad share,
accessed 2026-12-28), Euclid certification modules and Euclid OAD document
(material/Dk and alignment-curve relationship); Contex OK E-System quick
fit guide; DreamLens and Menicon Bloom Night / Z Night published literature
and manufacturer material. Where a guide does not state a number (zone
radii/sags, some step sizes), the simulator labels its value an assumption
in the UI and in `app.js` comments.

## Contribute data

The most valuable contribution is an **anonymised fitting case**: baseline
measurements, lens parameters ordered, observed fluorescein pattern, and
outcome. Cases live in [`data/cases/`](data/cases/) as JSON files validated
against [`data/case.schema.json`](data/case.schema.json).

**Hard rule: no patient identifiers of any kind** — no names, dates of birth,
patient/clinic IDs, exact visit dates, or identifiable topography exports.
Read [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`data/README.md`](data/README.md)
before submitting. Code contributions are equally welcome.

## Licence

MIT — see [LICENSE](LICENSE). Copyright © 2026 Kelvin Yuen.

*OCUVIQ, dK-4, Paragon CRT, Euclid, Contex, DreamLens, Menicon Bloom Night,
Z Night and Boston are trademarks of their respective owners. This project
is not affiliated with or endorsed by any of them.*
