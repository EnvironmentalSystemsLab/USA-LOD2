import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { unzipSync } from "fflate";
import { terrainGeometry } from "../site/city-viewer.js";
import { tileFile } from "../site/downloads.js";

const id = "378000_4699000";
const root = new URL("../catalog/us/36-ny/36109-tompkins/ithaca/", import.meta.url);

test("Ithaca terrain shares the model origin, faces up and keeps the published elevations", () => {
  const catalog = JSON.parse(readFileSync(new URL("catalogue.json", root)));
  const asset = catalog.tiles.find(({ east, north, layer }) => layer === "terrain" && east + "_" + north === id);
  const bytes = readFileSync(new URL(asset.file, root));
  const [header, ...features] = gunzipSync(bytes).toString().trim().split("\n").map(line => JSON.parse(line));
  const origin = [asset.east + 250, asset.north + 250, 200];
  const geometry = terrainGeometry({ header, features }, origin);
  assert.equal(geometry.index.count, asset.faces * 3);
  assert.equal(geometry.attributes.position.count, asset.vertices);
  assert.deepEqual(geometry.userData, { min: 182, max: 250, faces: asset.faces });
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  assert.ok(min.x >= -250 && max.x <= 250 && min.z >= -250 && max.z <= 250);
  assert.ok(Math.abs(min.y + 200 - asset.bounds[2]) < 0.001);
  assert.ok(Math.abs(max.y + 200 - asset.bounds[5]) < 0.001);
  const { normal } = geometry.attributes;
  for (const index of geometry.index.array) assert.ok(normal.getY(index) > 0);
  geometry.dispose();

  Object.values(features[0].CityObjects)[0].geometry[0].boundaries[0][0][0] = asset.vertices;
  assert.throws(() => terrainGeometry({ header, features }, origin), /Invalid terrain triangle/);
});

test("downloads preserve exactly the requested compressed layers", async () => {
  const tile = { id };
  const expected = {};
  const layers = ["buildings", "vegetation", "terrain"];
  for (const layer of layers) {
    const bytes = gzipSync(JSON.stringify({ type: "CityJSON", layer }) + "\n");
    tile[layer] = { url: "data:application/gzip;base64," + bytes.toString("base64") };
    expected[layer] = bytes;
  }
  for (const selection of [layers, ["buildings", "terrain"], ["terrain"]]) {
    const [name, blob] = await tileFile(tile, selection);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (selection.length > 1) {
      assert.ok(Buffer.from(bytes).includes("USA-LOD2/data-notice.txt"));
      assert.ok(Buffer.from(bytes).includes("USA-LOD2/citation.txt"));
    }
    const files = selection.length === 1 ? { [name]: bytes } : unzipSync(bytes);
    assert.equal(Object.keys(files).length, selection.length);
    for (const layer of selection) {
      assert.deepEqual(Buffer.from(files[layer + "-" + id + ".city.jsonl.gz"]), expected[layer]);
    }
  }
  await assert.rejects(tileFile(tile, []), /Missing layer/);
  await assert.rejects(tileFile({ id }, ["terrain"]), /Missing layer/);
});

test("classified relief keeps separate colors on adjacent faces that share ground vertices", () => {
  const header = { transform: { scale: [1, 1, 1], translate: [0, 0, 0] } };
  const relief = { type: "TINRelief", attributes: { groundCoverPerTriangle: [[1, 3]] },
    geometry: [{ type: "CompositeSurface", boundaries: [[[0, 1, 2]], [[1, 3, 2]]] }] };
  const features = [{ vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 1], [1, 1, 1]], CityObjects: { relief } }];
  const geometry = terrainGeometry({ header, features }, [0, 0, 0]);
  assert.equal(geometry.userData.classified, true);
  assert.equal(geometry.userData.faces, 2);
  assert.equal(geometry.index, null);
  const color = geometry.getAttribute("coverColor").array;
  assert.deepEqual(color.slice(0, 3), color.slice(3, 6));
  assert.deepEqual(color.slice(9, 12), color.slice(12, 15));
  assert.notDeepEqual(color.slice(0, 3), color.slice(9, 12));
  assert.equal(geometry.getAttribute("elevationColor").count, 6);
  geometry.dispose();
});
