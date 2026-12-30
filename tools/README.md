# Tools

## extract-mdb-topography.py

Extracts de-identified raw material from a Keratron Scout exam `.mdb`.

**Privacy:** a Scout exam `.mdb` contains patient name, date of birth and
sex (`tabTestData`). Never share the `.mdb` itself. This tool emits only
instrument/calibration constants, raw Placido images (PGM), pupil-boundary
radii and the calibration coefficient table — no identifiers.

**Limitation:** processed topography (elevation / axial / tangential
arrays) is not stored in the `.mdb` (`tabCalco`/`tabWave`/`tabOPD` are
empty in samples); Scout recomputes maps from the raw image. So this tool
cannot produce the simulator's `x,y,elevation` CSV. For simulator import,
export elevation/altimetry (preferred) or curvature as text/CSV from the
Scout software, or provide the `.XLB`/`.ZLB` elevation export pair.

```sh
pip install access-parser
python3 extract-mdb-topography.py EXAM.mdb --out-dir out/
```

## extract-scout-output.py

Extracts de-identified summary indices from a Scout **output** `.mdb`
(single `OutputData` table, one row per analysed image: SimK, best-fit
K, E-values/apical radii over the 8 mm zone, Maloney indices, pupil
centre/radius). Verified 2026-12-30: this export also contains **no
elevation/curvature arrays**, so it cannot drive surface
reconstruction — but it is calibration ground truth for checking a
reconstruction or future ring detection, and can fill the demo conic
inputs. Test IDs, exam dates and VA fields are dropped.

```sh
python3 extract-scout-output.py output.mdb --out indices.json
```

## decode-keratron-binary.py

Decode Keratron Scout binary exports (`.ALB/.TLB/.ZLB/.XLB/.RAD`),
verified against a real Piccolo/Scout 5.1.0 export 2026-12-30:
6-byte header + 29 blocks (centre + 28 rings) × 256 float32-LE.
ALB/TLB = power D, ZLB = elevation mm height-sign, XLB = per-point
radius mm (auto-detected sibling), RAD = radius px. `--sag` negates
elevation to sag depth for simulator import.

```bash
python3 decode-keratron-binary.py R0000323.ZLB --sag --out polar.csv
```

## decode-tomey-tms.py

Decodes a Tomey TMS exam file (`.tms`, TMS-2/2N/3/4) to polar CSV
(`angleDeg,radiusMm,value`) + de-identified summary JSON. Layout
reverse-engineered 2026-12-30 from one TMS-4 sample: named sections
after a 128-byte `EXAM` header; map arrays are 34 rings × 256 angles
of int16-LE (`Heights` sag 0.1 µm posterior+, `Diopters` axial
D×100, `Powers` refractive D×100, `IROC` tangential D×100, `Radii`
ring radius µm). Negative values flag invalid/interpolated points
and are omitted unless `--include-flagged`. Angle origin/direction
and OD/OS unverified — check SimK axis against the TmsSw display.

**Privacy:** `.tms` embeds a Patient History section and raw image;
never share the file itself, only decoder outputs.

```sh
python3 decode-tomey-tms.py exam.tms --out polar.csv
python3 decode-tomey-tms.py exam.tms --map Diopters --out axial.csv
```

## convert-tms-to-keratron.py

Converter: Tomey `.tms` → Keratron Scout binary map files
(`.alb/.zlb/.tlb/.xlb`) in the verified genuine export layout
(6-byte header + 29 blocks × 256 float32-LE, real headers/units,
median ring radii, `.XLB`/`.RAD` companions; output sizes match a
genuine export). Scout 5.1.0 Input Binary Data is dead code, so the
files target other readers (including this simulator's `.ZLB`
import). Resamples per meridian over valid (unflagged) points;
centre extrapolated, outer gaps left missing (0.0). Angle
origin/OD-OS mirroring remain unverified for OS. Outputs contain no
identifiers.

```sh
python3 convert-tms-to-keratron.py exam.tms --out-dir out/ --eye OD
```
