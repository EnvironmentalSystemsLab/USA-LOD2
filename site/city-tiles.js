import proj4 from "proj4";

const utm18N = "+proj=utm +zone=18 +ellps=GRS80 +units=m +no_defs";
const toWgs84 = proj4(utm18N, "EPSG:4326");
const filePattern = /^(buildings|vegetation|terrain)\/(-?\d+)_(-?\d+)\.city\.jsonl\.gz$/;

export async function loadCityTiles(source, signal) {
  const response = await fetch(source.catalogue, { signal });
  if (!response.ok) throw new Error(`Catalogue request failed (${response.status})`);
  const data = await response.json();
  const epsg = data.dataset?.expectedEpsg;
  const size = data.dataset?.tileSize;
  if (epsg !== 6347 || !Number.isFinite(size) || size <= 0 || !Array.isArray(data.tiles)) {
    throw new Error("Unsupported city tile catalogue");
  }

  const cells = new Map();
  function add(asset, base) {
    const file = filePattern.exec(asset.file);
    if (!file || file[1] !== asset.layer || asset.east !== Number(file[2]) || asset.north !== Number(file[3])
        || !Number.isSafeInteger(asset.count) || asset.count <= 0) return;
    const id = `${file[2]}_${file[3]}`;
    const cell = cells.get(id) ?? { id, east: asset.east, north: asset.north, size, epsg };
    cell[asset.layer] ??= { url: new URL(asset.file, base).href, count: asset.count, bounds: asset.bounds };
    cells.set(id, cell);
  }

  for (const asset of data.tiles) add(asset, source.catalogue);
  if (source.terrainCatalogue) {
    try {
      const url = new URL(source.terrainCatalogue, document.baseURI);
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error("Missing terrain catalog");
      const extra = await response.json();
      if (extra.dataset.expectedEpsg !== epsg || extra.dataset.tileSize !== size ||
          extra.dataset.verticalEpsg !== data.dataset.verticalEpsg) throw new Error("Incompatible terrain catalog");
      for (const asset of extra.tiles) if (asset.layer === "terrain") add(asset, url);
    } catch (error) {
      if (signal.aborted) throw error;
      console.warn("Unable to load additional terrain", error);
    }
  }

  const tiles = [...cells.values()].filter((cell) => cell.buildings?.count).map((cell) => {
    const { east, north } = cell;
    const ring = [[east, north], [east + size, north], [east + size, north + size],
      [east, north + size], [east, north]].map((point) => toWgs84.forward(point));
    const [lon, lat] = toWgs84.forward([east + size / 2, north + size / 2]);
    // Account for the angle between UTM grid north and true north.
    const [x, y] = toWgs84.inverse([lon, lat + .001]);
    const northAngle = Math.atan2(x - east - size / 2, y - north - size / 2);
    const location = { lon, lat, northAngle, timeZone: source.timeZone };
    return { ...cell, location, feature: { type: "Feature", geometry: {
      type: "Polygon", coordinates: [ring],
    } } };
  });
  if (!tiles.length) throw new Error("No building tiles are listed");
  return tiles.sort((a, b) => b.buildings.count - a.buildings.count || a.id.localeCompare(b.id));
}

async function loadTile(tile, layer, signal) {
  const response = await fetch(tile[layer].url, { signal });
  if (!response.ok) throw new Error(`${layer} tile request failed (${response.status})`);
  const blob = await response.blob();
  const magic = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  const text = magic[0] === 31 && magic[1] === 139
    ? await new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).text()
    : await blob.text();
  const [first, ...lines] = text.trim().split("\n");
  const header = JSON.parse(first);
  const transform = header.transform;
  if (header.type !== "CityJSON" || !header.metadata?.referenceSystem?.endsWith(`/${tile.epsg}`)
      || ![transform?.scale, transform?.translate].every((values) =>
        Array.isArray(values) && values.length === 3 && values.every(Number.isFinite))) {
    throw new Error("Unexpected CityJSON tile header");
  }
  const features = lines.filter((line) => line.trim()).map((line) => JSON.parse(line));
  if (!features.length || features.some((feature) => feature.type !== "CityJSONFeature"
      || !feature.CityObjects || !Array.isArray(feature.vertices))) throw new Error(`Invalid ${layer} tile`);
  return { header, features };
}

export const loadBuildingTile = (tile, signal) => loadTile(tile, "buildings", signal);

export const loadVegetationTile = (tile, signal) => loadTile(tile, "vegetation", signal);

export const loadTerrainTile = (tile, signal) => loadTile(tile, "terrain", signal);
