// Match Gheospatial's Building.RoofCertainty. P90 is the absolute vertical
// residual in metres at the 90th percentile of the supporting points.
export function roofConfidence({ inferred, p90Error }) {
  if (inferred !== false || !Number.isFinite(p90Error) || p90Error < 0 || p90Error >= .5) return "low";
  return p90Error < .2 ? "high" : "medium";
}
