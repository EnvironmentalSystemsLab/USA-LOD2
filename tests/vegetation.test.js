import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { loadCityTiles } from "../site/city-tiles.js";

const source = { catalogue: "catalog/us/36-ny/36109-tompkins/ithaca/catalogue.json", timeZone: "America/New_York" };
const catalog = JSON.parse(readFileSync(source.catalogue));
const root = "https://example.org/USA-LOD2/";

test("the original Ithaca layers resolve locally from the same catalog, with facade-filtered trees", async (t) => {
  const original = globalThis.document;
  globalThis.document = { baseURI: root };
  t.after(() => {
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
  });
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url.href, root + source.catalogue);
    return Response.json(catalog);
  });
  const tiles = await loadCityTiles(source);
  assert.equal(tiles.length, 83);
  for (const tile of tiles) {
    for (const layer of ["buildings", "vegetation", "terrain"]) {
      const file = layer + "/" + tile.id + ".city.jsonl.gz";
      assert.equal(tile[layer].url, new URL(file, root + source.catalogue).href);
    }
  }
  const tile = tiles.find(a => a.id === "377500_4699000");
  assert.equal(tile.buildings.count, 140);
  assert.equal(tile.vegetation.count, 2156);
  const local = tile.vegetation.url.slice(root.length);
  const lines = gunzipSync(readFileSync(local)).toString().trim().split("\n");
  assert.equal(lines.length, tile.vegetation.count + 1);
  assert.equal(catalog.layers.vegetation.settings.FacadeBuffer, 1.5);
  assert.equal(catalog.layers.vegetation.stemClearance, 1.5);
});
