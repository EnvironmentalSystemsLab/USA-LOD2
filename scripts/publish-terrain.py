#!/usr/bin/env python3
"""Turn aligned EnergyAtlas terrain.json meshes into a companion CityJSONSeq catalog."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path


def line(item):
    return (json.dumps(item, allow_nan=False, separators=(",", ":")) + "\n").encode()


def convert(tile, epsg, size, source):
    east, north, right, top = tile["core"]
    if (east % size or north % size or right - east != size or top - north != size):
        raise ValueError(f"Expected an aligned {size} m core, got {tile['core']}")
    east, north = int(east), int(north)
    verts = tile["vertices"]
    faces = tile["faces"]
    encoded = [[round((x-east)*1000), round((y-north)*1000), round(z*1000)] for x, y, z in verts]
    if not faces or any(not (0 <= x <= size*1000 and 0 <= y <= size*1000) for x, y, z in encoded):
        raise ValueError("Empty terrain or out-of-cell vertex")
    for tri in faces:
        if any(not isinstance(i, int) or i < 0 or i >= len(verts) for i in tri):
            raise ValueError("Invalid vertex index")
        a, b, c = [encoded[i] for i in tri]
        if (b[0]-a[0])*(c[1]-a[1]) <= (c[0]-a[0])*(b[1]-a[1]):
            raise ValueError("Degenerate or downward terrain face")
    bounds = [min(v[i] for v in verts) for i in range(3)] + [max(v[i] for v in verts) for i in range(3)]
    uid = f"terrain-{epsg}-{east}-{north}"
    header = dict(type="CityJSON", version="2.0", CityObjects={}, vertices=[],
                  transform=dict(scale=[.001]*3, translate=[east, north, 0]),
                  metadata=dict(identifier=uid, geographicalExtent=bounds, title=source,
                                referenceSystem=f"https://www.opengis.net/def/crs/EPSG/0/{epsg}"))
    attributes = dict(gridSpacing=tile["spacing"], estimatedVertices=tile["estimatedVertices"])
    cover = tile.get("cover", [])
    if cover:
        if len(cover) != len(faces) or any(type(code) is not int or not 0 <= code <= 4 for code in cover):
            raise ValueError("Invalid ground cover face classes")
        attributes["groundCoverPerTriangle"] = [cover]
    relief = dict(type="TINRelief", geographicalExtent=bounds,
                  attributes=attributes,
                  geometry=[dict(type="CompositeSurface", lod="1", boundaries=[[tri] for tri in faces])])
    feature = dict(type="CityJSONFeature", id=uid, vertices=encoded, CityObjects={uid: relief})
    data = gzip.compress(line(header) + line(feature), compresslevel=6, mtime=0)
    asset = dict(layer="terrain", east=east, north=north, count=1, faces=len(faces), vertices=len(verts),
                 bounds=bounds, spacing=tile["spacing"], estimatedVertices=tile["estimatedVertices"],
                 file=f"terrain/{east}_{north}.city.jsonl.gz", bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
    return asset, data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="directory of per-cell EnergyAtlas terrain archives")
    parser.add_argument("output", type=Path)
    parser.add_argument("--size", type=int, default=500)
    parser.add_argument("--epsg", type=int, required=True)
    parser.add_argument("--vertical-epsg", type=int, required=True)
    parser.add_argument("--source", required=True)
    args = parser.parse_args()
    assets = {}
    (args.output / "terrain").mkdir(parents=True, exist_ok=True)
    for path in sorted(args.input.glob("*.json")):
        archive = json.loads(path.read_bytes())
        if archive["formatVersion"] != 1 or archive["epsg"] != args.epsg:
            raise ValueError(f"Unexpected terrain version or CRS in {path}")
        for tile in archive["tiles"]:
            asset, data = convert(tile, args.epsg, args.size, args.source)
            if asset["file"] in assets:
                raise ValueError("Duplicate terrain cell")
            (args.output / asset["file"]).write_bytes(data)
            assets[asset["file"]] = asset
    if not assets:
        raise ValueError("No terrain meshes")
    catalog = dict(format="CityJSONSeq 2.0", dataset=dict(expectedEpsg=args.epsg, verticalEpsg=args.vertical_epsg,
                   tileSize=args.size, sources=[args.source]), tiles=list(assets.values()))
    (args.output / "catalogue.json").write_bytes(line(catalog))
    print(len(assets), "terrain cells,", sum(a["faces"] for a in assets.values()), "faces")


if __name__ == "__main__":
    main()
