#!/usr/bin/env python3
"""Publish Ithaca EnergyAtlas crowns against the original and displayed footprints.

Requires shapely >= 2.1 and pyproj. Input is one JSON per peak-owned cell,
with ReconstructionSettings and ReconstructedTree measurements (see README).
"""
import argparse
import gzip
import hashlib
import json
import math
from pathlib import Path

import shapely
from pyproj import Transformer
from shapely.geometry import shape

SIZE = 500
EPSG = 6347
UNITS = 1_000_000


def line(item):
    return (json.dumps(item, allow_nan=False, separators=(",", ":")) + "\n").encode()


def ground_faces(path):
    with gzip.open(path) as stream:
        transform = json.loads(next(stream))["transform"]
        for feature in map(json.loads, stream):
            points = [[v[i] * transform["scale"][i] + transform["translate"][i]
                       for i in range(2)] for v in feature["vertices"]]
            for obj in feature["CityObjects"].values():
                for solid in obj["geometry"]:
                    semantics = solid["semantics"]
                    for shell, labels in zip(solid["boundaries"], semantics["values"]):
                        for rings, label in zip(shell, labels):
                            if semantics["surfaces"][label]["type"] == "GroundSurface":
                                outer, *holes = [[points[i] for i in ring] for ring in rings]
                                yield shapely.Polygon(outer, holes)


def instance(template, width, height):
    return dict(type="GeometryInstance", template=template, boundaries=[template],
                transformationMatrix=[width, 0, 0, 0, 0, width, 0, 0, 0, 0, height, 0, 0, 0, 0, 1])


def encode(tree, east, north):
    x, y, z = (tree[k] for k in "xyz")
    h, r, tr = tree["h"], tree["r"], tree["tr"]
    uid = f"ithaca-2020-t-{round(x*UNITS)}-{round(y*UNITS)}"
    bounds = [x-r, y-r, z, x+r, y+r, z+h]
    obj = dict(type="SolitaryVegetationObject", geographicalExtent=bounds,
               attributes=dict(height=h, crownDiameter=2*r, trunkDiameter=2*tr,
                               crownPoints=tree["n"], crownCells=tree["c"]),
               geometry=[instance(0, r, r), instance(1, tr, h-r)])
    vertices = [[round((x-east)*UNITS), round((y-north)*UNITS), round(u*UNITS)] for u in (z+h-r, z)]
    return dict(type="CityJSONFeature", id=uid, CityObjects={uid: obj}, vertices=vertices), bounds


def publish(args):
    source = json.loads((args.city / "catalogue.json").read_bytes())
    spec = source["dataset"]
    if spec["expectedEpsg"] != EPSG or spec["tileSize"] != SIZE or spec["verticalEpsg"] != 5703:
        raise ValueError("Unexpected city grid")
    if hashlib.sha256(args.footprints.read_bytes()).hexdigest() != spec["ubid"]["sha256"]:
        raise ValueError("Footprint source does not match the city catalog")
    project = Transformer.from_crs(4269, EPSG, always_xy=True)
    mask = [shapely.transform(shape(f["geometry"]), project.transform, interleaved=False)
            for f in json.loads(args.footprints.read_bytes())["features"] if f["geometry"]]
    cells = {}
    for asset in source["tiles"]:
        if asset["layer"] != "buildings":
            continue
        path = args.city / asset["file"]
        if hashlib.sha256(path.read_bytes()).hexdigest() != asset["sha256"]:
            raise ValueError(f"Building checksum mismatch in {path}")
        mask.extend(ground_faces(path))
        cells[asset["east"], asset["north"]] = []
    # The city-wide index includes long buildings anchored in neighboring cells.
    index = shapely.STRtree(mask)
    settings = None
    rejected = 0
    for east, north in cells:
        data = json.loads((args.input / f"{east}_{north}.json").read_bytes())
        if settings is None:
            settings = data["settings"]
        buffer = settings["FacadeBuffer"]
        if data["settings"] != settings or buffer <= 0 or settings["IgnoreClasses"]:
            raise ValueError("Expected consistent facade filtering with LAS classes enabled")
        trees = data["trees"]
        if not trees:
            continue
        xy = [(round(t["x"], 6), round(t["y"], 6)) for t in trees]
        # Check final stem centers after watershed averaging, not crown outlines.
        blocked = set(index.query(shapely.points(xy), predicate="dwithin", distance=buffer)[0])
        rejected += len(blocked)
        for i, (x, y) in enumerate(xy):
            cell = (math.floor(x/SIZE)*SIZE, math.floor(y/SIZE)*SIZE)
            if i not in blocked and cell in cells:
                cells[cell].append(trees[i])

    with gzip.open(args.template) as stream:
        templates = json.loads(next(stream))["geometry-templates"]
    (args.output / "vegetation").mkdir(exist_ok=True, parents=True)
    assets = []
    for (east, north), trees in sorted(cells.items()):
        if not trees:
            raise ValueError(f"No trees for {east}_{north}")
        features = {}
        extents = []
        for t in trees:
            feature, bounds = encode(t, east, north)
            if feature["id"] in features:
                raise ValueError(f"Duplicate tree {feature['id']}")
            features[feature["id"]] = line(feature)
            extents.append(bounds)
        bounds = [(min if i < 3 else max)(vals) for i, vals in enumerate(zip(*extents))]
        header = dict(type="CityJSON", version="2.0", CityObjects={}, vertices=[],
                      transform=dict(scale=[1/UNITS]*3, translate=[east, north, 0]),
                      metadata=dict(identifier=f"ithaca-2020-vegetation-{east}-{north}",
                                    title="Ithaca vegetation | EnergyAtlas facade filtering",
                                    referenceSystem=f"https://www.opengis.net/def/crs/EPSG/0/{EPSG}",
                                    geographicalExtent=bounds))
        header["geometry-templates"] = templates
        payload = gzip.compress(line(header) + b"".join(features[k] for k in sorted(features)),
                                compresslevel=6, mtime=0)
        file = f"vegetation/{east}_{north}.city.jsonl.gz"
        (args.output / file).write_bytes(payload)
        assets.append(dict(file=file, layer="vegetation", east=east, north=north,
                           count=len(features), bounds=bounds, bytes=len(payload),
                           sha256=hashlib.sha256(payload).hexdigest()))
    catalog = dict(format="CityJSONSeq 2.0", dataset=dict(expectedEpsg=EPSG, verticalEpsg=5703,
                   tileSize=SIZE, sources=["USGS 3DEP NY_FingerLakes_1_2020", "Gheospatial IthacaFootprintData.geojson",
                   "Ithaca building ground faces and tree templates"], footprintSha256=spec["ubid"]["sha256"]),
                   engine=args.engine, settings=settings, stemClearance=settings["FacadeBuffer"], tiles=assets)
    (args.output / "catalogue.json").write_bytes(line(catalog))
    print(len(assets), "cells,", sum(a["count"] for a in assets), "trees,", rejected, "near-wall stems excluded")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("input", "footprints", "city", "template", "output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--engine", required=True)
    publish(parser.parse_args())
