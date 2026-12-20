import assert from "node:assert/strict";
import test from "node:test";
import { roofConfidence } from "../site/roof-fit.js";

test("fitted roof confidence changes at 20 cm and 50 cm", () => {
  for (const [p90Error, expected] of [[0, "high"], [.1999, "high"], [.2, "medium"], [.4999, "medium"], [.5, "low"], [2, "low"]]) {
    assert.equal(roofConfidence({ inferred: false, p90Error }), expected);
  }
});

test("inferred, unknown and unscored roofs cannot receive high confidence", () => {
  assert.equal(roofConfidence({ inferred: true, p90Error: .01 }), "low");
  assert.equal(roofConfidence({ p90Error: .01 }), "low");
  for (const p90Error of [null, undefined, NaN, -1, Infinity]) {
    assert.equal(roofConfidence({ inferred: false, p90Error }), "low");
  }
});
