import test from "node:test";
import assert from "node:assert/strict";
import { Box3, Vector3 } from "three";
import { buildingViewHalfHeight } from "../site/city-viewer.js";

test("the 3D opening view frames small buildings at the edge of a tile", () => {
  const bounds = new Box3(new Vector3(247, 0, -44), new Vector3(251, 3, -35));
  assert.equal(buildingViewHalfHeight(bounds, 1.8), 12);
  assert.equal(buildingViewHalfHeight(bounds, .5), 24);
  // Moving the buildings to another part of the tile preserves their screen size.
  assert.equal(buildingViewHalfHeight(bounds.translate(new Vector3(-247, 0, 35)), 1.8), 12);
});
