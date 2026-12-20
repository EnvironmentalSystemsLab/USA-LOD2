#!/usr/bin/env python3
"""Index a public building catalog and local, matching CityJSONSeq exports."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
from urllib.parse import urljoin

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("county", type=Path)
parser.add_argument("buildings", type=Path, help="published city catalogue.json")
parser.add_argument("vegetation", type=Path, help="publish-vegetation.py output directory")
parser.add_argument("terrain", type=Path, help="publish-terrain.py output directory")
args = parser.parse_args()
entry = json.loads((args.county / "dataset.json").read_bytes())
viewer = entry["viewer"]
output = Path(viewer["catalogue"]).parent
if output.parent != args.county:
    raise ValueError("Run from the repository root with the catalog county path")
output.mkdir(exist_ok=True)
base = "https://es.aap.cornell.edu/USA-LOD2/" + output.as_posix() + "/"
source = json.loads(args.buildings.read_bytes())
dataset = source["dataset"]
grid = {key: dataset[key] for key in ("expectedEpsg", "verticalEpsg", "tileSize")}
cells = {}
(output / "buildings").mkdir(exist_ok=True)
for asset in source["tiles"]:
    if asset["layer"] != "buildings":
        continue
    if asset["file"] != f"buildings/{asset['east']}_{asset['north']}.city.jsonl.gz":
        raise ValueError("Invalid building path")
    src = args.buildings.parent / asset["file"]
    if hashlib.sha256(src.read_bytes()).hexdigest() != asset["sha256"]:
        raise ValueError(f"Checksum mismatch: {src}")
    shutil.copyfile(src, output / asset["file"])
    asset["url"] = urljoin(base, asset["file"])
    cells[asset["east"], asset["north"]] = [asset]

layers = {"buildings": dict(settings=source["settings"], sources=dataset["sources"])}
for layer, directory in (("vegetation", args.vegetation), ("terrain", args.terrain)):
    companion = json.loads((directory / "catalogue.json").read_bytes())
    if not all(companion["dataset"][key] == value for key, value in grid.items()):
        raise ValueError(f"Incompatible {layer} grid")
    layers[layer] = {key: value for key, value in companion.items() if key != "tiles"}
    (output / layer).mkdir(exist_ok=True)
    for asset in companion["tiles"]:
        location = (asset["east"], asset["north"])
        if asset["layer"] != layer or asset["file"] != f"{layer}/{location[0]}_{location[1]}.city.jsonl.gz":
            raise ValueError("Invalid asset path")
        src = directory / asset["file"]
        if hashlib.sha256(src.read_bytes()).hexdigest() != asset["sha256"]:
            raise ValueError(f"Checksum mismatch: {src}")
        shutil.copyfile(src, output / asset["file"])
        asset["url"] = urljoin(base, asset["file"])
        cells[location].append(asset)

intro = f"""# {viewer["location"]} · CityJSONSeq

{len(cells)} cells, each {grid["tileSize"]} m square. Select a cell ID to open it in 3D or a layer to download its gzip-compressed CityJSONSeq 2.0 file.

[Machine-readable catalog]({base}catalogue.json) · [Tile map](https://es.aap.cornell.edu/USA-LOD2/#county={entry["geoid"]}&city={viewer["city"]}) · [Layer terms](https://es.aap.cornell.edu/USA-LOD2/data-notice.txt) · [Citation](https://es.aap.cornell.edu/USA-LOD2/citation.txt)

Browse [buildings](buildings/), [vegetation](vegetation/) and [terrain](terrain/) in this repository. Each record in [catalogue.json](catalogue.json) includes a direct download URL, byte size, bounds and SHA-256 checksum. Coordinates use EPSG:{grid["expectedEpsg"]} with heights in metres above NAVD88.

| Cell · 3D | Buildings | Vegetation | Terrain |
| --- | ---: | ---: | ---: |
"""
rows = []
assets = []
for (east, north), group in sorted(cells.items()):
    if [a["layer"] for a in group] != list(layers):
        raise ValueError(f"Incomplete cell {east}_{north}")
    assets.extend(group)
    cell = f"{east}_{north}"
    links = [f"[{cell}](https://es.aap.cornell.edu/USA-LOD2/#county={entry['geoid']}&tile={cell})"]
    for asset, unit in zip(group, ("buildings", "trees", "faces")):
        count = asset.get("faces", asset["count"])
        links.append(f"[{count:,} {unit}]({asset['url']})")
    rows.append("| " + " | ".join(links) + " |")
(output / "README.md").write_text(intro + "\n".join(rows) + "\n")
catalog = dict(format="CityJSONSeq 2.0", dataset=dict(title=viewer["location"], **grid),
               layers=layers, tiles=assets)
(output / "catalogue.json").write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + "\n")
print(len(cells), "cells,", len(assets), "layer downloads")
