import { resolve as absoluteTilePath } from "node:path";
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
const repositoryTiles = new Set();
const repositoryOnly = new Set();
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
    for (const viewer of [entry.viewer, entry.previewViewer, entry.demonstrator].filter(Boolean)) {
      const { city, center, basemap, timeZone } = viewer;
      assert(typeof timeZone === "string" && timeZone.length, `Missing viewer time zone in ${path}`);
      new Intl.DateTimeFormat("en-US", { timeZone });
      assert(city && center?.length === 2 && center.every(Number.isFinite), `Missing city or map center in ${path}`);
      if (basemap) {
        assert(/^geo\/[a-z0-9-]+\.json$/.test(basemap), `Invalid basemap in ${path}`);
        const layers = await readJson(join("site", basemap));
        assert(layers.water?.type === "MultiPolygon" && ["roads", "major"].every(
          (name) => layers[name]?.type === "MultiLineString"), `Invalid basemap layers in ${path}`);
      }
      const { catalogue, featuredTile, url } = viewer;
      assert(dirname(dirname(catalogue)) === directory && /^[a-z0-9-]+$/.test(basename(dirname(catalogue))) &&
        basename(catalogue) === "catalogue.json", "Invalid city catalog path");
      assert(url === "https://github.com/EnvironmentalSystemsLab/USA-LOD2/tree/main/" + dirname(catalogue),
        "Unexpected city data link");
      const data = await readJson(catalogue);
      const vegetation = data.layers.vegetation;
      assert(vegetation.settings.FacadeBuffer > 0 && vegetation.stemClearance === vegetation.settings.FacadeBuffer &&
        vegetation.settings.IgnoreClasses === false, "Missing vegetation filtering settings");
      const cells = new Map();
      for (const asset of data.tiles) {
        const { east, north, layer, file, count } = asset;
        const id = east + "_" + north;
        const layers = cells.get(id) ?? new Set();
        assert(["buildings", "vegetation", "terrain"].includes(layer) && !layers.has(layer) &&
          Number.isSafeInteger(east) && Number.isSafeInteger(north) && Number.isSafeInteger(count) && count >= (layer === "terrain" ? 1 : 0) &&
          file === layer + "/" + id + ".city.jsonl.gz", "Invalid layer " + file);
        layers.add(layer);
        cells.set(id, layers);
        const local = join(dirname(catalogue), file);
        const bytes = await readFile(local);
        const repositoryHosted = data.dataset.tileHosting === "github-raw";
        if (repositoryHosted) repositoryTiles.add(absoluteTilePath(dirname(local)));
        const base = repositoryHosted
          ? "https://raw.githubusercontent.com/EnvironmentalSystemsLab/USA-LOD2/main/"
          : "https://es.aap.cornell.edu/USA-LOD2/";
        assert(asset.url === base + local &&
          bytes.length === asset.bytes && bytes.length < 5_000_000 &&
          createHash("sha256").update(bytes).digest("hex") === asset.sha256, "Tile mismatch " + file);
      }
      assert(cells.has(featuredTile) && [...cells.values()].every(layers => layers.size === 3),
        "Incomplete city tile coverage in " + catalogue);
    }
    if (entry.coverageFile !== undefined) {
      assert(entry.coverageFile === "coverage.geojson", `Invalid coverage path in ${path}`);
    }
    const areas = entry.coverageFile ? await readJson(join(directory, entry.coverageFile)) : null;
    if (areas) assert(areas.type === "FeatureCollection" && Array.isArray(areas.features),
      `Invalid coverage geometry in ${path}`);
    const downloadCatalogues = [];
    for (const folder of await readdir(directory, { withFileTypes: true })) {
      if (!folder.isDirectory() || !/^[a-z0-9-]+$/.test(folder.name)) continue;
      const base = join(directory, folder.name);
      const filename = join(base, "catalogue.json");
      if (!(await stat(filename).catch(error => {
        if (error.code !== "ENOENT") throw error;
      }))) continue;
      const data = await readJson(filename);
      if (data.format !== "CityJSONSeq 2.0" || !Array.isArray(data.tiles)) continue;
      const view = entry.viewer?.catalogue === filename ? "model"
        : entry.previewViewer?.catalogue === filename ? "preview"
        : entry.demonstrator?.catalogue === filename ? "municipal" : null;
      const repoOnly = data.dataset?.downloadOnly === true;
      assert(!repoOnly || !view, "A viewer cannot use a repository-only catalog: " + filename);
      if (repoOnly) repositoryOnly.add(base);
      downloadCatalogues.push({ path: filename, title: data.dataset?.title || folder.name, view, repoOnly });
    }
    const priority = { municipal: 0, model: 1, preview: 2 };
    downloadCatalogues.sort((a, b) => (priority[a.view] ?? 2) - (priority[b.view] ?? 2));
    entries.push({ ...entry, path, areas, downloadCatalogues });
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
await cp("catalog", join(output, "catalog"), { recursive: true, filter: path => !repositoryOnly.has(path) && !repositoryTiles.has(absoluteTilePath(path)) });
// Keep previously published terrain links working after the county catalog migration.
const ithacaPath = "catalog/us/36-ny/36109-tompkins/ithaca";
const ithaca = await readJson(join(ithacaPath, "catalogue.json"));
const legacy = join(output, "samples/ithaca-terrain");
await cp(join(ithacaPath, "terrain"), join(legacy, "terrain"), { recursive: true });
const terrain = ithaca.tiles.filter(a => a.layer === "terrain").map(({ url, ...asset }) => asset);
await writeFile(join(legacy, "catalogue.json"), JSON.stringify({ ...ithaca.layers.terrain, tiles: terrain }) + "\n");
await writeFile(join(output, ".nojekyll"), "");
await cp("CITATION.cff", join(output, "CITATION.cff"));
await cp("CITATION.txt", join(output, "citation.txt"));
await cp("LICENSE", join(output, "license.txt"));
await cp("licenses/data-notice.txt", join(output, "data-notice.txt"));
const softwareLicenses = [["USA-LOD2", "LICENSE"],
  ...["d3-geo", "d3-scale-chromatic", "d3-color", "d3-interpolate", "d3-array", "d3-selection", "d3-zoom", "d3-dispatch", "d3-drag", "d3-ease", "d3-timer", "d3-transition", "internmap", "three", "suncalc", "fflate"].map((name) => [name, join("node_modules", name, "LICENSE")]),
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
