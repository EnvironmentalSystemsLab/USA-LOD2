#!/usr/bin/env python3
"""Convert Census cartographic KML and supplemental TIGERweb GeoJSON for the map."""

import argparse
import json
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

ISLANDS = {
    "60": ("AS", "American Samoa"), "66": ("GU", "Guam"),
    "69": ("MP", "Northern Mariana Islands"), "78": ("VI", "U.S. Virgin Islands"),
}


def read_kml(path, county):
    with ZipFile(path) as archive:
        source = next(name for name in archive.namelist() if name.endswith(".kml"))
        root = ElementTree.fromstring(archive.read(source))
    for placemark in root.findall(".//{*}Placemark"):
        attrs = {item.attrib["name"]: item.text
                 for item in placemark.findall(".//{*}SimpleData")}
        polygons = []
        for polygon in placemark.findall(".//{*}Polygon"):
            rings = []
            for coords in polygon.findall(".//{*}coordinates"):
                rings.append([[round(float(x), 5), round(float(y), 5)]
                              for x, y, *_ in (pair.split(",") for pair in coords.text.split())])
            polygons.append(rings)
        if not polygons:
            continue
        geometry = {"type": "Polygon", "coordinates": polygons[0]} if len(polygons) == 1 else {
            "type": "MultiPolygon", "coordinates": polygons}
        yield feature(attrs["GEOID"], attrs["STUSPS"], attrs.get("NAMELSAD", attrs["NAME"]),
                      attrs["STATE_NAME"] if county else attrs["NAME"], geometry)


def feature(geoid, code, name, state, geometry):
    return {"type": "Feature", "id": geoid, "properties": {
        "name": name, "state": state, "code": code}, "geometry": geometry}


def read_islands(path, county):
    for item in json.loads(path.read_text())["features"]:
        attrs = item["properties"]
        code, state = ISLANDS[attrs["STATE"]]
        yield feature(attrs["GEOID"], code, attrs["NAME"] if county else state,
                      state, item["geometry"])


def write(path, features):
    rows = {item["id"]: item for item in features}
    payload = {"type": "FeatureCollection", "features": sorted(rows.values(), key=lambda item: item["id"])}
    path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"{path}: {len(rows)} features")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", type=Path, help="directory with the two KML ZIPs and two supplemental GeoJSON files")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    for name in ("state", "county"):
        county = name == "county"
        plural = "counties" if county else "states"
        main_rows = read_kml(args.sources / f"{name}.kml.zip", county)
        island_rows = read_islands(args.sources / f"territory-{plural}.geojson", county)
        write(args.output / f"{plural}.geojson", [*main_rows, *island_rows])


if __name__ == "__main__":
    main()
