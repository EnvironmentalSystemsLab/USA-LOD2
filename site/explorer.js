import { downloadIndex } from "./download-index.js";
import { select } from "d3-selection";
import { zoom, zoomIdentity } from "d3-zoom";
import { setMapLink } from "./map-link.js";
import { mountDownload } from "./downloads.js";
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
  "fit-high": .31, "fit-medium": .63, "fit-low": .84,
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
    load("./geo/counties.geojson"), load("./geo/states.geojson"), load($("catalog-data").href),
  ]);
  const counties = countyData.features.map(rewind).sort((a, b) =>
    a.properties.name.localeCompare(b.properties.name) || a.id.localeCompare(b.id));
  const states = stateData.features.map(rewind).sort((a, b) => a.properties.name.localeCompare(b.properties.name));
  const byId = new Map(counties.map((county) => [county.id, county]));
  const byState = new Map(states.map((state) => [state.id, state]));
  const entries = new Map(catalog.entries.map((entry) => [entry.geoid, entry]));
  const statusOf = (county) => entries.get(county.id)?.status ?? "untracked";
  const searchKeys = new Map(counties.map(({ id, properties: { name, state, code } }) =>
    [id, normalize(`${name} ${state} ${code} ${id} ${entries.get(id)?.viewer?.city ?? ""}`)]));
  const scoped = (county) => !region.value || county.id.startsWith(region.value);
  const scopeStates = (state) => !region.value || state.id === region.value;
  let selected;
  let gridMode = false;
  let contextPaths;
  let municipalOutline;
  let lastModel;
  let focused = false;
  let city = null;
  let cityRequest;
  let tileRequest;
  let downloadRequest;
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
  let gridProjection;
  let gridTransform = zoomIdentity;
  let searchPin;
  let drawPending = false;
  const gridCanvas = select(canvas);
  const maxGridZoom = 24;
  const mapZoom = zoom()
    .filter((event) => gridMode && Boolean(city) && !event.button && (!event.ctrlKey || event.type === "wheel"))
    .extent(() => [[0, 0], [mapWidth, mapHeight]])
    .scaleExtent([1, maxGridZoom])
    .clickDistance(4)
    .on("start", ({ sourceEvent }) => {
      if (sourceEvent?.type === "mousedown" || sourceEvent?.type === "touchstart") canvas.classList.add("dragging");
    })
    .on("end", () => canvas.classList.remove("dragging"))
    .on("zoom", ({ transform }) => {
      gridTransform = transform;
      if (!gridMode || !city) return;
      $("tooltip").hidden = true;
      hoveredTile = undefined;
      $("grid-zoom-in").disabled = transform.k >= maxGridZoom;
      $("grid-zoom-out").disabled = transform.k <= 1;
      if (!drawPending) {
        drawPending = true;
        requestAnimationFrame(() => {
          drawPending = false;
          draw();
        });
      }
    });
  // Keep double-click available for opening a tile in 3D.
  gridCanvas.call(mapZoom).on("dblclick.zoom", null);
  const centerMap = () => [mapWidth / 2, mapHeight / 2];
  $("grid-zoom-in").addEventListener("click", () => gridCanvas.call(mapZoom.scaleBy, 1.6));
  $("grid-zoom-out").addEventListener("click", () => gridCanvas.call(mapZoom.scaleBy, 1 / 1.6));
  function fitGrid() {
    searchPin = undefined;
    $("place-status").textContent = "";
    $("place-results").replaceChildren();
    gridCanvas.call(mapZoom.transform, zoomIdentity);
  }
  $("grid-fit").addEventListener("click", fitGrid);
  canvas.addEventListener("keydown", (event) => {
    if (!gridMode || !city) return;
    const offsets = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] };
    if (offsets[event.key]) {
      const [x, y] = offsets[event.key];
      gridCanvas.call(mapZoom.translateBy, x / gridTransform.k, y / gridTransform.k);
    } else if (["+", "=", "-"].includes(event.key)) {
      gridCanvas.call(mapZoom.scaleBy, event.key === "-" ? 1 / 1.6 : 1.6);
    } else if (event.key === "Home") {
      fitGrid();
    } else {
      return;
    }
    event.preventDefault();
  });

  function showGridControls(visible) {
    $("grid-search").hidden = $("grid-controls").hidden = !visible;
    canvas.toggleAttribute("data-interactive", visible);
    canvas.tabIndex = visible ? 0 : -1;
  }
  const streetKey = (name) => normalize(name).replace(/[^a-z0-9 ]/g, " ").trim()
    .replace(/\b(street|avenue|road|drive|lane|boulevard|court|place|way|parkway)\b/g, (suffix) => ({
      street: "st", avenue: "ave", road: "rd", drive: "dr", lane: "ln", boulevard: "blvd",
      court: "ct", place: "pl", way: "way", parkway: "pkwy",
    })[suffix]).replace(/\s+/g, " ");

  function showMapResult(point, description) {
    searchPin = point;
    $("place-results").replaceChildren();
    const [x, y] = gridProjection(point);
    const tile = tileAt(x, y)?.tile;
    if (tile) selectCell(tile);
    $("place-status").textContent = tile ? description : description + " · No published tile at this point.";
    const scale = Math.max(gridTransform.k, 5);
    const [cx, cy] = centerMap();
    gridCanvas.call(mapZoom.transform, zoomIdentity.translate(cx - x * scale, cy - y * scale).scale(scale));
  }

  $("place-search").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!gridMode || !city || !gridProjection) return;
    const query = $("place-query").value.trim();
    const results = $("place-results");
    const status = $("place-status");
    results.replaceChildren();
    searchPin = undefined;
    const cell = city.tiles.find(({ id }) => id === query);
    if (cell) {
      showMapResult([cell.location.lon, cell.location.lat], "Tile " + cell.id);
      return;
    }
    const coords = /^(-?\d+(?:\.\d+)?)[, ]+\s*(-?\d+(?:\.\d+)?)$/.exec(query);
    if (coords) {
      const lat = Number(coords[1]);
      const lon = Number(coords[2]);
      const point = [lon, lat];
      const [x, y] = gridProjection(point);
      if (Math.abs(lat) < 90 && Math.abs(lon) <= 180 && x >= -mapWidth && x <= mapWidth * 2 &&
          y >= -mapHeight && y <= mapHeight * 2) {
        showMapResult(point, `${lat.toFixed(5)}, ${lon.toFixed(5)}`);
      } else {
        status.textContent = "Those coordinates are outside this map.";
        draw();
      }
      return;
    }
    const houseNumber = /^\d+[a-z]?\s+/i.exec(query);
    const needle = streetKey(query.replace(/^\d+[a-z]?\s+/i, "").split(",")[0]);
    const streets = city.basemap?.search ?? city.basemap?.labels ?? [];
    const matches = streets.filter(([name]) => needle && streetKey(name).includes(needle))
      .sort(([a], [b]) => Number(streetKey(b) === needle) - Number(streetKey(a) === needle) || a.localeCompare(b))
      .slice(0, 8);
    const choose = ([name, point]) => showMapResult(point, name + (houseNumber ? " · Street match only" : " · Approximate street location"));
    if (matches.length === 1) {
      choose(matches[0]);
    } else if (matches.length > 1) {
      status.textContent = houseNumber ? "Choose a street. House numbers aren’t indexed." : "Choose a matching street.";
      for (const match of matches) {
        const button = elem("button", match[0]);
        button.type = "button";
        button.addEventListener("click", () => choose(match));
        results.append(button);
      }
      draw();
    } else {
      status.textContent = "No matching street. Try a street name, latitude and longitude, or tile ID.";
      draw();
    }
  });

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

  const countyDialog = $("county-sidebar");
  const feedback = $("place-feedback");
  new MutationObserver(() => {
    feedback.hidden = !$("place-status").textContent && !$("place-results").childElementCount;
  }).observe(feedback, { childList: true, subtree: true, characterData: true });
  $("show-info").addEventListener("click", () => $("site-info").showModal());
  $("show-counties").addEventListener("click", () => {
    listing();
    details();
    countyDialog.showModal();
  });

  const featuredCounty = counties.find((county) => entries.get(county.id)?.viewer);
  const sceneMode = (enabled) => {
    $("coverage").hidden = enabled;
    $("city-panel").hidden = !enabled;
    $("model-nav").setAttribute("aria-current", String(enabled));
    $("coverage-nav").setAttribute("aria-current", String(!enabled && !gridMode));
    $("grid-nav").setAttribute("aria-current", String(gridMode));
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
  function customization(active) {
    if (active) inspector(false);
    $("custom-panel").hidden = !active;
    $("customize").setAttribute("aria-expanded", String(active));
  }
  function inspector(active) {
    if (active) customization(false);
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
  $("customize").addEventListener("click", () => customization($("custom-panel").hidden));
  $("close-custom").addEventListener("click", () => customization(false));
  const date = $("sun-date");
  const time = $("sun-time");
  const slider = $("sun-slider");
  date.value = new Date().getUTCFullYear() + "-06-21";
  let sunDate = date.value;
  let sunTime = time.value;
  function syncTime() {
    slider.value = time.valueAsNumber / 60000;
    slider.setAttribute("aria-valuetext", time.value);
  }
  syncTime();
  const settings = () => ({
    shadows: $("show-shadows").checked, date: sunDate, time: sunTime,
    terrain: $("show-terrain").checked, trees: $("show-trees").checked, transparency: $("transparency").valueAsNumber, meshWires: $("mesh-wires").checked,
  });
  function customize(event) {
    if (event.target === slider) time.valueAsNumber = slider.valueAsNumber * 60000;
    if (date.value && date.validity.valid) sunDate = date.value;
    if (time.value && time.validity.valid) {
      sunTime = time.value;
      syncTime();
    }
    if (event.target === $("show-terrain") && !event.target.checked && ["elevation", "cover"].includes($("mode").value)) {
      $("mode").value = "massing";
      updateMode();
    }
    const display = settings();
    $("alpha").value = display.transparency + "%";
    $("transparency").disabled = !display.trees;
    preview?.customize(display);
  }
  date.addEventListener("blur", () => { date.value = sunDate; });
  time.addEventListener("blur", () => { time.value = sunTime; });
  $("custom-panel").addEventListener("input", customize);
  $("confidence-summary").addEventListener("click", () => {
    $("mode").value = $("mode").value === "confidence" ? "massing" : "confidence";
    updateMode();
  });
  $("zoom-in").addEventListener("click", () => preview?.zoom(1.3));
  $("zoom-out").addEventListener("click", () => preview?.zoom(1 / 1.3));
  function updateMode() {
    const mode = $("mode").value;
    $("confidence-summary").setAttribute("aria-pressed", String(mode === "confidence"));
    if (["elevation", "cover"].includes(mode) && !$("show-terrain").checked) {
      $("show-terrain").checked = true;
      preview?.customize(settings());
    }
    for (const key of ["massing", "roof", "height", "confidence", "elevation", "cover"]) $(key + "-key").hidden = mode !== key;
    preview?.recolor(mode);
  }
  $("mode").addEventListener("change", updateMode);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || $("site-info").open || countyDialog.open) return;
    const layers = document.querySelector(".layer-picker[open]");
    if (layers) {
      layers.open = false;
      layers.querySelector("summary").focus();
    } else if ($("tile-picker").open) $("tile-picker").open = false;
    else if (!$("custom-panel").hidden) customization(false);
    else if (!$("inspector").hidden) inspector(false);
    else if (document.body.classList.contains("focus-mode")) focusMode(false);
  });
  document.addEventListener("pointerdown", (event) => {
    const layers = document.querySelector(".layer-picker[open]");
    if (layers && !layers.contains(event.target)) layers.open = false;
    if (!$("tile-picker").contains(event.target)) $("tile-picker").open = false;
  });
  function disposePreview() {
    inspector(false);
    customization(false);
    $("confidence-summary").hidden = true;
    if (document.body.classList.contains("focus-mode")) focusMode(false);
    preview?.dispose();
    preview = null;
    $("viewer-layout").hidden = true;
    $("viewer-key").hidden = true;
  }

  function closeCity() {
    downloadRequest?.abort();
    cityRequest?.abort();
    tileRequest?.abort();
    cityRequest = tileRequest = undefined;
    disposePreview();
    city = null;
    tileShapes = [];
    hoveredTile = undefined;
    gridMode = false;
    showGridControls(false);
    gridCanvas.call(mapZoom.transform, zoomIdentity);
    $("place-query").value = "";
    $("place-status").textContent = "";
    $("place-results").replaceChildren();
    searchPin = gridProjection = undefined;
    contextPaths = null;
    municipalOutline = null;
    $("grid-sidebar").hidden = true;
    if (countyDialog.open) countyDialog.close();
    $("grid-key").hidden = true;
    $("tile-links").replaceChildren();
    $("grid-downloads").replaceChildren();
    $("tile-picker").open = false;
    sceneMode(false);
    $("city-controls").hidden = true;
    $("city-coordinates").hidden = $("grid-coordinates").hidden = true;
    $("tooltip").hidden = true;
    canvas.style.cursor = "";
  }

  async function exploreCity(source, requestedTile, grid, isPreview) {
    closeCity();
    focused = false;
    const request = new AbortController();
    cityRequest = request;
    gridMode = grid;
    $("grid-nav").disabled = $("model-nav").disabled = false;
    sceneMode(!grid);
    $("grid-sidebar").hidden = !grid;
    $("grid-info").hidden = true;
    $("grid-status").textContent = "Loading city tiles…";
    $("explore-city").hidden = true;
    if (grid) {
      breadcrumbs(source.city);
      $("map-title").textContent = source.location;
      $("map-description").textContent = "Loading city tiles…";
      $("coverage-legend").hidden = true;
      $("map-note").textContent = "";
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      mapShapes = outline = markers = extent = [];
    }
    window.scrollTo(0, 0);
    $("city-title").textContent = source.location ?? source.name;
    $("city-source").href = source.url;
    $("city-source").textContent = source.name + " ↗";
    $("city-status").textContent = "Loading the published tile catalogue…";
    try {
      const tilesModule = await import("./city-tiles.js");
      const [tiles, basemap, boundary] = await Promise.all([
        tilesModule.loadCityTiles(source, request.signal),
        source.basemap ? load(source.basemap).catch(() => null) : null,
        grid && source.boundary ? load(source.boundary).catch(() => null) : null,
      ]);
      if (request.signal.aborted) return;
      city = { tiles, source, tilesModule, basemap, boundary, isPreview, active: null };
      $("tile-max").textContent = format(tiles[0].buildings.count);
      const picker = $(grid ? "grid-select" : "city-tile");
      picker.replaceChildren(...tiles.map((tile) =>
        new Option(`${tile.id.replace("_", ", ")} · ${format(tile.buildings.count)} buildings`, tile.id)));
      $("city-controls").hidden = grid;
      // Older Ithaca links identify cells on the original 500 m grid.
      const previousCell = /^(-?\d+)_(-?\d+)$/.exec(requestedTile);
      const size = tiles[0].size;
      const replacement = source.previousTileSize && previousCell
        ? previousCell.slice(1).map((value) => Math.floor((Number(value) + source.previousTileSize / 2) / size) * size).join("_")
        : null;
      const tile = tiles.find((item) => item.id === requestedTile)
        ?? tiles.find((item) => item.id === replacement)
        ?? tiles.find((item) => item.id === source.featuredTile) ?? tiles[0];
      if (grid) {
        $("grid-size").textContent = `${tiles[0].size} m tiles`;
        $("grid-zoom-out").disabled = true;
        $("grid-zoom-in").disabled = false;
        showGridControls(true);
        $("grid-info").hidden = false;
        $("grid-status").textContent = "Choose a cell on the map or from the list.";
        $("grid-max").textContent = format(tiles[0].buildings.count);
        $("grid-key").hidden = false;
        selectCell(tile, false);
        drawMap();
      } else {
        await chooseTile(tile, { updateHash: false });
      }
    } catch (error) {
      if (!request.signal.aborted) {
        if (grid) $("map-description").textContent = "The tile catalogue is unavailable.";
        $(grid ? "grid-status" : "city-status").replaceChildren("The tile catalogue is unavailable. ", link("Open " + source.name, source.url));
        console.error(error);
      }
    } finally {
      if (cityRequest === request) cityRequest = undefined;
    }
  }

  function tileDownloads(host, tile) {
    downloadRequest?.abort();
    downloadRequest = new AbortController();
    mountDownload($(host), tile, downloadRequest.signal);
  }

  function selectCell(tile, update = true) {
    city.active = tile;
    $("grid-select").value = tile.id;
    $("cell-counts").textContent = format(tile.buildings.count) + " buildings" +
      (tile.vegetation ? " · " + format(tile.vegetation.count) + " trees" : "");
    if (tile.terrain) $("cell-counts").append(" · Terrain");
    setMapLink($("grid-coordinates"), tile.location, "Tile center");
    tileDownloads("grid-downloads", tile);
    if (update) history.replaceState(null, "", gridLink(selected, tile.id, city.isPreview));
    draw();
  }

  async function chooseTile(tile, { updateHash = true } = {}) {
    if (!city || !tile) return;
    const defaultMode = city.active ? undefined : city.source.defaultMode;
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
    setMapLink($("city-coordinates"), tile.location, "Tile center");
    tileDownloads("tile-links", tile);
    lastModel = { county: selected, tile: tile.id, isPreview: city.isPreview };
    const counts = `${format(tile.buildings.count)} buildings`;
    const trees = tile.vegetation ? ` and ${format(tile.vegetation.count)} trees` : "";
    $("city-status").textContent = `Loading ${counts}${trees}…`;
    drawMap();
    if (updateHash) history.replaceState(null, "", modelLink(selected, tile.id, city.isPreview));

    try {
      const optional = async (layer, loader) => {
        if (!tile[layer]) return null;
        try {
          return await loader(tile, request.signal);
        } catch (error) {
          if (!request.signal.aborted) console.warn("Unable to load " + layer, error);
          return null;
        }
      };
      const [{ previewTile }, models, forest, terrain] = await Promise.all([
        import("./city-viewer.js"), city.tilesModule.loadBuildingTile(tile, request.signal),
        optional("vegetation", city.tilesModule.loadVegetationTile),
        optional("terrain", city.tilesModule.loadTerrainTile),
      ]);
      if (request.signal.aborted) return;
      $("viewer-layout").hidden = false;
      preview = previewTile({
        host: $("viewer-stage"), picker: $("city-building"), detail: $("building-detail"),
        reset: $("viewer-reset"), plan: $("viewer-plan"), scale: $("scale"),
        mode: $("mode").value, display: settings(), sunStatus: $("sun-status"), onPick(active) {
          $("selection-key").hidden = !active;
          inspector(active);
        },
      }, models, tile, forest, terrain);
      const relief = preview.terrain;
      $("terrain-toggle").hidden = !relief;
      $("elevation-mode").disabled = !relief;
      $("cover-mode").disabled = !relief?.classified;
      if (defaultMode === "cover" && relief?.classified) {
        $("mode").value = "cover";
        updateMode();
      } else if ((!relief && $("mode").value === "elevation") || (!relief?.classified && $("mode").value === "cover")) {
        $("mode").value = "massing";
        updateMode();
      }
      if (relief) {
        $("elevation-min").textContent = relief.min + " m";
        $("elevation-max").textContent = relief.max + " m";
        $("terrain-info").textContent = relief.min + "–" + relief.max + " m · " +
          format(relief.faces) + " triangles";
      }
      for (const [level, count] of Object.entries(preview.confidenceCounts)) {
        $(level + "-count").textContent = format(count) + " " + level;
      }
      $("confidence-summary").hidden = false;
      if (preview.vegetationError) console.warn("Unable to draw tree tile", preview.vegetationError);
      const treeStatus = preview.treeCount ? ` · ${format(preview.treeCount)} trees`
        : tile.vegetation && (!forest || preview.vegetationError) ? " · Trees unavailable" : "";
      $("selection-key").hidden = true;
      $("height-max").textContent = preview.heightMax + " m";
      $("tree-toggle").hidden = !preview.treeCount;
      $("viewer-key").hidden = false;
      const land = relief ? " · Terrain" : tile.terrain ? " · Terrain unavailable" : "";
      $("city-status").textContent = `${format(preview.count)} buildings${treeStatus}${land}`;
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
    panel.hidden = !selected;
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
    if (entry.viewer) references.append(link("CityJSON files ↗", entry.viewer.url),
      link("Tile catalog JSON", entry.viewer.catalogue));
    if (entry.demonstrator) references.append(
      link("Explore " + entry.demonstrator.city, gridLink(county, undefined, "municipal")));
    if (entry.previewViewer) references.append(
      link("Open county preview in 3D", modelLink(county, entry.previewViewer.featuredTile, true)),
      link("County preview catalog JSON", entry.previewViewer.catalogue));
    const countyDownloads = entry.downloadCatalogues?.find(({ view }) => !view);
    if (countyDownloads) {
      const dataset = countyDownloads.path.split("/").at(-2);
      references.append(link("County downloads", "#downloads&county=" + county.id + "&dataset=" + dataset));
    }
    references.append(link("Dataset manifest", entry.path));
    if (entry.license) references.append(link(entry.license, "./data-notice.txt"));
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
      const source = entries.get(county.id)?.viewer;
      if (source) title.append(elem("span", source.city + " · 3D tiles", "city-link"));
      button.append(title, badge(statusOf(county)));
      button.addEventListener("click", () => navigate(countyLink(county)));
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
    const view = gridMode ? gridTransform : zoomIdentity;
    ctx.save();
    ctx.translate(view.x, view.y);
    ctx.scale(view.k, view.k);
    if (contextPaths) {
      ctx.fillStyle = color("untracked");
      ctx.fill(contextPaths.water);
      ctx.strokeStyle = color("subtle");
      ctx.globalAlpha = .32;
      ctx.lineWidth = gridMode ? 1 / view.k : .45;
      ctx.stroke(contextPaths.roads);
      ctx.globalAlpha = .55;
      ctx.lineWidth = gridMode ? 2 / view.k : .8;
      ctx.stroke(contextPaths.major);
      ctx.globalAlpha = 1;
    }
    for (const { tile, path } of tileShapes) {
      const max = city.tiles[0].buildings.count;
      ctx.fillStyle = interpolateTurbo((tile.buildings.count - 1) / Math.max(1, max - 1));
      ctx.globalAlpha = gridMode ? .34 : .73;
      ctx.fill(path);
      ctx.globalAlpha = .65;
      ctx.strokeStyle = color("subtle");
      ctx.lineWidth = .8 / view.k;
      ctx.stroke(path);
    }
    ctx.globalAlpha = 1;
    if (municipalOutline) {
      ctx.strokeStyle = color("ink");
      ctx.lineWidth = 1.5 / view.k;
      ctx.stroke(municipalOutline);
    }
    for (const { tile, path } of tileShapes) {
      if (tile.id !== city?.active?.id && tile.id !== hoveredTile) continue;
      ctx.strokeStyle = color("paper");
      ctx.lineWidth = 5 / view.k;
      ctx.stroke(path);
      ctx.strokeStyle = color(tile.id === city.active?.id ? "accent" : "ink");
      ctx.lineWidth = 3 / view.k;
      ctx.stroke(path);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
    if (gridMode && contextPaths) {
      ctx.save();
      ctx.font = "600 11px Open Sans, sans-serif";
      ctx.textAlign = "center";
      ctx.lineWidth = 3;
      ctx.strokeStyle = color("paper");
      ctx.fillStyle = color("subtle");
      ctx.globalAlpha = .9;
      const drawn = [];
      for (const [label, point] of contextPaths.labels) {
        const [x, y] = view.apply(point);
        const half = ctx.measureText(label).width / 2;
        if (x < half + 8 || x > mapWidth - half - 8 || y < 16 || y > mapHeight - 8) continue;
        if (drawn.some(([cx, cy]) => Math.abs(cx - x) < 144 && Math.abs(cy - y) < 84)) continue;
        ctx.strokeText(label, x, y);
        ctx.fillText(label, x, y);
        drawn.push([x, y]);
      }
      ctx.restore();
    }
    if (gridMode && searchPin && gridProjection) {
      const [x, y] = view.apply(gridProjection(searchPin));
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fillStyle = color("accent");
      ctx.fill();
      ctx.strokeStyle = color("paper");
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    const colors = Object.fromEntries(Object.keys(labels).map((key) => [key, color(key)]));
    const countyLine = color("county-line");
    for (const shape of mapShapes) {
      ctx.fillStyle = colors[shape.status];
      ctx.globalAlpha = focused ? .22 : shape.status === "untracked" ? 1 : .79;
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
    for (const marker of markers) {
      const [x, y] = marker.center;
      const source = entries.get(marker.county.id)?.viewer;
      const current = marker.county.id === hovered?.id;
      ctx.beginPath();
      ctx.arc(x, y, (source ? 8 : 5) + (current ? 2 : 0), 0, 2 * Math.PI);
      ctx.strokeStyle = color("paper");
      ctx.lineWidth = 2;
      ctx.fillStyle = source ? color("accent") : colors[marker.status];
      ctx.fill();
      ctx.stroke();
      if (!source) continue;
      const label = source.city + " · 3D";
      ctx.font = "600 12px Open Sans, sans-serif";
      const width = Math.ceil(ctx.measureText(label).width) + 18;
      const left = Math.max(3, Math.min(x - width / 2, mapWidth - width - 3));
      const top = y + 40 < mapHeight ? y + 12 : y - 37;
      marker.labelBox = [left, top, width, 25];
      ctx.fillStyle = color("ink");
      ctx.beginPath();
      ctx.roundRect(left, top, width, 25, 6);
      ctx.fill();
      ctx.fillStyle = color("paper");
      ctx.fillText(label, left + 9, top + 17);
    }
  }

  function drawMap() {
    if (gridMode && !city) return;
    const stage = $("map-stage");
    mapWidth = stage.clientWidth;
    mapHeight = stage.clientHeight;
    if (!mapWidth || !mapHeight) return;
    ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(mapWidth * ratio);
    canvas.height = Math.round(mapHeight * ratio);
    const padding = city ? (gridMode ? 22 : 10) : Math.min(36, mapWidth * .065);
    const fit = [[padding, padding], [mapWidth - padding, mapHeight - padding]];
    canvas.setAttribute("aria-label", city
      ? gridMode ? "Tile map. Arrow keys pan, plus and minus zoom, Home fits all tiles." : "City building tile map."
      : "Coverage map. Use the county list for keyboard selection.");
    $("coverage-legend").hidden = !!city;
    $("map-note").textContent = city ? (city.basemap ? "Streets & water · U.S. Census 2025" : `${city.tiles[0].size} m grid`) : "2025 Census boundaries";
    tileShapes = [];
    contextPaths = null;
    municipalOutline = null;
    if (city) {
      const tiles = city.tiles.map((tile) => ({ tile, feature: rewind(tile.feature) }));
      const projection = geoMercator().fitExtent(fit, collection(tiles.map(({ feature }) => feature)));
      if (gridMode) {
        gridProjection = projection;
        mapZoom.translateExtent([[-mapWidth, -mapHeight], [mapWidth * 2, mapHeight * 2]]);
      }
      const path = geoPath(projection);
      if (city.boundary?.features?.length) {
        municipalOutline = new Path2D(path(collection(city.boundary.features.map(rewind))) ?? "");
        $("map-note").textContent += " · Municipal boundaries outlined";
      }
      if (city.basemap) {
        contextPaths = Object.fromEntries(["water", "roads", "major"].map(
          (key) => [key, new Path2D(path(city.basemap[key]) ?? "")]));
        contextPaths.labels = (city.basemap.labels ?? []).map(([name, point]) => [name, projection(point)]);
      }
      tileShapes = tiles.map(({ tile, feature }) => ({
        tile, path: new Path2D(path(feature)), bounds: path.bounds(feature),
      }));
      mapShapes = [];
      outline = extent = markers = [];
      $("map-title").textContent = city.source.location + " · " + city.tiles.length + " tiles";
      $("map-description").textContent = gridMode ? "Drag to pan. Scroll or pinch to zoom. Double-click a tile to open 3D." : "Select a tile to open it in 3D.";
      draw();
      return;
    }
    const selectedEntry = entries.get(selected?.id);
    const regions = states.filter(scopeStates);
    const nationwide = !region.value && !focused;
    const coverage = focused && selectedEntry?.areas ? selectedEntry.areas.features.map(rewind) : [];
    const viewport = focused ? collection([selected]) : collection(regions);
    const projection = (nationwide ? geoAlbersUsa() : geoMercator()).fitExtent(fit, viewport);
    const project = geoPath(projection).pointRadius(4);
    mapShapes = [];
    markers = [];
    for (const county of (focused ? [selected] : counties.filter(scoped))) {
      const geometry = project(county);
      if (!geometry) continue;
      const shape = { county, path: new Path2D(geometry), bounds: project.bounds(county), status: statusOf(county) };
      mapShapes.push(shape);
      const viewer = entries.get(county.id)?.viewer;
      const center = viewer?.center ? projection(viewer.center) : project.centroid(county);
      if ((!focused || viewer) && shape.status !== "untracked" && center?.every(Number.isFinite)) {
        markers.push({ ...shape, center, marker: true });
      }
    }
    outline = nationwide || !focused ? regions.map(project).filter(Boolean).map((value) => new Path2D(value)) : [];
    extent = coverage.map(project).filter(Boolean).map((value) => new Path2D(value));
    $("map-title").textContent = focused ? selected.properties.name
      : nationwide ? "United States" : byState.get(region.value)?.properties.name;
    $("map-description").textContent = nationwide ? "Choose a state to see counties. Markers link directly to data and processing status."
      : !focused ? "Select a county to see its cities and coverage."
      : selectedEntry?.viewer ? "Choose the city marker to browse " + selectedEntry.viewer.city + " tiles."
      : selectedEntry?.status === "processing" ? "Reconstruction is underway. No tiles are published yet."
      : selectedEntry ? "See county details for available data." : "No data is listed for this county.";
    draw();
  }

  function tileAt(x, y) {
    ctx.save();
    ctx.resetTransform();
    const shape = tileShapes.find(({ bounds: [[x0, y0], [x1, y1]], path }) =>
      x >= x0 && x <= x1 && y >= y0 && y <= y1 && ctx.isPointInPath(path, x, y));
    ctx.restore();
    return shape;
  }

  function locate(event) {
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    if (city) return tileAt(...(gridMode ? gridTransform : zoomIdentity).invert([x, y]));
    const distance = ({ center }) => Math.hypot(center[0] - x, center[1] - y);
    const marker = (markers.filter((item) => distance(item) <= 10).sort((a, b) => distance(a) - distance(b))[0]
      ?? markers.find(({ labelBox }) => {
        if (!labelBox) return false;
        const [left, top, width, height] = labelBox;
        return x >= left && x <= left + width && y >= top && y <= top + height;
      }));
    if (marker) return marker;
    ctx.save();
    ctx.resetTransform();
    const shape = mapShapes.find(({ bounds: [[x0, y0], [x1, y1]], path }) =>
      x >= x0 && x <= x1 && y >= y0 && y <= y1 && ctx.isPointInPath(path, x, y));
    ctx.restore();
    return shape;
  }

  canvas.addEventListener("pointermove", (event) => {
    if (canvas.classList.contains("dragging")) return;
    const hit = locate(event);
    const county = hit?.county;
    const tile = hit?.tile;
    const tooltip = $("tooltip");
    tooltip.hidden = !hit;
    if (hit) {
      tooltip.textContent = tile ? `${tile.id.replace("_", ", ")} · ${format(tile.buildings.count)} buildings`
        : hit.marker && entries.get(county.id)?.viewer ? "Browse " + entries.get(county.id).viewer.city + " tiles"
        : !region.value && !hit.marker ? county.properties.state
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
    if (hit?.tile) {
      if (gridMode) selectCell(hit.tile);
      else chooseTile(hit.tile);
    } else if (hit?.county) {
      const county = hit.county;
      if ((hit.marker || focused) && entries.get(county.id)?.viewer) navigate(gridLink(county));
      else if (hit.marker || region.value) navigate(countyLink(county));
      else navigate(stateLink(county.id.slice(0, 2)));
    }
  });
  canvas.addEventListener("dblclick", (event) => {
    if (!gridMode) return;
    const tile = locate(event)?.tile;
    if (tile) openModel(selected, tile.id, city.isPreview);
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
  const stateLink = (id) => "#state=" + id;
  const countyLink = (county) => "#county=" + county.id;
  const viewerFor = (county, isPreview) => {
    const entry = entries.get(county?.id);
    return isPreview === "municipal" ? entry?.demonstrator : isPreview ? entry?.previewViewer : entry?.viewer;
  };
  const previewParam = (isPreview) => isPreview === "municipal" ? "&demo=1" : isPreview ? "&preview=1" : "";
  const gridLink = (county, id, isPreview = false) => countyLink(county) + "&city=" +
    encodeURIComponent(viewerFor(county, isPreview).city) + (id ? "&cell=" + id : "") + previewParam(isPreview);
  const modelLink = (county, id, isPreview) =>
    countyLink(county) + "&tile=" + encodeURIComponent(id) + previewParam(isPreview);
  function breadcrumbs(cityName) {
    const crumbs = $("crumbs");
    crumbs.replaceChildren();
    if (!region.value) return;
    const levels = [["United States", "#coverage"], [byState.get(region.value).properties.name, stateLink(region.value)]];
    if (selected) levels.push([selected.properties.name, countyLink(selected)]);
    if (cityName) levels.push([cityName]);
    const [current] = levels.pop();
    for (const [label, href] of levels) crumbs.append(link(label, href));
    crumbs.append(elem("span", current));
  }
  function navigate(hash) {
    if (hash !== location.hash) history.pushState(null, "", hash);
    deepLink();
    window.scrollTo(0, 0);
  }
  function openModel(county, id, isPreview = selected === county && city?.isPreview) {
    if (!county) return;
    const target = id ?? viewerFor(county, isPreview).featuredTile;
    navigate(target ? modelLink(county, target, isPreview) : gridLink(county, undefined, isPreview));
  }
  $("grid-select").addEventListener("change", (event) => {
    selectCell(city.tiles.find((tile) => tile.id === event.target.value));
  });
  $("grid-open").addEventListener("click", () => openModel(selected, city.active.id));
  $("grid-nav").disabled = !featuredCounty;
  $("grid-nav").addEventListener("click", () => {
    if (gridMode) return;
    const county = entries.get(selected?.id)?.viewer ? selected : lastModel?.county ?? featuredCounty;
    const recent = lastModel?.county === county ? lastModel : undefined;
    navigate(gridLink(county, city?.active?.id ?? recent?.tile, city?.isPreview ?? recent?.isPreview));
  });
  $("explore-city").addEventListener("click", () => navigate(gridLink(selected ?? featuredCounty)));
  $("model-nav").disabled = !featuredCounty;
  $("model-nav").addEventListener("click", () => {
    if (!$("city-panel").hidden) return;
    if (gridMode && city?.active) openModel(selected, city.active.id);
    else if (entries.get(selected?.id)?.viewer) openModel(selected);
    else openModel(lastModel?.county ?? featuredCounty, lastModel?.tile, lastModel?.isPreview);
  });
  $("coverage-nav").addEventListener("click", () => navigate("#coverage"));
  region.addEventListener("change", () => {
    const directoryOpen = countyDialog.open;
    navigate(region.value ? stateLink(region.value) : "#coverage");
    if (directoryOpen) {
      countyDialog.showModal();
      region.focus();
    }
  });
  tracked.addEventListener("change", listing);
  search.addEventListener("input", listing);
  search.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      const [first] = listing();
      if (first) navigate(countyLink(first));
    }
  });
  const dataIndex = downloadIndex({ get: $, elem, link, entries, counties: byId, states, labels, modelLink, navigate });
  $("data-nav").addEventListener("click", () => navigate("#downloads" + (selected ? "&county=" + selected.id : "")));
  function deepLink() {
    const params = new URLSearchParams(location.hash.slice(1));
    selected = byId.get(params.get("county"));
    region.value = selected?.id.slice(0, 2) ?? (byState.has(params.get("state")) ? params.get("state") : "");
    const isPreview = params.get("demo") === "1" && viewerFor(selected, "municipal") ? "municipal"
      : params.get("preview") === "1" && !!viewerFor(selected, true);
    const viewer = viewerFor(selected, isPreview);
    hovered = null;
    const dataMode = params.has("downloads");
    $("download-index").hidden = !dataMode;
    $("data-nav").setAttribute("aria-current", String(dataMode));
    if (dataMode) {
      closeCity();
      $("coverage").hidden = true;
      $("coverage-nav").setAttribute("aria-current", "false");
      $("grid-nav").disabled = $("model-nav").disabled = !featuredCounty;
      dataIndex.show(params.get("county"), params.get("state"), params.get("dataset"));
      return;
    }
    dataIndex.close();
    if (viewer && (params.get("tile") || params.has("city"))) {
      const grid = !params.has("tile");
      exploreCity(viewer, params.get(grid ? "cell" : "tile"), grid, isPreview);
      return;
    }
    closeCity();
    focused = !!selected;
    search.value = "";
    tracked.checked = !region.value;
    const shortcut = selected ?? featuredCounty;
    const source = entries.get(shortcut?.id)?.viewer;
    $("explore-city").hidden = !source || !scoped(shortcut);
    if (source) $("explore-city").textContent = "Browse " + source.city + " tiles →";
    for (const id of ["grid-nav", "model-nav"]) {
      $(id).disabled = !featuredCounty || !!(region.value && $("explore-city").hidden);
    }
    breadcrumbs();
    listing();
    details();
    drawMap();
  }
  window.addEventListener("hashchange", () => {
    deepLink();
    window.scrollTo(0, 0);
  });
  updateMode();
  deepLink();
  new ResizeObserver(drawMap).observe($("map-stage"));
}

start().catch((error) => {
  $("load-status").hidden = false;
  $("load-status").textContent = "The coverage catalog could not be loaded. Open the published site or use the local preview server.";
  console.error(error);
});
