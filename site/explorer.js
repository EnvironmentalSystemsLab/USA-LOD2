import { interpolateTurbo } from "d3-scale-chromatic";
import { geoAlbersUsa, geoMercator, geoPath } from "d3-geo";

const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("en-US");
const labels = { available: "Available", partial: "Partial", sample: "Sample",
  processing: "Processing", untracked: "Untracked" };
const theme = getComputedStyle(document.documentElement);
const color = (name) => theme.getPropertyValue(`--${name}`).trim();
const root = document.documentElement;
const preference = matchMedia("(prefers-color-scheme: dark)");
function applyTheme(dark) {
  root.dataset.theme = dark ? "dark" : "light";
  $("theme").setAttribute("aria-pressed", String(dark));
  $("theme").title = dark ? "Switch to light mode" : "Switch to dark mode";
  document.querySelector('meta[name="theme-color"]').content = color("paper");
}
let saved;
try { saved = localStorage.getItem("lod2-theme"); } catch {}
applyTheme(saved ? saved === "dark" : preference.matches);
for (const [name, t] of Object.entries({
  available: .39, partial: .23, sample: .1, processing: .73, "roof-fitted": .25, "roof-inferred": .78,
})) root.style.setProperty("--" + name, interpolateTurbo(t));
const stops = Array.from({ length: 65 }, (_, i) => interpolateTurbo(i / 64));
root.style.setProperty("--turbo", "linear-gradient(to right," + stops.join(",") + ")");
const mapHome = $("map-stage").parentElement;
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
  let city = null;
  let cityRequest;
  let tileRequest;
  let preview;
  let tileShapes = [];
  let hoveredTile;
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

  const featuredCounty = counties.find((county) => entries.get(county.id)?.viewer);
  const sceneMode = (enabled) => {
    $("coverage").hidden = enabled;
    $("city-panel").hidden = !enabled;
    $("model-nav").setAttribute("aria-current", String(enabled));
    $("coverage-nav").setAttribute("aria-current", String(!enabled));
    $("tooltip").hidden = true;
    const stage = $("map-stage");
    if (enabled) $("tile-map").append(stage);
    else if (stage.parentElement !== mapHome) mapHome.insertBefore(stage, mapHome.querySelector(".map-footer"));
  };
  function focusMode(active) {
    document.body.classList.toggle("focus-mode", active);
    $("expand").setAttribute("aria-pressed", String(active));
    window.scrollTo(0, 0);
  }
  function inspector(active) {
    $("inspector").hidden = !active;
    $("inspect").setAttribute("aria-expanded", String(active));
  }
  function updateTheme(dark) {
    applyTheme(dark);
    preview?.recolor();
    draw();
  }
  $("theme").addEventListener("click", () => {
    updateTheme(root.dataset.theme !== "dark");
    saved = root.dataset.theme;
    try { localStorage.setItem("lod2-theme", saved); } catch {}
  });
  preference.addEventListener("change", (event) => {
    if (!saved) updateTheme(event.matches);
  });
  $("expand").addEventListener("click", () => focusMode(!document.body.classList.contains("focus-mode")));
  $("inspect").addEventListener("click", () => inspector($("inspector").hidden));
  $("close-inspector").addEventListener("click", () => inspector(false));
  $("zoom-in").addEventListener("click", () => preview?.zoom(1.3));
  $("zoom-out").addEventListener("click", () => preview?.zoom(1 / 1.3));
  function updateMode() {
    const mode = $("mode").value;
    for (const key of ["massing", "roof", "height"]) $(key + "-key").hidden = mode !== key;
    preview?.recolor(mode);
  }
  $("mode").addEventListener("change", updateMode);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if ($("tile-picker").open) $("tile-picker").open = false;
    else if (!$("inspector").hidden) inspector(false);
    else if (document.body.classList.contains("focus-mode")) focusMode(false);
  });
  document.addEventListener("pointerdown", (event) => {
    if (!$("tile-picker").contains(event.target)) $("tile-picker").open = false;
  });
  function disposePreview() {
    inspector(false);
    if (document.body.classList.contains("focus-mode")) focusMode(false);
    preview?.dispose();
    preview = null;
    $("viewer-layout").hidden = true;
    $("viewer-key").hidden = true;
  }

  function closeCity() {
    cityRequest?.abort();
    tileRequest?.abort();
    cityRequest = tileRequest = undefined;
    disposePreview();
    city = null;
    tileShapes = [];
    hoveredTile = undefined;
    $("tile-links").replaceChildren();
    $("tile-picker").open = false;
    sceneMode(false);
    $("city-controls").hidden = true;
    $("tooltip").hidden = true;
    canvas.style.cursor = "";
  }

  async function exploreCity(requestedTile, updateHash = true) {
    const source = entries.get(selected?.id)?.viewer;
    if (!source) return;
    closeCity();
    focused = false;
    const request = new AbortController();
    cityRequest = request;
    sceneMode(true);
    window.scrollTo(0, 0);
    $("city-title").textContent = source.location ?? source.name;
    $("city-source").href = source.url;
    $("city-source").textContent = source.name + " ↗";
    $("city-status").textContent = "Loading the published tile catalogue…";
    drawMap();
    try {
      const tilesModule = await import("./city-tiles.js");
      const tiles = await tilesModule.loadCityTiles(source, request.signal);
      if (request.signal.aborted) return;
      city = { tiles, source, tilesModule, active: null };
      $("tile-max").textContent = format(tiles[0].buildings.count);
      const picker = $("city-tile");
      picker.replaceChildren(...tiles.map((tile) =>
        new Option(`${tile.id.replace("_", ", ")} · ${format(tile.buildings.count)} buildings`, tile.id)));
      $("city-controls").hidden = false;
      const tile = tiles.find((item) => item.id === (requestedTile ?? source.featuredTile)) ?? tiles[0];
      await chooseTile(tile, { updateHash });
    } catch (error) {
      if (!request.signal.aborted) {
        $("city-status").replaceChildren("The tile catalogue is unavailable. ", link("Open " + source.name, source.url));
        console.error(error);
      }
    } finally {
      if (cityRequest === request) cityRequest = undefined;
    }
  }

  async function chooseTile(tile, { updateHash = true } = {}) {
    if (!city || !tile) return;
    $("tile-picker").open = false;
    $("tooltip").hidden = true;
    hoveredTile = undefined;
    if (city.active?.id === tile.id && (tileRequest || preview)) {
      return;
    }
    tileRequest?.abort();
    disposePreview();
    const request = new AbortController();
    tileRequest = request;
    city.active = tile;
    $("city-tile").value = tile.id;
    $("tile-label").textContent = tile.id.replace("_", ", ");
    const downloads = [];
    for (const [layer, label] of [["buildings", "Download building tile"], ["vegetation", "Download vegetation tile"]]) {
      if (!tile[layer]) continue;
      const download = link("", tile[layer].url);
      download.append(elem("span", label));
      download.download = layer + "-" + tile.id + ".city.jsonl.gz";
      download.title = download.download;
      download.prepend($("download-icon").content.cloneNode(true));
      downloads.push(download);
    }
    $("tile-links").replaceChildren(...downloads);
    const counts = `${format(tile.buildings.count)} buildings`;
    const trees = tile.vegetation ? ` and ${format(tile.vegetation.count)} trees` : "";
    $("city-status").textContent = `Loading ${counts}${trees}…`;
    drawMap();
    if (updateHash) history.replaceState(null, "", `#county=${selected.id}&tile=${tile.id}`);

    try {
      const forestRequest = tile.vegetation
        ? city.tilesModule.loadVegetationTile(tile, request.signal).catch((error) => {
          if (!request.signal.aborted) console.warn("Unable to load tree tile", error);
          return null;
        })
        : null;
      const [{ previewTile }, models, forest] = await Promise.all([
        import("./city-viewer.js"), city.tilesModule.loadBuildingTile(tile, request.signal), forestRequest,
      ]);
      if (request.signal.aborted) return;
      $("viewer-layout").hidden = false;
      preview = previewTile({
        host: $("viewer-stage"), picker: $("city-building"), detail: $("building-detail"),
        reset: $("viewer-reset"), plan: $("viewer-plan"), scale: $("scale"),
        mode: $("mode").value, onPick(active) {
          $("selection-key").hidden = !active;
          inspector(active);
        },
      }, models, tile, forest, $("show-trees").checked);
      if (preview.vegetationError) console.warn("Unable to draw tree tile", preview.vegetationError);
      const treeStatus = preview.treeCount ? ` · ${format(preview.treeCount)} trees`
        : tile.vegetation && (!forest || preview.vegetationError) ? " · Trees unavailable" : "";
      $("selection-key").hidden = true;
      $("height-max").textContent = preview.heightMax + " m";
      $("tree-toggle").hidden = !preview.treeCount;
      $("viewer-key").hidden = false;
      $("city-status").textContent = `${format(preview.count)} buildings${treeStatus}`;
    } catch (error) {
      if (!request.signal.aborted) {
        $("viewer-layout").hidden = true;
        $("city-status").replaceChildren("3D unavailable. ", link("Open " + city.source.name, city.source.url));
        console.error(error);
      }
    } finally {
      if (tileRequest === request) tileRequest = undefined;
    }
  }

  function details() {
    const panel = $("details");
    panel.replaceChildren();
    $("explore-city").hidden = !entries.get(selected?.id)?.viewer;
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
    for (const { tile, path } of tileShapes) {
      const max = city.tiles[0].buildings.count;
      ctx.fillStyle = interpolateTurbo((tile.buildings.count - 1) / Math.max(1, max - 1));
      ctx.fill(path);
      ctx.strokeStyle = color("paper");
      ctx.lineWidth = 1;
      ctx.stroke(path);
    }
    for (const { tile, path } of tileShapes) {
      if (tile.id !== city?.active?.id && tile.id !== hoveredTile) continue;
      ctx.strokeStyle = color("ink");
      ctx.lineWidth = 4;
      ctx.stroke(path);
      ctx.strokeStyle = color("accent");
      ctx.lineWidth = 2;
      ctx.stroke(path);
    }
    const colors = Object.fromEntries(Object.keys(labels).map((key) => [key, color(key)]));
    const countyLine = color("county-line");
    for (const shape of mapShapes) {
      ctx.fillStyle = colors[shape.status];
      ctx.globalAlpha = shape.status === "untracked" ? 1 : .79;
      ctx.fill(shape.path);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = countyLine;
      ctx.lineWidth = .55;
      ctx.stroke(shape.path);
    }
    for (const path of outline) {
      ctx.lineWidth = .9;
      ctx.strokeStyle = color("state-line");
      ctx.stroke(path);
    }
    for (const path of extent) {
      ctx.fillStyle = color("sample");
      ctx.strokeStyle = color("sample");
      ctx.lineWidth = 1.8;
      ctx.globalAlpha = .25;
      ctx.fill(path);
      ctx.globalAlpha = 1;
      ctx.stroke(path);
    }
    for (const shape of mapShapes) {
      if (shape.county.id !== selected?.id && shape.county.id !== hovered?.id) continue;
      ctx.strokeStyle = color("accent");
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
    const padding = city ? 10 : Math.min(36, mapWidth * .065);
    const fit = [[padding, padding], [mapWidth - padding, mapHeight - padding]];
    canvas.setAttribute("aria-label", city
      ? "Ithaca3d building tile map. Use the tile list for keyboard selection."
      : "Coverage map. Use the county list for keyboard selection.");
    $("coverage-legend").hidden = !!city;
    $("map-note").textContent = city ? "Ithaca3d building tiles · 500 m grid" : "2025 Census boundaries";
    tileShapes = [];
    if (city) {
      const tiles = city.tiles.map((tile) => ({ tile, feature: rewind(tile.feature) }));
      const projection = geoMercator().fitExtent(fit, collection(tiles.map(({ feature }) => feature)));
      const path = geoPath(projection);
      tileShapes = tiles.map(({ tile, feature }) => ({
        tile, path: new Path2D(path(feature)), bounds: path.bounds(feature),
      }));
      mapShapes = [];
      outline = extent = markers = [];
      $("map-title").textContent = city.source.name + " · building coverage";
      $("map-description").textContent = "Select a tile to view or download its buildings.";
      draw();
      return;
    }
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
    const previousFocus = focused || !!city || !!cityRequest;
    closeCity();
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
    const marker = !city && !focused && markers.find(({ center }) => Math.hypot(center[0] - x, center[1] - y) <= 8);
    if (marker) return marker;
    ctx.save();
    ctx.resetTransform();
    const shape = (city ? tileShapes : mapShapes).find(({ bounds: [[x0, y0], [x1, y1]], path }) =>
      x >= x0 && x <= x1 && y >= y0 && y <= y1 && ctx.isPointInPath(path, x, y));
    ctx.restore();
    return shape;
  }

  canvas.addEventListener("pointermove", (event) => {
    const hit = locate(event);
    const county = hit?.county;
    const tile = hit?.tile;
    const tooltip = $("tooltip");
    tooltip.hidden = !hit;
    if (hit) {
      tooltip.textContent = tile ? `${tile.id.replace("_", ", ")} · ${format(tile.buildings.count)} buildings`
        : `${county.properties.name} · ${labels[statusOf(county)]}`;
      const rect = canvas.getBoundingClientRect();
      tooltip.style.left = `${Math.max(3, Math.min(event.clientX - rect.left + 12, mapWidth - tooltip.offsetWidth - 5))}px`;
      tooltip.style.top = `${Math.min(event.clientY - rect.top + 13, mapHeight - tooltip.offsetHeight - 4)}px`;
    }
    canvas.style.cursor = hit ? "pointer" : "";
    if (county?.id !== hovered?.id || tile?.id !== hoveredTile) {
      hovered = county;
      hoveredTile = tile?.id;
      draw();
    }
  });
  canvas.addEventListener("pointerleave", () => {
    $("tooltip").hidden = true;
    hovered = null;
    hoveredTile = undefined;
    draw();
  });
  canvas.addEventListener("click", (event) => {
    const hit = locate(event);
    if (hit?.tile) chooseTile(hit.tile);
    else if (hit?.county) select(hit.county, { reveal: true });
  });
  $("show-trees").addEventListener("change", (event) => {
    preview?.showTrees(event.target.checked);
  });
  $("city-tile").addEventListener("change", (event) => {
    if (city) chooseTile(city.tiles.find((tile) => tile.id === event.target.value));
  });
  for (const [id, delta] of [["prev", -1], ["next", 1]]) {
    $(id).addEventListener("click", () => {
      if (!city?.active) return;
      const index = city.tiles.indexOf(city.active);
      chooseTile(city.tiles[(index + delta + city.tiles.length) % city.tiles.length]);
    });
  }
  let lastModel;
  function showModel(county, tile) {
    if (!county) return;
    selected = county;
    history.pushState(null, "", "#explorer");
    exploreCity(tile);
  }
  $("explore-city").addEventListener("click", () => showModel(selected));
  $("model-nav").disabled = !featuredCounty;
  $("model-nav").addEventListener("click", () => {
    if ($("city-panel").hidden) showModel(lastModel?.county ?? featuredCounty, lastModel?.tile);
  });
  $("coverage-nav").addEventListener("click", () => {
    if (!$("coverage").hidden) return;
    lastModel = { county: selected, tile: city?.active?.id };
    select(selected, { reveal: true });
  });
  function clearTileLink() {
    if (selected && new URLSearchParams(location.hash.slice(1)).has("tile")) {
      history.replaceState(null, "", `#county=${selected.id}`);
    }
  }
  region.addEventListener("change", () => {
    closeCity();
    clearTileLink();
    focused = false;
    if (selected && !scoped(selected)) {
      selected = null;
      $("focus").hidden = true;
      if (location.hash.startsWith("#county=")) history.replaceState(null, "", "#coverage");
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
    closeCity();
    clearTileLink();
    focused = true;
    hovered = null;
    drawMap();
  });
  $("reset").addEventListener("click", () => {
    closeCity();
    clearTileLink();
    region.value = "";
    focused = false;
    listing();
    drawMap();
  });
  function deepLink() {
    const params = new URLSearchParams(location.hash.slice(1));
    const county = byId.get(params.get("county"));
    if (county) {
      if (Number(county.id.slice(0, 2)) >= 60) region.value = county.id.slice(0, 2);
      select(county, { updateHash: false, reveal: true });
      const tile = params.get("tile");
      if (tile) exploreCity(tile, false);
    } else if (featuredCounty && (!location.hash || location.hash === "#explorer")) {
      selected = featuredCounty;
      exploreCity(undefined, false);
    } else {
      closeCity();
      listing();
      details();
      drawMap();
    }
  }
  window.addEventListener("hashchange", deepLink);
  updateMode();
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
