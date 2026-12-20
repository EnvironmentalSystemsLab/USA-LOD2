import { geoAlbersUsa, geoMercator, geoPath } from "d3-geo";

const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("en-US");
const labels = { available: "Available", partial: "Partial", sample: "Sample",
  processing: "Processing", untracked: "Untracked" };
const colors = { available: "#166852", partial: "#3877a0", sample: "#6945a7",
  processing: "#a45b18", untracked: "#d8e2d9" };
const canvas = $("map");
const ctx = canvas.getContext("2d");
const region = $("state");
const search = $("query");
const tracked = $("tracked");
const format = (value) => number.format(value);
const normalize = (text) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const elem = (name, value, cssClass) => {
  const item = document.createElement(name);
  if (value) item.textContent = value;
  if (cssClass) item.className = cssClass;
  return item;
};
const collection = (features) => ({ type: "FeatureCollection", features });
const load = async (path) => {
  const response = await fetch(new URL(path, document.baseURI));
  if (!response.ok) throw new Error(`${response.status} loading ${path}`);
  return response.json();
};

function rewind(feature) {
  function ringArea(ring) {
    let area = 0;
    for (let i = 1; i < ring.length; i++) {
      const [x0, y0] = ring[i - 1];
      const [x1, y1] = ring[i];
      const dx = (x1 - x0 + 540) % 360 - 180;
      area -= dx * (y0 + y1);
    }
    return area;
  }
  function polygon(rings) {
    return rings.map((ring, i) => (ringArea(ring) > 0) === (i > 0) ? ring : ring.slice().reverse());
  }
  const geometry = feature.geometry;
  if (geometry.type === "Polygon") return { ...feature, geometry: {
    ...geometry, coordinates: polygon(geometry.coordinates) } };
  if (geometry.type === "MultiPolygon") return { ...feature, geometry: {
    ...geometry, coordinates: geometry.coordinates.map(polygon) } };
  return feature;
}

function badge(status) {
  const label = elem("span", "", "badge");
  label.append(elem("i", "", `swatch ${status}`), document.createTextNode(labels[status]));
  return label;
}

function link(text, url, cssClass) {
  const anchor = elem("a", text, cssClass);
  anchor.href = url;
  return anchor;
}

async function start() {
  const [countyData, stateData, catalog] = await Promise.all([
    load("./geo/counties.geojson"), load("./geo/states.geojson"), load("./catalog.json"),
  ]);
  const counties = countyData.features.map(rewind).sort((a, b) =>
    a.properties.name.localeCompare(b.properties.name) || a.id.localeCompare(b.id));
  const states = stateData.features.map(rewind).sort((a, b) => a.properties.name.localeCompare(b.properties.name));
  const byId = new Map(counties.map((county) => [county.id, county]));
  const byState = new Map(states.map((state) => [state.id, state]));
  const entries = new Map(catalog.entries.map((entry) => [entry.geoid, entry]));
  const statusOf = (county) => entries.get(county.id)?.status ?? "untracked";
  const searchKeys = new Map(counties.map(({ id, properties: { name, state, code } }) =>
    [id, normalize(`${name} ${state} ${code} ${id}`)]));
  const scoped = (county) => !region.value || county.id.startsWith(region.value);
  const scopeStates = (state) => !region.value || state.id === region.value;
  let selected = counties.find((county) => statusOf(county) === "sample") ?? counties.find((county) => entries.has(county.id));
  let focused = false;
  let mapShapes = [];
  let markers = [];
  let hovered = null;
  let mapWidth = 0;
  let mapHeight = 0;
  let ratio = 1;
  let outline = [];
  let extent = [];
  for (const state of states) {
    const option = elem("option", state.properties.name);
    option.value = state.id;
    region.append(option);
  }
  $("jurisdiction-count").textContent = format(counties.length);
  $("tracked-count").textContent = format(entries.size);
  $("download-count").textContent = format(catalog.entries.filter((entry) => entry.assets.length).length);
  $("load-status").hidden = true;
  $("explorer").hidden = false;

  function details() {
    const panel = $("details");
    panel.replaceChildren();
    if (!selected) {
      panel.append(elem("p", "Choose a county to see sources, progress, and downloads."));
      return;
    }
    const county = selected;
    const entry = entries.get(county.id);
    const heading = elem("div", "", "detail-head");
    heading.append(elem("h2", county.properties.name), badge(statusOf(county)));
    panel.append(heading, elem("p", `${county.properties.state} · GEOID ${county.id}`));
    if (!entry) {
      panel.append(elem("p", "This county has no catalog entry."));
      return;
    }
    if (entry.note) panel.append(elem("p", entry.note));
    const metrics = elem("dl");
    const items = [["Footprints queued", format(entry.progress.footprintsQueued)],
      ["Batches queued", format(entry.progress.batchesQueued)],
      ["Outside survey coverage", format(entry.progress.footprintsOutsideSurvey)],
      ["Model CRS", `EPSG:${entry.epsg}`]];
    if (entry.sample) items.unshift(["Fitted roofs in sample", format(entry.sample.fitted)],
      ["Inferred roofs in sample", format(entry.sample.inferred)]);
    for (const [label, value] of items) metrics.append(elem("dt", label), elem("dd", value));
    panel.append(metrics);
    for (const asset of entry.assets) {
      const size = asset.bytes >= 1048576 ? `${(asset.bytes / 1048576).toFixed(1)} MiB`
        : `${Math.ceil(asset.bytes / 1024)} KiB`;
      const download = link(`${asset.label} · ${size}`, asset.url, "download");
      if (asset.url.startsWith("samples/")) download.setAttribute("download", "");
      panel.append(download);
    }
    const references = elem("div", "", "detail-links");
    references.append(link("Dataset manifest", entry.path));
    if (entry.coverageFile) {
      references.append(link(entry.status === "sample" ? "Sample extent" : "Coverage extent",
        entry.path.replace(/dataset\.json$/, entry.coverageFile)));
    }
    panel.append(references);
  }

  function listing() {
    const terms = normalize(search.value).trim().split(/[,\s]+/).filter(Boolean);
    const matches = counties.filter((county) => scoped(county) && (!tracked.checked || entries.has(county.id))
      && terms.every((term) => searchKeys.get(county.id).includes(term)));
    const featured = terms.length ? matches : matches.sort((a, b) =>
      Number(entries.has(b.id)) - Number(entries.has(a.id)));
    const rowList = $("results");
    rowList.replaceChildren();
    for (const county of featured.slice(0, 60)) {
      const button = elem("button");
      button.type = "button";
      if (county.id === selected?.id) button.setAttribute("aria-current", "true");
      const title = elem("span");
      title.append(elem("span", county.properties.name, "result-name"),
        elem("span", `${county.properties.state} · ${county.id}`, "result-state"));
      button.append(title, badge(statusOf(county)));
      button.addEventListener("click", () => select(county));
      const row = elem("li");
      row.append(button);
      rowList.append(row);
    }
    $("result-count").textContent = !featured.length ? "No counties match. Try showing untracked counties."
      : featured.length > 60 ? `Showing 60 of ${format(featured.length)}. Refine your search.`
        : `${format(featured.length)} ${featured.length === 1 ? "match" : "matches"}`;
    return featured;
  }

  function draw() {
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, mapWidth, mapHeight);
    ctx.lineJoin = "round";
    for (const shape of mapShapes) {
      ctx.fillStyle = colors[shape.status];
      ctx.globalAlpha = shape.status === "untracked" ? 1 : .79;
      ctx.fill(shape.path);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "#f4f8f3";
      ctx.lineWidth = .55;
      ctx.stroke(shape.path);
    }
    for (const path of outline) {
      ctx.lineWidth = .9;
      ctx.strokeStyle = "#8ea99a";
      ctx.stroke(path);
    }
    for (const path of extent) {
      ctx.fillStyle = "#e9c5fd";
      ctx.strokeStyle = "#4d287e";
      ctx.lineWidth = 1.8;
      ctx.fill(path);
      ctx.stroke(path);
    }
    for (const shape of mapShapes) {
      if (shape.county.id !== selected?.id && shape.county.id !== hovered?.id) continue;
      ctx.strokeStyle = "#172f27";
      ctx.lineWidth = 1.7;
      ctx.stroke(shape.path);
    }
    if (!focused) for (const marker of markers) {
      const current = [selected?.id, hovered?.id].includes(marker.county.id);
      ctx.beginPath();
      ctx.arc(...marker.center, current ? 6.7 : 4.7, 0, 2 * Math.PI);
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = current ? 2 : 1.4;
      ctx.fillStyle = colors[marker.status];
      ctx.fill();
      ctx.stroke();
    }
  }

  function drawMap() {
    const stage = $("map-stage");
    mapWidth = stage.clientWidth;
    mapHeight = stage.clientHeight;
    if (!mapWidth || !mapHeight) return;
    ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(mapWidth * ratio);
    canvas.height = Math.round(mapHeight * ratio);
    const padding = Math.min(36, mapWidth * .065);
    const fit = [[padding, padding], [mapWidth - padding, mapHeight - padding]];
    const selectedEntry = entries.get(selected?.id);
    const regions = states.filter(scopeStates);
    const nationwide = !region.value && !focused;
    const coverage = focused && selectedEntry?.areas ? selectedEntry.areas.features.map(rewind) : [];
    const viewport = focused ? collection(coverage.length ? coverage : [selected]) : collection(regions);
    const projection = (nationwide ? geoAlbersUsa() : geoMercator()).fitExtent(fit, viewport);
    const project = geoPath(projection).pointRadius(4);
    mapShapes = [];
    markers = [];
    for (const county of (focused ? [selected] : counties.filter(scoped))) {
      const geometry = project(county);
      if (!geometry) continue;
      const shape = { county, path: new Path2D(geometry), bounds: project.bounds(county), status: statusOf(county) };
      mapShapes.push(shape);
      const center = project.centroid(county);
      if (shape.status !== "untracked" && center.every(Number.isFinite)) markers.push({ ...shape, center });
    }
    outline = nationwide || !focused ? regions.map(project).filter(Boolean).map((value) => new Path2D(value)) : [];
    extent = coverage.map(project).filter(Boolean).map((value) => new Path2D(value));
    const extentLabel = selectedEntry?.status === "sample" ? "sample extent" : "model extent";
    $("map-title").textContent = focused ? (coverage.length ? `${selected.properties.name} · ${extentLabel}`
      : selected.properties.name) : nationwide ? "United States" : byState.get(region.value)?.properties.name;
    $("map-description").textContent = nationwide ? "Select a county or use the directory. All territories are searchable."
      : focused && coverage.length ? "The outline shows the downloadable model’s study area."
        : "Select a county to see its coverage.";
    draw();
  }

  function select(county, { updateHash = true, reveal = false } = {}) {
    const previousFocus = focused;
    const showTerritory = !region.value && Number(county.id.slice(0, 2)) >= 60;
    if (showTerritory) region.value = county.id.slice(0, 2);
    selected = county;
    focused = false;
    if (reveal) {
      if (!entries.has(county.id)) tracked.checked = false;
      if (region.value && !scoped(county)) region.value = county.id.slice(0, 2);
      search.value = "";
    }
    $("focus").hidden = false;
    listing();
    details();
    if (previousFocus || reveal || showTerritory) drawMap();
    else draw();
    if (updateHash) history.pushState(null, "", `#county=${county.id}`);
  }

  function locate(event) {
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const marker = !focused && markers.find(({ center }) => Math.hypot(center[0] - x, center[1] - y) <= 8);
    if (marker) return marker.county;
    ctx.save();
    ctx.resetTransform();
    const shape = mapShapes.find(({ bounds: [[x0, y0], [x1, y1]], path }) =>
      x >= x0 && x <= x1 && y >= y0 && y <= y1 && ctx.isPointInPath(path, x, y));
    ctx.restore();
    return shape?.county;
  }

  canvas.addEventListener("pointermove", (event) => {
    const county = locate(event);
    const tooltip = $("tooltip");
    tooltip.hidden = !county;
    if (county) {
      tooltip.textContent = `${county.properties.name} · ${labels[statusOf(county)]}`;
      const rect = canvas.getBoundingClientRect();
      tooltip.style.left = `${Math.max(3, Math.min(event.clientX - rect.left + 12, mapWidth - tooltip.offsetWidth - 5))}px`;
      tooltip.style.top = `${Math.min(event.clientY - rect.top + 13, mapHeight - tooltip.offsetHeight - 4)}px`;
    }
    canvas.style.cursor = county ? "pointer" : "";
    if (county?.id !== hovered?.id) { hovered = county; draw(); }
  });
  canvas.addEventListener("pointerleave", () => {
    $("tooltip").hidden = true;
    hovered = null;
    draw();
  });
  canvas.addEventListener("click", (event) => {
    const county = locate(event);
    if (county) select(county, { reveal: true });
  });
  region.addEventListener("change", () => {
    focused = false;
    if (selected && !scoped(selected)) {
      selected = null;
      $("focus").hidden = true;
      if (location.hash.startsWith("#county=")) history.replaceState(null, "", location.pathname + location.search);
    }
    listing();
    details();
    drawMap();
  });
  tracked.addEventListener("change", listing);
  search.addEventListener("input", listing);
  search.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      const [first] = listing();
      if (first) select(first);
    }
  });
  $("focus").addEventListener("click", () => {
    if (!selected) return;
    focused = true;
    hovered = null;
    drawMap();
  });
  $("reset").addEventListener("click", () => {
    region.value = "";
    focused = false;
    listing();
    drawMap();
  });
  function deepLink() {
    const match = /^#county=(\d{5})$/.exec(location.hash);
    const county = match && byId.get(match[1]);
    if (county) {
      if (Number(county.id.slice(0, 2)) >= 60) region.value = county.id.slice(0, 2);
      select(county, { updateHash: false, reveal: true });
    }
  }
  window.addEventListener("hashchange", deepLink);
  deepLink();
  if (selected) $("focus").hidden = false;
  listing();
  details();
  new ResizeObserver(drawMap).observe($("map-stage"));
}

start().catch((error) => {
  $("load-status").hidden = false;
  $("load-status").textContent = "The coverage catalog could not be loaded. Open the published site or use the local preview server.";
  console.error(error);
});
