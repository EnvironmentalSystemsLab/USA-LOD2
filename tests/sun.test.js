import assert from "node:assert/strict";
import test from "node:test";
import { localSun } from "../site/sun.js";

const ithaca = { lon: -76.5, lat: 42.44, timeZone: "America/New_York" };
const sun = localSun(ithaca);

test("tile-local time follows daylight saving and handles gaps and repeated hours", () => {
  assert.equal(sun("2026-06-21", "16:00").ms, Date.UTC(2026, 5, 21, 20));
  assert.equal(sun("2026-12-21", "16:00").ms, Date.UTC(2026, 11, 21, 21));
  assert.equal(sun("2026-03-08", "02:30"), null);
  assert.equal(sun("2026-11-01", "01:30").ms, Date.UTC(2026, 10, 1, 5, 30));
});

test("sun moves east to west across the southern sky and sets", () => {
  const morning = sun("2026-06-21", "08:00");
  const noon = sun("2026-06-21", "13:00");
  const evening = sun("2026-06-21", "18:00");
  assert(morning.direction[0] > 0 && evening.direction[0] < 0);
  assert(noon.direction[2] > 0 && noon.elevation > 69 && noon.elevation < 73);
  assert(sun("2026-12-21", "12:00").elevation < 26);
  assert(sun("2026-06-21", "00:00").elevation < 0);
  assert(Math.abs(Math.hypot(...morning.direction) - 1) < 1e-10);
});

test("the tile north correction rotates the sun in the ground plane", () => {
  const rotated = localSun({ ...ithaca, northAngle: Math.PI / 2 });
  const [x, y, z] = sun("2026-06-21", "16:00").direction;
  const [rx, ry, rz] = rotated("2026-06-21", "16:00").direction;
  assert(Math.abs(rx + z) < 1e-10 && Math.abs(ry - y) < 1e-10 && Math.abs(rz - x) < 1e-10);
});
