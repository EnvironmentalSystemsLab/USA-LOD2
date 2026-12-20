import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { build } from "esbuild";

const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};
const countyShape = await readJson("site/geo/counties.geojson");
const states = await readJson("site/geo/states.geojson");
const allCounties = new Map(countyShape.features.map((feature) => [feature.id, feature]));
const allStates = new Set(states.features.map((feature) => feature.id));
assert(allCounties.size === countyShape.features.length, "Duplicate county GEOID");
assert(countyShape.features.every((feature) => allStates.has(feature.id.slice(0, 2))), "County without state geometry");

const entries = [];
const catalog = "catalog/us";
for (const state of await readdir(catalog, { withFileTypes: true })) {
  if (!state.isDirectory()) continue;
  assert(/^\d{2}-[a-z]{2}$/.test(state.name), `Invalid state path ${state.name}`);
  for (const county of await readdir(join(catalog, state.name), { withFileTypes: true })) {
    if (!county.isDirectory()) continue;
    const directory = join(catalog, state.name, county.name);
    const path = `${directory}/dataset.json`;
    const entry = await readJson(path);
    const geoid = entry.geoid;
    const shape = allCounties.get(geoid);
    assert(typeof geoid === "string" && /^\d{5}$/.test(geoid) && shape, `Unknown GEOID in ${path}`);
    assert(county.name.startsWith(`${geoid}-`) && /^[0-9]{5}-[a-z0-9-]+$/.test(county.name)
      && state.name === `${geoid.slice(0, 2)}-${shape.properties.code.toLowerCase()}`, `GEOID/path mismatch in ${path}`);
    assert(["processing", "sample", "partial", "available"].includes(entry.status), `Invalid status in ${path}`);
    assert(Number.isInteger(entry.epsg) && entry.epsg > 0, `Missing CRS in ${path}`);
    assert(entry.progress && ["footprintsQueued", "batchesQueued", "footprintsOutsideSurvey"].every(
      (key) => Number.isSafeInteger(entry.progress[key]) && entry.progress[key] >= 0), `Invalid progress in ${path}`);
    assert(entry.sources?.lidar?.length && entry.sources?.footprints?.release, `Missing provenance in ${path}`);
    assert(Array.isArray(entry.assets), `Invalid assets in ${path}`);
    assert(entry.status === "processing" || entry.assets.length, `Published entry has no assets in ${path}`);
    assert(entry.status !== "processing" || entry.assets.length === 0, `Processing entry exposes assets in ${path}`);
    assert(new Set(entry.assets.map((asset) => asset.url)).size === entry.assets.length, `Duplicate assets in ${path}`);
    for (const asset of entry.assets) {
      assert(typeof asset.url === "string" && typeof asset.label === "string" && asset.label
        && Number.isSafeInteger(asset.bytes) && asset.bytes > 0 && /^[0-9a-f]{64}$/.test(asset.sha256)
        && typeof asset.format === "string", `Invalid asset in ${path}`);
      if (asset.url.startsWith("samples/")) {
        assert(/^samples\/[a-z0-9.-]+$/.test(asset.url), `Invalid sample path in ${path}`);
        const file = await readFile(join("site", asset.url));
        assert(file.length < 5_000_000, `Tracked sample exceeds 5 MB in ${path}`);
        assert(file.length === asset.bytes && createHash("sha256").update(file).digest("hex") === asset.sha256,
          `Tracked sample checksum or size mismatch in ${path}`);
      } else {
        const url = new URL(asset.url);
        assert(url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash,
          `Asset needs a stable public HTTPS URL in ${path}`);
        if (url.hostname === "github.com" && url.pathname.includes("/releases/download/")) {
          assert(asset.bytes < 2 * 1024 ** 3, `GitHub Release asset exceeds the per-file limit in ${path}`);
        }
      }
    }
    if (entry.viewer) {
      const { city, center, basemap, timeZone } = entry.viewer;
      assert(typeof timeZone === "string" && timeZone.length, `Missing viewer time zone in ${path}`);
      new Intl.DateTimeFormat("en-US", { timeZone });
      assert(city && center?.length === 2 && center.every(Number.isFinite), `Missing city or map center in ${path}`);
      if (basemap) {
        assert(/^geo\/[a-z0-9-]+\.json$/.test(basemap), `Invalid basemap in ${path}`);
        const layers = await readJson(join("site", basemap));
        assert(layers.water?.type === "MultiPolygon" && ["roads", "major"].every(
          (name) => layers[name]?.type === "MultiLineString"), `Invalid basemap layers in ${path}`);
      }
      if (entry.viewer.terrainCatalogue) {
        const path = entry.viewer.terrainCatalogue;
        assert(/^samples\/[a-z0-9-]+\/catalogue\.json$/.test(path), "Invalid terrain catalog path");
        const relief = await readJson(join("site", path));
        const ids = new Set();
        for (const asset of relief.tiles) {
          const id = asset.east + "_" + asset.north;
          assert(Number.isSafeInteger(asset.east) && Number.isSafeInteger(asset.north) &&
            !ids.has(id) && asset.layer === "terrain" && asset.file === "terrain/" + id + ".city.jsonl.gz",
            "Invalid terrain tile " + id);
          ids.add(id);
          const data = await readFile(join("site", dirname(path), asset.file));
          assert(data.length === asset.bytes && data.length < 5_000_000 &&
            createHash("sha256").update(data).digest("hex") === asset.sha256, "Terrain mismatch " + id);
        }
        assert(ids.has(entry.viewer.featuredTile), "Missing terrain on the example tile");
      }
      const viewer = new URL(entry.viewer.url);
      const catalogue = new URL(entry.viewer.catalogue);
      assert(typeof entry.viewer.name === "string" && entry.viewer.name && viewer.protocol === "https:"
        && !viewer.username && !viewer.password && !viewer.search && !viewer.hash
        && viewer.href.endsWith("/") && catalogue.href === new URL("catalogue.json", viewer).href,
      `Invalid 3D catalogue in ${path}`);
    }
    if (entry.coverageFile !== undefined) {
      assert(entry.coverageFile === "coverage.geojson", `Invalid coverage path in ${path}`);
    }
    const areas = entry.coverageFile ? await readJson(join(directory, entry.coverageFile)) : null;
    if (areas) assert(areas.type === "FeatureCollection" && Array.isArray(areas.features),
      `Invalid coverage geometry in ${path}`);
    entries.push({ ...entry, path, areas });
  }
}
assert(new Set(entries.map(({ geoid }) => geoid)).size === entries.length, "Duplicate catalog GEOID");

const output = process.argv.includes("--pages") ? "docs" : "dist";
await rm(output, { recursive: true, force: true });
await mkdir(output);
for (const name of ["index.html", "styles.css", "assets", "geo", "samples"]) {
  const path = join("site", name);
  if (await stat(path).catch((error) => { if (error.code !== "ENOENT") throw error; })) {
    await cp(path, join(output, name), { recursive: true });
  }
}
await cp("catalog", join(output, "catalog"), { recursive: true });
await writeFile(join(output, ".nojekyll"), "");
await cp("CITATION.cff", join(output, "CITATION.cff"));
await cp("CITATION.txt", join(output, "citation.txt"));
await cp("LICENSE", join(output, "license.txt"));
await cp("licenses/data-notice.txt", join(output, "data-notice.txt"));
const softwareLicenses = [["USA-LOD2", "LICENSE"],
  ...["d3-geo", "d3-scale-chromatic", "d3-color", "d3-interpolate", "d3-array", "internmap", "three", "suncalc", "fflate"].map((name) => [name, join("node_modules", name, "LICENSE")]),
  ["Proj4js", "node_modules/proj4/LICENSE.md"],
  ["wkt-parser", "node_modules/wkt-parser/LICENSE.md"],
  ["mgrs", "node_modules/mgrs/license.md"],
  ["Open Sans", "site/assets/open-sans-OFL.txt"],
  ["Roboto Condensed", "site/assets/roboto-condensed-OFL.txt"]];
const notices = await Promise.all(softwareLicenses.map(async ([name, path]) =>
  `${name}\n\n${(await readFile(path, "utf8")).trim()}`));
await writeFile(join(output, "software-notices.txt"), notices.join("\n\n---\n\n").replace(/[ \t]+$/gm, "") + "\n");
await writeFile(join(output, "catalog.json"), JSON.stringify({ schemaVersion: 1, entries }) + "\n");
const bundle = await build({
  entryPoints: ["site/explorer.js"], bundle: true, format: "esm", minify: true,
  outdir: output, splitting: true, metafile: true, entryNames: "[name]-[hash]",
  chunkNames: "assets/[name]-[hash]", legalComments: "linked",
});
const entryFile = Object.keys(bundle.metafile.outputs).find(
  (file) => bundle.metafile.outputs[file].entryPoint === "site/explorer.js",
);
assert(entryFile, "Explorer bundle entry missing");
const indexPath = join(output, "index.html");
const index = await readFile(indexPath, "utf8");
const styles = await readFile(join(output, "styles.css"));
const catalogVersion = createHash("sha256").update(await readFile(join(output, "catalog.json"))).digest("hex").slice(0, 12);
const styleVersion = createHash("sha256").update(styles).digest("hex").slice(0, 12);
await writeFile(indexPath, index
  .replace('href="./catalog.json" as="fetch"', `href="./catalog.json?v=${catalogVersion}" as="fetch"`)
  .replace("./explorer.js", `./${basename(entryFile)}`)
  .replace("./styles.css", `./styles.css?v=${styleVersion}`));
console.log(`Built ${allCounties.size} county equivalents, ${allStates.size} jurisdictions, and ${entries.length} catalog entries.`);
