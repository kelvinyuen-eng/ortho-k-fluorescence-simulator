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
- Binary map exports **verified 2026-12-30 against a real export**
  (Piccolo, Scout 5.1.0; right-click a processed map → "Output binary
  data" — writes silently, no dialog; Tools menu item is dead code).
  Per image: `.ALB` axial power D, `.TLB` tangential power D, `.ZLB`
  elevation mm height-sign (0 apex, negative peripherally; sag =
  −value), `.XLB` per-point radial distance mm (+2 trailing float32
  ≈ pixel-per-mm X/Y), `.RAD` radial distance px (+1 trailing
  float32), `.PUP` pupil boundary px, `.Prc` processing params,
  `.E_8` shape factor p=1+Q + apical radius (flat, steep), `.Vid`
  raw image, `.Cal` calibration table, `.Pat` identifiers (never
  share), `CabBMP.Bmp` map picture. Layout: 6-byte header (uint32
  500 for ALB/TLB, 610 for ZLB/XLB/RAD; uint16 0x41E0), then
  **29 blocks × 256 float32-LE ring-major** (block 0 = centre,
  blocks 1–28 = rings; 29,702 B, RAD +4, XLB +8), 0.0 = missing.
  Median ring radii 0.170–5.002 mm; per-point radius in `.XLB`.
  Angle = index×360/256°, counter-clockwise (validated vs Scout
  Meridians panel steep axis and centre power; E_8 radii matched
  panel exactly). OD/OS mirroring unverified (OD sample only).
  Decoder: `tools/decode-keratron-binary.py` (auto-uses sibling
  `.XLB` radii; `--sag` emits sag depth for the simulator).
- How to produce exports in Scout 5.1:
  - **Right-click a processed map → "Output binary data"** — writes the
    binary map files above silently (no dialog) to the export folder.
    The Tools-menu item of the same name is dead code in 5.1.0.
  - Database tree right-click → **Output ASCII data** — text export with
    `[Patient]/[Invest]/[Pupil]/[Distance]/[AxialRadius]/
    [CurvatureRadius]/[Elevation]` sections (contains identifiers —
    strip before sharing). "Output ASSORT data" is a variant for
    ASSORT software.
  - **File → Export Tests...** exports whole tests (`.mdb`), not maps.
- **Simulator UI imports `.ZLB` directly**: drop the `.ZLB` together
  with its companion `.XLB` (multi-select/drop) in Cornea source.
  Per-point radii come from the `.XLB`; a lone `.ZLB` falls back to
  median ring radii, which can distort axis/SimK — the companion is
  strongly recommended. Derived SimK/e/coverage are shown, the
  extrapolated zone beyond the measured radius is hatched, and HVID
  stays manual. `.ALB`/`.TLB` power maps are not imported (elevation
  is the surface source); Tomey `.tms` UI import is not supported
  (offline decoder in `tools/`).
- HVID is not measured by topography; set it manually in the simulator.
- **Scout exam `.mdb` files do not contain topography arrays** (verified
  2026-12-30 on five samples): each `.mdb` is one patient exam holding
  identifiers, calibration constants, the raw 512×512 Placido image(s)
  and image-processing parameters; `tabCalco`/`tabWave`/`tabOPD` are
  empty and Scout recomputes maps on open. Do not share `.mdb` files —
  they contain patient name/DOB. `tools/extract-mdb-topography.py`
  extracts the de-identified raw material, but elevation import still
  needs a Scout text export or `.XLB`/`.ZLB` pair.
- **Scout output `.mdb` is indices only** (verified 2026-12-30): a
  single `OutputData` table, one row per image, with SimK, best-fit K,
  E-values and apical radii (8 mm zone), Maloney indices and pupil
  metrics — no arrays. Useful as calibration ground truth
  (`tools/extract-scout-output.py`, IDs/dates/VA dropped), not as a
  surface source. A toric conic from SimK + E is the most it can seed.

## Tomey TMS (TmsSw)

Static analysis 2026-12-30 of `TmsSw.exe` alone (FileVersion 4.3A,
"Beta0.04", ©2003 Tomey; PE32, MFC statically linked, Japanese locale
resources; supports TMS-2/2N/3/4 device selection). **No map-data
export function was found** — no Export/ASCII menu item; the only text
outputs are summary statistics (below). The route to surface data is
decoding the native exam file, which needs a sample.

- **Exam files are `.tms`** ("TMS Files (*.tms)" open dialog; filename
  patterns `%d%s.tms` etc.). Published TMS-4 specs: single exam file
  ≈407 KB; 25-ring cone (Ø0.46–8.8 mm) or 31-ring cone (Ø0.57–10.9 mm),
  256 points/ring. Binary strings also reference 28- and 34-ring
  calibration tables (older/other cones) and an internal 34-ring ×
  256-angle grid. `.tms` internal layout (header, image vs processed
  arrays, units) is **not yet known** — needs one sample exam file plus
  the displayed SimK/indices to reverse-engineer, like Keratron.
- **Patient database is Access `TMS.MDB`** (ADO/ODBC, "Microsoft Access
  Driver (*.mdb)"; tables Patient/Exam/Folder/Diagnosis/ExamGroup/
  Operator). Exam rows store metadata + summary stats (SAI/SRI/CYL/ACP/
  CEI/AA) and point to the `.tms` file (`ExamFileName`, `Path`,
  `ExamFileType`, `Cone`, `Eye`); maps are not in the MDB. Default
  locations: `C:\Tomey\Tms\`, exams under `C:\Tomey\Tms\Exams`.
  Contains identifiers — do not share.
- **Companion files the exe expects** (only the exe was analysed):
  `libusb0.dll` (imported — USB device), `TmsDirct.dll` (loaded from
  `C:\Tomey\CLapp\`, contact-lens direct link), `korax.dll`,
  `TmsSw.ini` (settings + calibration table), `TMS.MDB`,
  `\Bin\TmsInfo.dat`, `Blk\VksTbl*.blk` (VKS tables), `XREF.DAT`,
  `Diagnosis.txt`. ProductKey entry dialog and a maintenance password
  exist; no dongle strings found.
- **Outputs that do exist:**
  - Utilities → **Patient List** → Save writes `PatientList.CSV`
    (patient/exam list, identifiers — not map data).
  - A statistics CSV (via print/query path): patient record header,
    SimK1/SimK2/MinK + angles, CYL, ACP, SRI, SAI, CEI, SDP, DSI, OSI,
    CSI, KCI, IAI, AA, EDP, EDD, Fourier indices (standard/refractive,
    3 mm/6 mm), eccentricity Es/Em. Indices only — calibration ground
    truth, like the Scout output MDB.
  - Utilities → **Make Stamp Maps** writes bitmap slide maps
    (`Stamp\` folder, BMP/JPEG) — pictures, not data.
  - Utilities → **Copy/Move/Delete** and **Link and Import** move/link
    exam (`.tms`) files between databases; **Data Tables** shows
    numeric tables on screen (no save-to-text found).
  - Map types: Standard (axial), Refractive, Instantaneous
    (tangential), Height; Application menu: Power Difference, Klyce
    Statistics, Keratoconus Screening, Enhanced Height, Height Change,
    Elevation Map, Contact Lens.
- **`.tms` layout decoded 2026-12-30** from one TMS-4 sample
  (416,502 B; `tools/decode-tomey-tms.py`). 128-byte `EXAM` header,
  then a chain of named sections (64-byte header: u16 id, u32
  next/prev/own offsets, 0x0F + 15-byte label, 0x08 + `TMSVIDEO`).
  Map sections are 34 rings × 256 angles of int16-LE, ring-major;
  unused trailing rings are zero (sample used 31 rings, max radius
  5.81 mm — 31-ring cone). Sections: `Rings` (ring radius, pixel-like
  scale ≈4.4× Radii), `Radii` (ring radius in µm), `Diopters` (axial
  D×100), `Powers` (refractive D×100), `IROC` (instantaneous/
  tangential D×100), `Heights` (sag in 0.1 µm, posterior-positive —
  verified: sag vs radius matches a sphere fit, R≈8.14 mm,
  K≈41.5 D central), `Pupil` (256×int16 boundary radii, units
  unverified), `Dio Trailer`, `Statistics` (32×float32 indices;
  inferred SimK steep/flat/cyl/axis in first fields — sample
  ≈42.6/40.7 D, cyl ≈1.9 D), `Video Header` (device model string),
  `Patient History` (identifiers — never share the `.tms`),
  `Video` (raw Placido image, ~308 KB). **Negative array values flag
  invalid/interpolated points** (magnitude still computed; sample:
  2,099 of 7,936 points flagged, concentrated on outer rings —
  lid/lash occlusion). Decoder omits flagged points by default.
  Still unverified: angle origin/direction, OD/OS mirroring, exact
  Statistics field order — check against TmsSw displayed SimK/axis
  for the same exam. Elevation polar CSV from the decoder feeds the
  simulator importer directly (angle/radius/value).

## Converting Tomey .tms to Keratron Scout binary (prototype)

Scout 5.1 has **Tools → Input Binary Data** (`mnuToolsInputBinary`,
`clsProcess.DataInBinary`; only known error: "Input Data files not
found") as well as Output Binary Data. There is **no ASCII/text import**
(Output ASCII data / ASSORT are output-only; File → Import Tests is
`.mdb` tests; other imports are WASCA/COAS wavefront and Zernike DAT).
Laser-link exports (Schwind/Nidek/Katana/Tosca) write the same binary
maps plus `.ini/.rad/.pup/.pat/.zer` companions under `\Temporary`, but
are password/activation gated and are for the laser, not for opening
in Scout.

`tools/convert-tms-to-keratron.py` resamples a Tomey `.tms` onto
28 rings × 256 meridians and writes `.alb` (axial radius mm,
337.5/Diopters), `.tlb` (tangential radius mm, 337.5/IROC), `.xlb`
(refractive power D, Powers), `.zlb` (elevation mm, Heights sag),
plus speculative `.ini`/`.rad` companions. Verified only by round-trip
through `tools/decode-keratron-binary.py` (sample: 6,188/7,168 valid
points; outer rings sparse where Tomey flagged occlusion).
**Unverified assumptions:** 6-byte header content (written as zeros;
the CLMI reader seeks past it unchecked, Scout's DataInBinary may
check), Keratron ring radii (assumed evenly spaced to 5.0 mm — if
Scout assumes different radii the map is radially distorted),
`.alb/.tlb` radius-mm vs power-D units (inferred from ASCII
`[AxialRadius]/[CurvatureRadius]` sections), `.zlb` elevation sign
(sag posterior+ default, `--elevation-sign height` to negate),
angle origin/direction and OD/OS mirroring (`--rotate-deg`/`--mirror`
to correct), companion `.ini/.rad` layout. One real Scout binary
export (with companions + displayed SimK) would settle all of these.

**Menu gating:** a 5.1.0 install may show neither Input nor Output
Binary Data (also missing Caliper/Video Capture/Review Video/Resource
meter/Service menu). No INI/registry flag enabling them was found in
the installer; activation passwords found are for laser/contact-lens
modules (Schwind/Nidek/Katana/TS/Horus/Wavefront), not binary data.
First check: right-click the Tools toolbar → Customize 'Tools'
toolbar → look for an "Output data" button (toolbar items exist
independently of menu visibility). If absent there too, visibility is
likely licence/device-configuration gated by Optikon — ask the
supplier rather than reinstalling over a working setup (the MSI
hardcodes `C:\Keratron` and overwrites shared DLLs/COM registrations;
install 5.1 only on a spare PC/VM for export testing).

**Do not synthesise a Scout exam `.mdb`** from Tomey data: Scout
recomputes maps from the raw Placido image using its own 28-ring cone
geometry and 28×256 calibration table. Tomey's image (31-ring cone,
308,278-byte Video section, not 512×512) transplanted into a Keratron
`.mdb` would be processed with the wrong geometry/calibration and
produce incorrect maps that look plausible — worse than no import.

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
