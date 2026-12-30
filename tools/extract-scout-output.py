#!/usr/bin/env python3
"""Extract de-identified indices from a Keratron Scout "output" .mdb.

Scout's output export (verified 2026-12-30) is a single `OutputData`
table: one row per analysed image with summary indices only (SimK,
best-fit K, eccentricity and apical radius over the 8 mm zone, Maloney
indices, pupil centre/radius). It contains NO elevation / axial /
tangential arrays, so it cannot drive the simulator's surface
reconstruction. It is useful as calibration ground truth: SimK flat/
steep/axis and E-values to check a reconstruction (or a future
ring-detection pipeline) against, and to fill the demo conic inputs.

Privacy: the export carries test IDs, exam dates and visual-acuity
fields. This tool drops IDs, dates and VA, emitting only eye, image
index and numeric indices. Still treat the output as clinical data.

Usage:
    pip install access-parser
    python3 extract-scout-output.py output.mdb --out indices.json
"""
import argparse
import json
import sys

KEEP = [
    "Eye", "Image",
    "SimK_Flat_D", "SimK_Flat_A", "SimK_Steep_D", "SimK_Steep_A",
    "BF_Flat_D", "BF_Flat_A", "BF_Steep_D",
    "E_flat_8", "Ro_flat_8", "E_steep_8", "Ro_steep_8",
    "Ma", "Mc", "Mt", "PPK", "Lt_mm", "Lt_deg",
    "dxpu_mm", "dypu_mm", "rpu_mm", "pixmm",
]


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("mdb")
    ap.add_argument("--out", default="-", help="output JSON path, - for stdout")
    args = ap.parse_args()

    try:
        from access_parser import AccessParser
    except ImportError:
        sys.exit("access-parser not installed: pip install access-parser")

    db = AccessParser(args.mdb)
    if "OutputData" not in db.catalog:
        sys.exit(f"no OutputData table; tables present: {sorted(db.catalog)}")
    table = db.parse_table("OutputData")
    n = len(table.get("Eye", []))
    rows = [{k: table[k][i] for k in KEEP if k in table} for i in range(n)]
    payload = {
        "source": "Keratron Scout output .mdb (OutputData indices)",
        "note": "Summary indices only; no elevation/curvature arrays. "
                "IDs, dates and VA dropped by extractor.",
        "rows": rows,
    }
    text = json.dumps(payload, indent=2)
    if args.out == "-":
        print(text)
    else:
        with open(args.out, "w") as f:
            f.write(text + "\n")
        print(f"wrote {n} rows to {args.out}", file=sys.stderr)


if __name__ == "__main__":
    main()
