#!/usr/bin/env python3
"""Extract de-identified data from a Keratron Scout exam .mdb file.

Findings (2026-12-30, five sample exam databases, Scout Release 710 /
CalRelease 750): each .mdb is ONE patient exam. Processed topography
(elevation / axial / tangential arrays) is NOT stored — tabCalco, tabWave
and tabOPD are empty; the Scout software recomputes maps from the raw
Placido image on open. What is stored:

  tabTestData           1 row: identifiers (Name/Surname/DOB/... — never
                        emitted by this tool), calibration constants
                        (Pix_per_mm, CalibrationSphere D, OpticalHead),
                        CalibrationData blob, BestImageOD/OS indices.
  tabFile               one 'vid' row per captured image: 262144-byte
                        512x512 8-bit grayscale raw Placido image
                        (first 3 columns are zero/header-like).
  tabImageProcessingData one row per image: RingsNumber (28), Map_Xc/Yc
                        centre (px), PupilRadius (px), Pupil blob
                        (1024 bytes = 256 float32 pupil-boundary radii, px).

  CalibrationData       29696 bytes = 1024 zero bytes + 28 blocks of
                        256 little-endian float32 (~-2.4e-4..-2.7e-4),
                        i.e. a 28 rings x 256 meridians calibration
                        coefficient table. Exact meaning/units are not
                        documented; identical across exams from the same
                        instrument.

Because elevation is not stored, this tool cannot emit the simulator's
x,y,elevation CSV. It emits the de-identified raw material instead:
summary JSON (no identifiers), PGM images, pupil-boundary CSV and the
calibration table CSV. Reconstructing elevation from the raw image
would require Placido ring-edge detection plus the calibration model,
or a text elevation/curvature export from the Scout software itself.

Usage:
  pip install access-parser
  python3 extract-mdb-topography.py EXAM.mdb --out-dir OUTDIR

Never share the .mdb itself: it contains patient name, DOB and sex.
Share only this tool's outputs, after checking them.
"""
import argparse
import csv
import json
import struct
import sys
from pathlib import Path

try:
    from access_parser import AccessParser
except ImportError:
    sys.exit("access-parser not installed: pip install access-parser")

# Columns that must never leave this tool.
IDENTIFIER_COLUMNS = {
    "Name", "Surname", "DOB", "Address", "Sex", "SSNumber", "Phone1",
    "Phone2", "DiagnosisOD", "DiagnosisOS", "Notes", "Operator",
    "Groups", "IDNumber",
}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("mdb", type=Path)
    ap.add_argument("--out-dir", type=Path, required=True)
    args = ap.parse_args()
    args.out_dir.mkdir(parents=True, exist_ok=True)

    db = AccessParser(str(args.mdb))
    summary = {"source_file": args.mdb.name, "tables": {}}
    for table in ("tabCalco", "tabFile", "tabImageProcessingData",
                  "tabLens", "tabOPD", "tabTestData",
                  "tabVideoPupillometry", "tabWave"):
        if table in db.catalog:
            cols = db.parse_table(table)
            first = next(iter(cols.values()), [])
            summary["tables"][table] = len(first)

    td = db.parse_table("tabTestData")
    # Calibration / instrument constants only — no identifiers, no dates
    # finer than year-month, no clinical values.
    summary["instrument"] = {
        k: td[k][0] for k in ("Pix_per_mm_x", "Pix_per_mm_y", "CAVK",
                              "CalRelease", "OpticalHead",
                              "CalibrationSphere", "BestImageOD",
                              "BestImageOS")
    }
    summary["exam_year_month"] = str(td["TestDate"][0])[:7].replace("/", "-")

    cal = td["CalibrationData"][0]
    if len(cal) == 29696:
        values = struct.unpack_from("<7168f", cal, 1024)
        with open(args.out_dir / "calibration.csv", "w", newline="") as fh:
            w = csv.writer(fh)
            w.writerow(["ring", "meridian", "coefficient"])
            for ring in range(28):
                for mer in range(256):
                    w.writerow([ring + 1, mer, values[ring * 256 + mer]])
        summary["calibration"] = {
            "shape": "28 rings x 256 meridians, float32 LE after 1024 zero bytes",
            "range": [min(values), max(values)],
        }

    ip = db.parse_table("tabImageProcessingData")
    tf = db.parse_table("tabFile")
    images = []
    for i, number in enumerate(tf["Number"]):
        blob = tf["Data"][i]
        entry = {"number": number, "type": tf["Type"][i], "bytes": len(blob)}
        if len(blob) == 512 * 512:
            pgm = args.out_dir / f"image-{number}.pgm"
            with open(pgm, "wb") as fh:
                fh.write(b"P5\n512 512\n255\n")
                fh.write(blob)
            entry["pgm"] = pgm.name
        images.append(entry)
    summary["images"] = images

    proc = []
    for i, number in enumerate(ip["ImageNumber"]):
        entry = {k: ip[k][i] for k in ("ImageNumber", "RingsNumber",
                                       "Map_Xc", "Map_Yc", "Pupil_Xc",
                                       "Pupil_Yc", "PupilRadius", "Release")}
        pupil = ip["Pupil"][i]
        if pupil and len(pupil) == 1024:
            radii = struct.unpack("<256f", pupil)
            name = f"pupil-{number}.csv"
            with open(args.out_dir / name, "w", newline="") as fh:
                w = csv.writer(fh)
                w.writerow(["meridian", "radius_px"])
                for mer, r in enumerate(radii):
                    w.writerow([mer, r])
            entry["pupil_csv"] = name
            entry["pupil_radius_px_range"] = [min(radii), max(radii)]
        proc.append(entry)
    summary["image_processing"] = proc

    summary["elevation_stored"] = False
    summary["note"] = ("Processed topography arrays are not stored in the "
                       ".mdb; export elevation/curvature text from Scout "
                       "software for simulator import.")
    with open(args.out_dir / "summary.json", "w") as fh:
        json.dump(summary, fh, indent=2, default=str)
    print(json.dumps(summary, indent=2, default=str))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
