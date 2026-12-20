#!/usr/bin/env python3
"""Package completed Energy Atlas batch archives into GitHub-compatible release shards."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import tempfile
from urllib.parse import urlparse
from zipfile import ZIP_DEFLATED, ZipFile

REPO = Path(__file__).resolve().parents[1]
GITHUB_LIMIT = 2 * 1024 ** 3
NAMES = ("massing.json", "reconstruction.json")


def write_shard(directory, basename, batches, notice):
    path = directory / (basename + ".zip")
    counts = dict(buildings=0, inferredBuildings=0, skipped=0, outside=0, trees=0, terrainTiles=0, terrainFaces=0)
    with ZipFile(path, "w", compression=ZIP_DEFLATED, compresslevel=5) as archive:
        archive.write(notice, "DATA-NOTICE.txt")
        for batch, files, totals in batches:
            for file in files:
                archive.write(file, f"tiles/{batch}/{file.name}")
            for key in counts:
                counts[key] += totals.get(key, 0)
    if path.stat().st_size >= GITHUB_LIMIT:
        raise ValueError(f"{path.name} meets or exceeds the GitHub Release limit")
    checksum = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            checksum.update(block)
    return {"file": path.name, "bytes": path.stat().st_size, "sha256": checksum.hexdigest(),
            "batches": [batch for batch, _, _ in batches], "totals": counts}


def collect(root, epsg, max_bytes):
    groups, batch_group = [], []
    total_bytes = 0
    for report in sorted(root.glob("*/reconstruction.json")):
        folder = report.parent
        if folder.name.startswith("."):
            continue
        if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}", folder.name):
            raise ValueError(f"Invalid batch name: {folder.name}")
        files = [folder / name for name in NAMES]
        if not all(path.is_file() for path in files):
            raise ValueError(f"Incomplete published batch: {folder.name}")
        summary = json.loads(report.read_bytes())
        if summary["epsg"] != epsg or summary["formatVersion"] != 1:
            raise ValueError(f"Unexpected format or horizontal CRS in {report}")
        terrain = folder / "terrain.json"
        if terrain.is_file():
            ground = json.loads(terrain.read_bytes())
            if ground["formatVersion"] != 1 or ground["epsg"] != epsg:
                raise ValueError(f"Unexpected terrain format or CRS in {terrain}")
            totals = summary["totals"]
            for key, count in (("terrainTiles", len(ground["tiles"])),
                               ("terrainFaces", sum(len(t["faces"]) for t in ground["tiles"]))):
                if totals.setdefault(key, count) != count:
                    raise ValueError(f"Terrain count mismatch in {terrain}")
            files.append(terrain)
        elif summary["totals"].get("terrainFaces") or summary["totals"].get("terrainTiles"):
            raise ValueError(f"Missing terrain in {folder.name}")
        size = sum(path.stat().st_size for path in files)
        if size > max_bytes:
            raise ValueError(f"Batch {folder.name} exceeds the shard target; increase --shard-mib")
        if batch_group and total_bytes + size > max_bytes:
            groups.append(batch_group)
            batch_group, total_bytes = [], 0
        batch_group.append((folder.name, files, summary["totals"]))
        total_bytes += size
    if batch_group:
        groups.append(batch_group)
    if not groups:
        raise ValueError("No complete reconstruction batches found")
    return groups


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--models", required=True, type=Path, help="directory containing per-batch model folders")
    parser.add_argument("--dataset", required=True, type=Path, help="county dataset.json with data provenance")
    parser.add_argument("--version", required=True, help="immutable release identifier")
    parser.add_argument("--output", required=True, type=Path, help="new directory for generated files")
    parser.add_argument("--shard-mib", type=int, default=512, help="uncompressed target per shard in MiB")
    parser.add_argument("--base-url", help="public HTTPS directory for release or object-storage assets")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}", args.version):
        parser.error("--version must be a short filesystem-safe identifier")
    if not 1 <= args.shard_mib <= 1800:
        parser.error("--shard-mib must be between 1 and 1800")
    if args.base_url:
        url = urlparse(args.base_url)
        if url.scheme != "https" or not url.hostname or url.username or url.password or url.query or url.fragment:
            parser.error("--base-url must be a stable HTTPS directory")
    if args.output.exists():
        parser.error("--output must be a new directory")
    dataset = json.loads(args.dataset.read_bytes())
    geoid = dataset["geoid"]
    if not isinstance(geoid, str) or not re.fullmatch(r"\d{5}", geoid):
        parser.error("Dataset GEOID must be a five-digit string")
    if dataset.get("license") != "ODbL-1.0":
        parser.error("This packager requires the ODbL 1.0 data notice; use a matching notice for other datasets")
    if not dataset.get("sources", {}).get("footprints", {}).get("release") or not dataset["sources"].get("lidar"):
        parser.error("Dataset needs footprint and point-cloud provenance")
    groups = collect(args.models, dataset["epsg"], args.shard_mib * 1024 ** 2)
    if len(groups) > 999:
        parser.error("More than 999 shards; increase the shard target or use multiple immutable releases")
    args.output.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(prefix=".package-", dir=args.output.parent) as temp:
        output = Path(temp)
        assets = []
        prefix = f"us-{geoid}-{args.version}"
        for index, group in enumerate(groups, 1):
            asset = write_shard(output, f"{prefix}-{index:04}", group, REPO / "licenses/data-notice.txt")
            asset["label"] = f"LoD2 package {index} of {len(groups)}"
            asset["format"] = ("EnergyAtlas Massing + terrain v1 (ZIP)" if asset["totals"]["terrainFaces"]
                               else "Energy Atlas Massing v1 (ZIP)")
            if args.base_url:
                asset["url"] = args.base_url.rstrip("/") + "/" + asset["file"]
            assets.append(asset)
        manifest = {"schemaVersion": 1, "geoid": geoid, "version": args.version, "epsg": dataset["epsg"],
                    "license": dataset["license"], "sources": dataset["sources"], "assets": assets}
        (output / "release-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
        output.rename(args.output)
    print(f"Packaged {sum(len(group) for group in groups)} batches into {len(assets)} shards at {args.output}")


if __name__ == "__main__":
    main()
