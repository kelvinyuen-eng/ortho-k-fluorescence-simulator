# Ortho-K / RGP Fluorescence Pattern Simulator

An open-source, browser-based simulator of fluorescein fitting patterns for
orthokeratology lenses (OCUVIQ dK-4 style) and simple spherical RGP lenses.
It exists so practitioners can **predict a pattern before fitting**, sanity-check
parameter choices against published fitting-guide criteria, and — most
importantly — **contribute anonymised fitting cases** so the model can be
calibrated against real on-eye outcomes.

**Live demo:** https://kelvinyuen-eng.github.io/ortho-k-fluorescence-simulator/
(GitHub Pages; enable Pages on the `main` branch root after cloning/forking.)

> ⚠️ **Educational tool, not a medical device.** Lens manufacturers do not
> publish zone radii or sagittal depths, so the lens geometry here is a
> documented four-zone reverse-geometry *approximation*. Simulated tear-layer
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
- **Ortho-k (dK-4 style) mode**: Ref-K, target power, overall diameter (OAD),
  Jessen factor, CVA (central volume adjustment, Std/±10 µm) and EV (edge
  elevation, Std/±10 µm), with guide-based suggestions pre-filled on request.
- **RGP mode**: base curve + diameter, with tear-lens and recommended power.
- **Canvas fluorescein rendering** from the simulated tear-layer thickness
  (dark = bearing, bright green = pooling), decentration sliders, and a
  horizontal tear-layer profile chart.
- **Power outputs**: corneal-plane Rx, approximate base curve, corneal
  flattening, estimated lens power, predicted morning residual (ortho-k);
  tear lens and recommended power (RGP).
- **Fit assessment** against fitting-guide criteria (below) with pass/warn
  flags read off the simulated tear layer.
- **Parameter sets** saved in `localStorage`, plus JSON export/import.
  Nothing leaves your browser.

## Model description and limitations

- Cornea: toric conic; apical radius `R = 337.5 / K` per meridian, K varying
  sinusoidally between flat and steep meridians, single eccentricity.
- Ortho-k lens: four spherical zones joined continuously — base optic
  (treatment) zone 6.0 mm, reverse (fitting) zone to 7.8 mm, alignment zone
  to OAD−0.8 mm, peripheral zone at the edge. Zone powers are derived from the
  order parameters with fixed offsets (base curve = Ref-K + target − Jessen;
  reverse = Ref-K + 1.00 D; alignment = Ref-K − 1.25 D; peripheral =
  alignment − 7.00 D). CVA shifts the base optic zone by ∓10 µm; EV shifts the
  peripheral zone by ±10 µm. **These offsets are assumptions, not manufacturer
  data** — see `app.js` for the exact construction.
- The lens is seated so minimum tear-layer thickness ≈ 3 µm (touch point);
  there is no lid force, tear-film dynamics, corneal biomechanics, or
  overnight moulding model. The toric (asymmetric alignment) design is
  assessed by band only, not rendered.
- The 7 mm-zone power difference shown is a rough proxy from corneal cylinder
  and eccentricity; for real fitting, measure tangential values 3.5 mm from
  centre at superior/inferior/nasal/temporal positions.
- Fluorescein colour is a tear-thickness visualisation, not a photometric
  simulation.

Contributed cases (parameters + observed pattern + outcome) are exactly what
is needed to fit the zone offsets empirically. See below.

## Fitting-guide rules summary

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

*OCUVIQ, dK-4 and Boston are trademarks of their respective owners. This
project is not affiliated with or endorsed by Oculus or Bausch + Lomb.*
