import SunCalc from "suncalc";

// Resolve a civil clock reading at the tile, independent of the visitor's time zone.
// Test both offsets on clock-change days. Prefer the earlier instant in a repeated hour.
export function localSun({ lon, lat, timeZone, northAngle = 0 }) {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
    minute: "2-digit", hourCycle: "h23", timeZoneName: "short",
  });
  function clock(ms) {
    const parts = Object.fromEntries(format.formatToParts(ms).map(({ type, value }) => [type, value]));
    return {
      wall: Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute),
      zone: parts.timeZoneName,
    };
  }
  return (date, time) => {
    const wall = Date.parse(date + "T" + time + "Z");
    if (!Number.isFinite(wall)) return null;
    const day = 86400000;
    for (const sample of [wall - day, wall + day]) {
      const ms = wall - (clock(sample).wall - sample);
      const local = clock(ms);
      if (local.wall !== wall) continue;
      const { altitude, azimuth } = SunCalc.getPosition(new Date(ms), lat, lon);
      // SunCalc measures west from south. The scene uses +X east, +Y up, -Z north.
      const bearing = Math.PI + azimuth + northAngle;
      const horizontal = Math.cos(altitude);
      return {
        direction: [horizontal * Math.sin(bearing), Math.sin(altitude), -horizontal * Math.cos(bearing)],
        elevation: altitude * 180 / Math.PI, zone: local.zone, ms,
      };
    }
    return null; // No such local time in the spring daylight-saving gap.
  };
}
