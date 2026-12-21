export function setMapLink(anchor, { lat, lon }, label, precision = 5) {
  const coordinates = `${lat.toFixed(precision)}, ${lon.toFixed(precision)}`;
  const maps = new URL("https://www.google.com/maps/search/");
  maps.search = new URLSearchParams({ api: "1", query: `${lat},${lon}` });
  anchor.href = maps.href;
  anchor.textContent = coordinates + " ↗";
  anchor.setAttribute("aria-label", `${label} ${coordinates}, open in Google Maps in a new tab`);
  anchor.title = "Open in Google Maps";
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  anchor.hidden = false;
}
