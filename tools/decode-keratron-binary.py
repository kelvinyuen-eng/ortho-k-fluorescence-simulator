#!/usr/bin/env python3
"""Decode Keratron Scout binary topography exports.

Verified 2026-12-30 against a real export (Keratron Piccolo, Scout
5.1.0, map right-click -> "Output binary data", which writes silently
to the export folder). Independent implementation of the observed
layout; no vendor code reproduced.

File set per image (e.g. R0000323.* = right eye, test 32, image 3):
  .ALB axial power, dioptres        .TLB tangential power, dioptres
  .ZLB elevation, mm, height sign (0 at apex, negative peripherally;
       sag depth = -value)
  .XLB radial distance of each point, mm (+ 2 trailing float32,
       ~37.3/37.9, apparently pixel-per-mm X/Y)
  .RAD radial distance in pixels (+ 1 trailing float32, 38.0)
  .PUP 256 float32 pupil-boundary radii in px + 397-byte trailer
       (map/pupil centre floats etc.)
  .Prc processing parameters (centre floats, ints, embedded pupil array)
  .E_8 4 float32: shape factor p=1+Q and apical radius, flat then steep
       (verified: radii matched Scout E-values panel exactly)
  .Vid raw 512x512 Placido image;  .Cal calibration (29-byte header,
       centre block zeros, 28x256 coefficient table ~-2.7e-4);
  .Pat patient identifiers -- never share. CabBMP.Bmp map picture.

Map layout (.ALB/.TLB/.ZLB 29,702 B; .RAD +4 B; .XLB +8 B):
  6-byte header: uint32-LE (500 for .ALB/.TLB, 610 for .ZLB/.XLB/.RAD;
  meaning unknown, possibly scale) + uint16 0x41E0 constant.
  Then 29 blocks x 256 float32-LE, ring-major: block 0 is the centre
  ring (radius 0 in .XLB/.RAD/.ZLB; power values present in .ALB/.TLB),
  blocks 1..28 are the 28 Placido rings. Median ring radii (mm):
  0.170, 0.337, 0.506, 0.678, 0.848, 1.020, 1.202, 1.382, 1.555,
  1.731, 1.911, 2.094, 2.274, 2.452, 2.631, 2.815, 3.002, 3.188,
  3.394, 3.577, 3.769, 3.960, 4.152, 4.342, 4.526, 4.709, 4.875,
  5.002. Per-point radius varies by meridian (use companion .XLB).
  Value 0.0 = missing (outer rings, lid/lash occlusion).
  Meridian angle = index * 360/256 degrees, increasing
  counter-clockwise in map coordinates (validated: axial steep axis
  from cos-2theta fit ~81-92 deg vs Scout Meridians panel 84-87 deg;
  centre power ~40.8 D matched pointer value). OD/OS mirroring not
  yet verified against an OS sample.

Usage:
  python3 decode-keratron-binary.py R0000323.ZLB [--xlb R0000323.XLB]
      [--out polar.csv]
  --xlb defaults to the sibling .XLB/.xlb if present, supplying
  per-point radius_mm. Without it, median ring radii above are used.

Output CSV: angle_deg,ring,radius_mm,value (missing omitted).
For .ZLB the simulator importer wants sag: negate value, or decode
with --sag to emit sag depth (posterior-positive) directly.
"""
import argparse
import struct
import sys
from pathlib import Path

BLOCKS = 29  # centre + 28 rings
MERIDIANS = 256
HEADER = 6
MEDIAN_RADII = [0.0, 0.170, 0.337, 0.506, 0.678, 0.848, 1.020, 1.202,
                1.382, 1.555, 1.731, 1.911, 2.094, 2.274, 2.452, 2.631,
                2.815, 3.002, 3.188, 3.394, 3.577, 3.769, 3.960, 4.152,
                4.342, 4.526, 4.709, 4.875, 5.002]
KIND = {".alb": "axial power D", ".tlb": "tangential power D",
        ".zlb": "elevation mm (height, negative peripherally)",
        ".xlb": "radial distance mm", ".rad": "radial distance px"}


def read_grid(path):
    data = Path(path).read_bytes()
    expect = HEADER + BLOCKS * MERIDIANS * 4
    if len(data) < expect:
        raise ValueError(f"{path}: {len(data)} bytes, expected >= {expect} "
                         "(6 + 29*256*4); old 28-ring layout?")
    header = data[:HEADER]
    vals = struct.unpack_from(f"<{BLOCKS * MERIDIANS}f", data, HEADER)
    grid = [vals[b * MERIDIANS:(b + 1) * MERIDIANS] for b in range(BLOCKS)]
    tail = data[expect:]
    return header, grid, tail


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("file")
    ap.add_argument("--xlb", help="companion .XLB for per-point radii "
                    "(default: sibling .XLB if present)")
    ap.add_argument("--sag", action="store_true",
                    help="negate values (elevation height -> sag depth)")
    ap.add_argument("--out", default="-")
    a = ap.parse_args()

    ext = Path(a.file).suffix.lower()
    header, grid, tail = read_grid(a.file)
    radii = None
    xlb = a.xlb
    if xlb is None and ext != ".xlb":
        for cand in (Path(a.file).with_suffix(".XLB"),
                     Path(a.file).with_suffix(".xlb")):
            if cand.exists():
                xlb = str(cand)
                break
    if xlb:
        _, radii, _ = read_grid(xlb)
    flat = [v for row in grid for v in row if v != 0.0]
    print(f"kind={KIND.get(ext, 'unknown')} header={header.hex()} "
          f"tail={len(tail)}B nonzero={len(flat)}/{BLOCKS * MERIDIANS} "
          f"min={min(flat):.4f} max={max(flat):.4f} "
          f"radii={'per-point XLB' if radii else 'median ring radii'}",
          file=sys.stderr)

    out = sys.stdout if a.out == "-" else open(a.out, "w")
    out.write("angle_deg,ring,radius_mm,value\n")
    sign = -1.0 if a.sag else 1.0
    for ring in range(BLOCKS):
        for mer in range(1 if ring == 0 else MERIDIANS):  # centre once
            v = grid[ring][mer]
            if v == 0.0 and ring != 0:
                continue
            radius = radii[ring][mer] if radii else MEDIAN_RADII[ring]
            if ring == 0:
                radius = 0.0
            angle = mer * 360.0 / MERIDIANS
            out.write(f"{angle:.3f},{ring},{radius:.4f},{sign * v!r}\n")
    if out is not sys.stdout:
        out.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
