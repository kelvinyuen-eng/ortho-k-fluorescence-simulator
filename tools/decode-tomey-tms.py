#!/usr/bin/env python3
"""Decode a Tomey TMS exam file (.tms) to polar CSV + summary JSON.

Layout reverse-engineered 2026-12-30 from one TMS-4 sample (416,502 B):
128-byte "EXAM" header, then a chain of named sections. Each section
header is 64 bytes: u16 id, u32 next_offset, u32 prev_offset,
u32 own_offset, 0x0F + 16-byte space-padded label, 0x08 + "TMSVIDEO",
then padding. Map sections hold 34 rings x 256 angles of int16-LE
(17,408 B); unused trailing rings are zero (sample: 31 rings used).

  Rings     ring radius, scaled (~4.4x Radii; pixel-like units)
  Radii     ring radius in micrometres (value/1000 = mm)
  Diopters  axial power, D x 100
  Powers    refractive power, D x 100
  IROC      instantaneous (tangential) power, D x 100
  Heights   sag depth in 0.1 um (value/10000 = mm, posterior +)
  Pupil     256 x int16 pupil-boundary radii (units unverified)
  Statistics 32 x float32 summary indices (SimK etc.; field order
             partly inferred, see summary output)
  Patient History / Video: identifiers + raw Placido image. This tool
  never reads or emits them.

Negative array values are an invalid/interpolated flag: the magnitude
is still a computed value, but the point was not measured reliably
(typically lid/lash occlusion on outer rings). By default flagged
points are omitted from the CSV; --include-flagged keeps magnitudes.

Angle origin/direction and OD/OS are NOT yet verified against the
device display: angleDeg = index * 360/256 as stored. Verify against
displayed SimK axis before clinical use.

Privacy: .tms files embed a Patient History section. Never share the
.tms itself; share only this tool's de-identified outputs.
"""
import argparse, csv, json, struct, sys

RINGS, ANGLES = 34, 256
ARRAY_BYTES = RINGS * ANGLES * 2
SCALES = {  # label -> (csv value name, divisor to SI-ish unit)
    "Heights": ("elevationMm", 10000.0),   # sag mm, posterior +
    "Diopters": ("axialD", 100.0),
    "Powers": ("refractiveD", 100.0),
    "IROC": ("tangentialD", 100.0),
}


def parse_sections(data):
    if not data.startswith(b"EXAM"):
        raise ValueError("not a Tomey .tms exam file (missing EXAM header)")
    sections = {}
    off = 128
    while 0 < off < len(data) - 64:
        sid, nxt, _prev, own = struct.unpack_from("<HIII", data, off)
        if own != off or data[off + 14] != 0x0F:
            break
        label = data[off + 15:off + 30].decode("ascii", "replace").strip()
        end = nxt if 0 < nxt <= len(data) else len(data)
        sections[label] = (off + 64, end)  # payload range
        if nxt <= off:
            break
        off = nxt
    return sections


def read_array(data, sections, label):
    start, end = sections[label]
    if end - start < ARRAY_BYTES:
        raise ValueError(f"section {label} too small: {end - start} B")
    return struct.unpack_from(f"<{RINGS * ANGLES}h", data, start)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("tms")
    ap.add_argument("--map", default="Heights", choices=sorted(SCALES),
                    help="which map array to export (default Heights)")
    ap.add_argument("--out", default="polar.csv")
    ap.add_argument("--summary", default="summary.json")
    ap.add_argument("--include-flagged", action="store_true",
                    help="keep negative-flagged (interpolated) points")
    args = ap.parse_args()

    data = open(args.tms, "rb").read()
    sections = parse_sections(data)
    for need in ("Radii", args.map):
        if need not in sections:
            sys.exit(f"missing {need} section; found {sorted(sections)}")

    radii = read_array(data, sections, "Radii")
    values = read_array(data, sections, args.map)
    name, divisor = SCALES[args.map]

    used_rings = [r for r in range(RINGS)
                  if any(values[r * ANGLES:(r + 1) * ANGLES])]
    rows, flagged = [], 0
    for r in used_rings:
        for a in range(ANGLES):
            v = values[r * ANGLES + a]
            rad = radii[r * ANGLES + a]
            if v == 0 or rad == 0:
                continue
            if v < 0 or rad < 0:
                flagged += 1
                if not args.include_flagged:
                    continue
            rows.append((round(a * 360 / ANGLES, 3),
                         round(abs(rad) / 1000.0, 4),
                         round(abs(v) / divisor, 5)))

    with open(args.out, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["angleDeg", "radiusMm", name])
        w.writerows(rows)

    summary = {
        "sections": sorted(sections),
        "ringsUsed": len(used_rings),
        "anglesPerRing": ANGLES,
        "mapExported": args.map,
        "pointsExported": len(rows),
        "flaggedPoints": flagged,
        "maxRadiusMm": max((r[1] for r in rows), default=None),
        "angleConvention": "index*360/256 as stored; origin/direction "
                           "and OD/OS unverified",
    }
    if "Statistics" in sections:
        s, e = sections["Statistics"]
        floats = struct.unpack_from("<32f", data, s)
        # Field order inferred from one sample; verify vs display.
        summary["statisticsFloats"] = [round(x, 4) for x in floats]
        summary["simkInferred"] = {
            "steepD": round(floats[0], 3), "flatD": round(floats[1], 3),
            "cylD": round(floats[3], 3), "axisDeg": round(floats[4], 2),
            "note": "inferred field order, unverified",
        }
    with open(args.summary, "w") as f:
        json.dump(summary, f, indent=2)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
