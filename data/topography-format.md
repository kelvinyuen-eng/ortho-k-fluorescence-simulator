# Topography import formats

The simulator can reconstruct the corneal surface from an imported
topography export and run every design on that surface instead of the demo
conic cornea. Files are processed **locally in the browser**; nothing is
uploaded. Strip patient identifiers before sharing topography files with
anyone (keep OD/OS, SimK, e-value and HVID if you share for calibration).

## Keratron (Optikon Scout / Nova)

- 28 Placido rings × 256 meridians; analysis radius up to ~5.0–5.5 mm, so
  lens landing zones (radius up to ~5.8 mm) can extend past the measured
  data. The simulator extrapolates beyond the measured radius with a
  fitted toric conic, blends over 0.5 mm, and hatches that zone in the
  pattern so extrapolated shape is never mistaken for measurement.
- The native elevation export reported in the literature is binary
  **`.XLB` / `.ZLB`** with no publicly documented structure. The simulator
  detects these and refuses to guess-parse them. **A de-identified sample
  file is needed** to reverse-engineer the format; until then, export from
  the Scout software as text/CSV if available, in this order of preference:
  1. **Elevation / altimetry** grid (µm or mm) — preferred.
  2. **Axial curvature** grid (D or mm radius).
  3. **Tangential curvature** grid (D or mm radius).
- HVID is not measured by topography; set it manually in the simulator.

## Accepted text formats (auto-detected, manual override in the UI)

Delimiters: comma, tab, semicolon or whitespace. Comment lines starting
with `#` or `//` and unrecognised metadata lines are skipped (and never
stored). Decimal commas are accepted when the delimiter is tab/semicolon/
whitespace (with comma-delimited files they would be ambiguous).

Coordinates: `x` right, `y` up (superior), both in mm. Elevation `z` is
**sag depth, posterior-positive** by default; select "Height (anterior +)"
in the UI for height exports. Sag is normalised so the corneal centre is 0.

### 1. Cartesian elevation

```csv
x_mm,y_mm,z_um
0.00,0.00,0
0.25,0.00,4.1
...
```

Header names recognised: `x`, `y`, and `z` / `elevation` / `sag` /
`height` / `altimetry` (with optional `mm`/`um` suffixes). Without a
header, columns are positional `x, y, z`. Units auto-detect by magnitude
(max |z| > 10 ⇒ µm, otherwise mm) and can be overridden.

### 2. Polar long format

```csv
angle_deg,radius_mm,z_um
0,0.25,2.1
0,0.50,8.3
...
```

Angle in degrees from +x axis, radius in mm. Without a header this is
auto-detected when column 1 ranges past 20 (angles) and column 2 stays
within 0–7 mm (radii).

### 3. Polar matrix

Rows = rings (centre outward), columns = meridians (from 0°, evenly
spaced). Optional first row of meridian angles plus first column of ring
radii; otherwise enter first ring radius, ring step and meridian count in
the UI (defaults 0.25 mm / 0.18 mm / inferred — assumptions, flagged in
the import status).

### 4. Curvature / power grids

Any layout above with axial or tangential power (D) or radius of
curvature (mm) as the value. Header names `axial…`, `tangential…`,
`power`, `curvature`, `radius_of_curvature` are recognised; dioptric
values (median 28–65) auto-detect as axial power. Sag is reconstructed by
integrating slope along each meridian:

- axial: `dz/dr = r / sqrt(R_axial(r)² − r²)`
- tangential: `dφ/dr = 1 / (R_tangential · cos φ)`, slope `= tan φ`

This is approximate (Placido curvature is itself derived from slope);
elevation import is preferred. On a synthetic toric conic the
reconstruction recovers sag within ~5 µm (axial) / ~15 µm (tangential)
in tests.

## Reconstruction

- Points are resampled onto a 0.1 mm Cartesian grid by moving least
  squares (local weighted quadratic fit), preserving local slope.
- A toric conic (flat/steep K, axis, eccentricity, apex offset) is fitted
  by least squares for centre fill, extrapolation beyond the measured
  radius (0.5 mm smoothstep blend), and derived indices.
- Derived indices shown on import: SimK (toric-conic fit over the central
  5 mm diameter — raw axial power at r = 1.5 mm reads ~0.5 D flatter on an
  eccentric cornea), eccentricity, apex offset, measured diameter and
  coverage vs HVID, elevation RMS vs fitted conic (irregularity).
- Flat/steep K, axis and e inputs are auto-filled from the reconstruction
  for design suggestions/checks; editing them does not change the imported
  surface. Elevation (vs fitted conic) and axial power maps are drawn with
  3/5/7 mm rings, the measured-radius boundary, and an optional lens-edge
  overlay.

## Synthetic sample

`data/sample-topography.csv` is generated, **not patient data**: toric
conic K 42.50/44.00 axis 175 e 0.55 plus a decentered anterior bump and
mild asymmetry, cartesian grid to r = 5.25 mm. The "Load synthetic
sample" button loads the same data without a file (works from `file://`).
