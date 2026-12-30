#!/usr/bin/env python3
"""Convert a Tomey TMS exam (.tms) to Keratron Scout binary map files.

Writes files matching the genuine Scout binary export format,
verified 2026-12-30 against a real Piccolo/Scout 5.1.0 export
(map right-click -> "Output binary data"): 6-byte header
(uint32 500 for .alb/.tlb, 610 for .zlb/.xlb/.rad, + uint16 0x41E0),
then 29 blocks x 256 float32-LE ring-major (block 0 = centre,
blocks 1..28 = rings), 0.0 = missing. Units: .alb/.tlb dioptres,
.zlb elevation mm height-sign (negative peripherally), .xlb radial
distance mm per point (+2 trailing float32 pixel-per-mm), .rad
radial distance px (+1 trailing float32). Default ring radii are
the median radii of the verified sample (0.170..5.002 mm).
Note: Scout 5.1.0 Input Binary Data is dead code, so these files
cannot be opened in Scout; they match the export format for other
readers / future versions. Angle origin as stored in .tms;
--rotate-deg/--mirror adjust. OD/OS mirroring unverified.

Privacy: .tms embeds patient history; outputs contain no identifiers
(the .ini patient fields are left blank). Do not share the .tms itself.

Usage:
  python3 convert-tms-to-keratron.py exam.tms --out-dir out/ [--base exam]
"""
import argparse
import json
import struct
import sys
from pathlib import Path

RINGS_SRC, ANGLES = 34, 256
RINGS_DST = 28
MEDIAN_RADII = [0.170,0.337,0.506,0.678,0.848,1.020,1.202,1.382,1.555,1.731,1.911,2.094,2.274,2.452,2.631,2.815,3.002,3.188,3.394,3.577,3.769,3.960,4.152,4.342,4.526,4.709,4.875,5.002]
HEADERS = {"alb":500,"tlb":500,"zlb":610,"xlb":610,"rad":610}
PIX_PER_MM = 37.6
ARRAY_BYTES = RINGS_SRC * ANGLES * 2
KERATOMETRIC = 337.5  # mm*D, n=1.3375


def parse_sections(data):
    if not data.startswith(b"EXAM"):
        raise ValueError("not a Tomey .tms exam file (missing EXAM header)")
    sections = {}
    off = 128
    while 0 < off < len(data) - 64:
        _sid, nxt, _prev, own = struct.unpack_from("<HIII", data, off)
        if own != off or data[off + 14] != 0x0F:
            break
        label = data[off + 15:off + 30].decode("ascii", "replace").strip()
        end = nxt if 0 < nxt <= len(data) else len(data)
        sections[label] = (off + 64, end)
        if nxt <= off:
            break
        off = nxt
    return sections


def read_array(data, sections, label):
    start, end = sections[label]
    if end - start < ARRAY_BYTES:
        raise ValueError(f"section {label} too small: {end - start} B")
    return struct.unpack_from(f"<{RINGS_SRC * ANGLES}h", data, start)


def interp(xs, ys, x):
    """Linear interpolation; None beyond xs[-1]. xs ascending.

    Below xs[0], extrapolate linearly from the first two points so the
    centre ring is filled (see module docstring)."""
    if not xs or x > xs[-1]:
        return None
    if x < xs[0]:
        if len(xs) < 2 or xs[1] == xs[0]:
            return ys[0]
        t = (x - xs[0]) / (xs[1] - xs[0])
        return ys[0] + t * (ys[1] - ys[0])
    lo, hi = 0, len(xs) - 1
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if xs[mid] <= x:
            lo = mid
        else:
            hi = mid
    if xs[hi] == xs[lo]:
        return ys[lo]
    t = (x - xs[lo]) / (xs[hi] - xs[lo])
    return ys[lo] + t * (ys[hi] - ys[lo])


def convert_map(radii, values, scale, target_radii, rotate_steps=0,
                mirror=False):
    """Resample one Tomey map onto target ring radii.

    scale(raw_int16) -> float in Keratron units, or None to drop.
    Returns (grid[ring][meridian], valid_count).
    """
    grid = [[0.0] * ANGLES for _ in range(RINGS_DST)]
    valid = 0
    for a in range(ANGLES):
        pts = []
        for r in range(RINGS_SRC):
            raw = values[r * ANGLES + a]
            rad = radii[r * ANGLES + a]
            if raw <= 0 or rad <= 0:  # flagged / missing
                continue
            v = scale(raw)
            if v is None:
                continue
            pts.append((rad / 1000.0, v))
        pts.sort()
        # drop duplicate radii (keep first)
        dedup = []
        for p in pts:
            if not dedup or p[0] > dedup[-1][0]:
                dedup.append(p)
        xs = [p[0] for p in dedup]
        ys = [p[1] for p in dedup]
        dst_a = (-a if mirror else a)
        dst_a = (dst_a + rotate_steps) % ANGLES
        for ri, tr in enumerate(target_radii):
            v = interp(xs, ys, tr)
            if v is not None and v != 0.0:
                grid[ri][dst_a] = v
                valid += 1
    return grid, valid


def write_binary(path, grid, ext, centre=0.0, tail=()):
    header = struct.pack("<IH", HEADERS[ext], 0x41E0)
    flat = [centre] * ANGLES + [grid[r][a] for r in range(RINGS_DST)
                                for a in range(ANGLES)]
    path.write_bytes(header + struct.pack(f"<{len(flat)}f", *flat)
                     + struct.pack(f"<{len(tail)}f", *tail))


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("tms")
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--base", default=None,
                    help="output basename (default: input stem)")
    ap.add_argument("--radii", default=None,
                    help="28 comma-separated Keratron ring radii in mm "
                         "(default: evenly spaced to 5.0 mm)")
    ap.add_argument("--header-hex", default="000000000000",
                    help="6-byte file header as hex (default zeros; "
                         "content unknown, reader seeks past it)")
    ap.add_argument("--elevation-sign", choices=["sag", "height"],
                    default="sag",
                    help="zlb sign: sag depth posterior+ (default) or "
                         "height anterior+ (negated)")
    ap.add_argument("--rotate-deg", type=float, default=0.0,
                    help="rotate meridian indices by this many degrees")
    ap.add_argument("--mirror", action="store_true",
                    help="mirror meridian direction (OD/OS flip)")
    ap.add_argument("--eye", default="",
                    help="OD/OS written to companion .ini [Invest] Eye=")
    args = ap.parse_args()

    header = bytes.fromhex(args.header_hex)
    if len(header) != 6:
        sys.exit("--header-hex must be exactly 6 bytes (12 hex chars)")
    if args.radii:
        target_radii = [float(x) for x in args.radii.split(",")]
        if len(target_radii) != RINGS_DST:
            sys.exit(f"--radii needs {RINGS_DST} values")
    else:
        target_radii = list(MEDIAN_RADII)

    data = Path(args.tms).read_bytes()
    sections = parse_sections(data)
    for need in ("Radii", "Diopters", "Powers", "IROC", "Heights"):
        if need not in sections:
            sys.exit(f"missing {need} section; found {sorted(sections)}")
    radii = read_array(data, sections, "Radii")
    rotate_steps = round(args.rotate_deg / 360.0 * ANGLES)

    sign = -1.0 if args.elevation_sign == "sag" else 1.0  # zlb is height-sign
    maps = {
        # ext: (tomey section, scale raw int16 -> keratron units)
        "alb": ("Diopters", lambda v: v / 100.0),
        "tlb": ("IROC", lambda v: v / 100.0),
        "zlb": ("Heights", lambda v: sign * v / 10000.0),
    }

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    base = args.base or Path(args.tms).stem
    summary = {"base": base, "targetRadiiMm": [round(r, 4)
                                               for r in target_radii],
               "format": "verified Scout export layout (29 blocks)",
               "elevationSign": args.elevation_sign,
               "rotateDeg": args.rotate_deg, "mirror": args.mirror,
               "maps": {}}
    grids = {}
    for ext, (label, scale) in maps.items():
        values = read_array(data, sections, label)
        grid, valid = convert_map(radii, values, scale, target_radii,
                                  rotate_steps, args.mirror)
        grids[ext] = grid
        write_binary(out_dir / f"{base}.{ext}", grid, ext,
                     centre=grid[0][0] if ext in ("alb", "tlb") else 0.0)
        flat = [v for row in grid for v in row if v != 0.0]
        summary["maps"][ext] = {
            "source": label, "validPoints": valid,
            "totalPoints": RINGS_DST * ANGLES,
            "min": round(min(flat), 4) if flat else None,
            "max": round(max(flat), 4) if flat else None,
        }

    # Companion distance files in genuine export format.
    xlb_grid = [[target_radii[r]] * ANGLES for r in range(RINGS_DST)]
    rad_grid = [[target_radii[r] * PIX_PER_MM] * ANGLES
                for r in range(RINGS_DST)]
    write_binary(out_dir / f"{base}.xlb", xlb_grid, "xlb",
                 tail=(37.29, 37.91))
    write_binary(out_dir / f"{base}.rad", rad_grid, "rad", tail=(38.0,))
    summary["companions"] = [f"{base}.xlb", f"{base}.rad"]
    summary["note"] = ("Format verified against a real Scout 5.1.0 "
                       "export 2026-12-30. Scout Input Binary Data is "
                       "dead code in 5.1.0; files are for other readers. "
                       "Angle mirroring unverified.")
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
