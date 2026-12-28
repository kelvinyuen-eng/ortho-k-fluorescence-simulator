# Contributing

Thanks for helping calibrate this simulator. There are two kinds of
contribution: **anonymised fitting data** (most valuable) and **code/docs**.

## Data contributions

Add one JSON file per case (one eye per file) under `data/cases/`, named
like `case-<short-random-id>.json` (e.g. `case-8f3ka2.json` — random, never
derived from patient details). The file must validate against
[`data/case.schema.json`](data/case.schema.json); start from
[`data/cases/example-case.json`](data/cases/example-case.json) and read
[`data/README.md`](data/README.md) for field definitions.

### De-identification rules (hard requirements)

A pull request will be rejected if it contains any of the following, in the
case file, commit messages, PR text, or attached images:

- Patient names, initials, or nicknames
- Dates of birth, exact visit/fitting dates (use `followUpWeeks` relative
  timing instead; an age *band* such as `"10-14"` is allowed, exact age is not)
- Patient IDs, record numbers, phone numbers, addresses, school names
- Clinic/practice names or identifiers, practitioner names
- Raw topography exports or screenshots that embed any of the above —
  transcribe the numeric values into the schema fields instead; if you must
  share an image, crop/redact every identifier first and be aware images are
  optional and reviewed strictly
- Free-text notes that could identify a person ("the swimmer from…")

Also check your local regulations and clinic policy: only contribute data you
are permitted to share in anonymised form, with patient consent where required.
When in doubt, leave it out — a case with fewer fields is still useful.

### What makes a good case

- Complete baseline: refraction, flat/steep K with axis, eccentricity, HVID,
  pupil size if known.
- Exact lens parameters as ordered, in the design's own parameter system
  (dK-4: Ref-K/target/OAD/CVA/EV; CRT: BC/RZD/LZA, Dual Axis pairs; Euclid:
  target/OAD/alignment changes; Contex: design code with e-value; DreamLens:
  diameter/optic zone/alignment; Menicon: diameter/compression factor;
  generic: zone radii/widths) — including *failed* first lenses and what was
  changed. Negative results calibrate the model as much as successes. Cases
  for designs other than dK-4 are especially welcome: their model mappings
  are the least calibrated.
- Observed pattern measured, not just described: central bearing width (mm),
  edge-lift width (mm), centration direction/amount, movement.
- Outcome: morning refraction/unaided VA, topography change if available,
  wearing time, any adverse events (staining, binding, infection — describe
  clinically, no identifiers).

## Code contributions

- No build step and no external dependencies/CDN — the app must keep working
  from `file://` and GitHub Pages. Plain HTML/CSS/JS only.
- Keep the model assumptions documented in code comments and the README;
  if you change a zone offset or formula, say why and cite data/cases.
- Run the checks before opening a PR:

  ```bash
  node --check app.js
  node --test "tests/*.test.js"
  python3 -m json.tool data/cases/example-case.json > /dev/null
  ```

  If you touched the schema, validate the example case against it
  (e.g. with Python `jsonschema`).
- Clinical claims need a source (fitting guide, paper, or contributed cases).
  Do not copy text or images from manufacturer guides — summarise in your own
  words with attribution.

## Review process

Open a pull request against `main`. Data PRs are checked for schema validity
and de-identification first, clinical plausibility second. Code PRs are
checked for the no-dependency rule and model-documentation updates. The
maintainer may ask you to remove fields or split a PR; nothing identifiable
will be merged, and if something identifiable slips through, open an issue
immediately so it can be purged from history.

## Licence

By contributing, you agree your contribution is licensed under the MIT licence
(see [LICENSE](LICENSE)). Only contribute data and code you have the right to
share under those terms.
