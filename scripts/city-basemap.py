"""Clip Census TIGER/Line roads and area water for a static tile grid (pyshp, shapely)."""
import argparse
import json
from pathlib import Path

import shapefile
from shapely.geometry import box, shape
from shapely.ops import unary_union
from shapely.geometry.polygon import orient


def parts(geometry, kind):
    if geometry.is_empty:
        return
    if geometry.geom_type == kind:
        yield geometry
    for part in getattr(geometry, "geoms", []):
        yield from parts(part, kind)


def coords(line):
    return [[round(x, 5), round(y, 5)] for x, y in line.coords]


def clip(archive, bounds):
    with shapefile.Reader(str(archive)) as records:
        for record in records.iterShapeRecords(bbox=bounds.bounds):
            geom = shape(record.shape.__geo_interface__)
            if not geom.is_valid:
                geom = geom.buffer(0)
            yield record.record, geom.intersection(bounds)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("roads", type=Path)
    parser.add_argument("water", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--bounds", type=float, nargs=4, required=True)
    args = parser.parse_args()
    bounds = box(*args.bounds)
    roads, major = [], []
    # Keep one label anchor on the longest segment of each named street.
    streets = {}
    for record, geom in clip(args.roads, bounds):
        target = major if record.MTFCC in {"S1100", "S1200"} else roads
        for line in parts(geom, "LineString"):
            target.append(coords(line.simplify(.00005)))
            name = record.FULLNAME
            if name and (name not in streets or line.length > streets[name].length):
                streets[name] = line
    water = unary_union([geom for _, geom in clip(args.water, bounds)]).simplify(.00004)
    polygons = []
    for polygon in parts(water, "Polygon"):
        # D3 spherical projection expects clockwise exterior rings.
        polygon = orient(polygon, sign=-1)
        polygons.append([coords(polygon.exterior), *map(coords, polygon.interiors)])
    labels, search = [], []
    for name, line in sorted(streets.items(), key=lambda item: -item[1].length):
        point = line.interpolate(.5, normalized=True)
        entry = [name, [round(point.x, 5), round(point.y, 5)]]
        search.append(entry)
        if line.length > .009:
            labels.append(entry)
    layers = {
        "labels": labels,
        "search": search,
        "water": {"type": "MultiPolygon", "coordinates": polygons},
        "roads": {"type": "MultiLineString", "coordinates": roads},
        "major": {"type": "MultiLineString", "coordinates": major},
    }
    args.output.write_text(json.dumps(layers, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
