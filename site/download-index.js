const rawRoot = "https://raw.githubusercontent.com/EnvironmentalSystemsLab/USA-LOD2/main/";
const repository = "https://github.com/EnvironmentalSystemsLab/USA-LOD2/tree/main/";
const pageSize = 40;
const layers = ["buildings", "vegetation", "terrain"];
const count = new Intl.NumberFormat("en-US");

export function downloadIndex({ get, elem, link, entries, counties, states, labels, modelLink, navigate }) {
  const stateField = get("data-state");
  const countyField = get("data-county");
  const datasetField = get("data-dataset");
  const query = get("data-query");
  const content = get("download-index").querySelector(".index-content");
  const status = get("data-status");
  let county;
  let catalogues;
  let dataset;
  let tiles = [];
  let page = 0;
  let request;
  const tracked = [...entries.values()].map(({ geoid }) => counties.get(geoid));
  tracked.sort((a, b) => a.properties.state.localeCompare(b.properties.state) || a.properties.name.localeCompare(b.properties.name));
  const participating = new Set(tracked.map(({ id }) => id.slice(0, 2)));
  stateField.replaceChildren(new Option("All states", ""), ...states.filter(({ id }) => participating.has(id))
    .map(({ id, properties }) => new Option(properties.name, id)));

  function renderPage() {
    const term = query.value.trim().replace(/,\s*|\s+/g, "_");
    const matches = term ? tiles.filter(({ id }) => id.includes(term)) : tiles;
    const start = page * pageSize;
    const rows = matches.slice(start, start + pageSize).map(({ id, files }) => {
      const row = elem("tr");
      const heading = elem("th");
      heading.scope = "row";
      if (dataset.view) {
        const view = link(id, modelLink(county, id, dataset.view === "municipal" ? "municipal" : dataset.view === "preview"));
        view.title = "Open this tile in 3D";
        heading.append(view);
      } else {
        heading.textContent = id;
      }
      row.append(heading);
      for (const layer of layers) {
        const cell = elem("td");
        const asset = files[layer];
        if (asset) {
          const label = layer === "terrain" ? "Terrain" : count.format(asset.count) + " " + (layer === "buildings" ? "buildings" : "trees");
          const file = link(label + " ↓", dataset.rawDirectory + asset.file);
          file.setAttribute("aria-label", `Download ${layer} for tile ${id}`);
          if (asset.bytes) file.title = `${count.format(Math.ceil(asset.bytes / 1024))} KiB`;
          cell.append(file);
        } else {
          cell.textContent = "—";
        }
        row.append(cell);
      }
      return row;
    });
    get("data-rows").replaceChildren(...rows);
    get("data-table-wrap").hidden = !rows.length;
    get("data-pagination").hidden = matches.length <= pageSize;
    get("data-prev").disabled = page === 0;
    get("data-next").disabled = start + pageSize >= matches.length;
    get("data-range").textContent = `${count.format(start + 1)}–${count.format(start + rows.length)} of ${count.format(matches.length)}`;
    status.textContent = !matches.length ? "No matching tiles." : `${count.format(matches.length)} downloadable tiles`;
  }

  async function loadDataset() {
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    const source = catalogues[Number(datasetField.value)];
    const directory = source.path.slice(0, source.path.lastIndexOf("/") + 1);
    dataset = { ...source, rawDirectory: rawRoot + directory };
    get("data-repo").href = repository + directory;
    get("data-table-wrap").hidden = get("data-pagination").hidden = true;
    query.value = "";
    query.disabled = true;
    status.textContent = "Loading tile catalog…";
    try {
      const response = await fetch(source.repoOnly ? rawRoot + source.path : source.path, { signal });
      if (!response.ok) throw new Error("Tile catalog request failed");
      const data = await response.json();
      const indexed = new Map();
      for (const asset of data.tiles) {
        const id = `${asset.east}_${asset.north}`;
        if (!layers.includes(asset.layer) || asset.file !== `${asset.layer}/${id}.city.jsonl.gz`) continue;
        if (!indexed.has(id)) indexed.set(id, { id, files: {} });
        indexed.get(id).files[asset.layer] = asset;
      }
      if (signal.aborted) return;
      tiles = [...indexed.values()].sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
      page = 0;
      query.disabled = false;
      renderPage();
    } catch (error) {
      if (!signal.aborted) {
        status.textContent = "The tile catalog couldn’t be loaded. Open the files on GitHub.";
        console.error(error);
      }
    }
  }

  function show(geoid, state, datasetName) {
    request?.abort();
    const requested = counties.get(geoid);
    stateField.value = requested?.id.slice(0, 2) ?? (participating.has(state) ? state : "");
    const available = tracked.filter(({ id }) => !stateField.value || id.startsWith(stateField.value));
    county = available.find(({ id }) => id === geoid) ?? available[0];
    countyField.replaceChildren(...available.map(({ id, properties }) =>
      new Option(stateField.value ? properties.name : `${properties.name}, ${properties.state}`, id)));
    countyField.value = county?.id ?? "";
    content.scrollTop = 0;
    const summary = get("data-summary");
    const packages = get("data-packages");
    const entry = entries.get(county?.id);
    summary.replaceChildren();
    packages.replaceChildren();
    get("data-tiles").hidden = true;
    if (!entry) {
      summary.append(elem("p", "No county datasets are listed for this state."));
      return;
    }
    summary.append(elem("h2", county.properties.name), elem("p", `${county.properties.state} · GEOID ${county.id} · ${labels[entry.status]}`));
    if (entry.note) summary.append(elem("p", entry.note));
    const links = elem("div", "", "detail-links");
    links.append(link("Dataset manifest", entry.path), link("County on GitHub ↗", repository + entry.path.replace(/dataset\.json$/, "")));
    packages.append(links);
    // Viewer example tiles are already listed in their datasets. Keep separate ZIP packages and releases here.
    const extra = entry.assets.filter(({ url }) => !/\/county-(completed|preview)\//.test(url));
    if (extra.length) {
      const list = elem("ul");
      for (const asset of extra) {
        const item = elem("li");
        const href = asset.url.startsWith("samples/") ? rawRoot + "site/" + asset.url : asset.url;
        item.append(link(asset.label + " ↓", href));
        list.append(item);
      }
      packages.append(list);
    }
    catalogues = entry.downloadCatalogues ?? [];
    if (!catalogues.length) {
      if (!extra.length) packages.append(elem("p", "No download files have been published."));
      return;
    }
    datasetField.replaceChildren(...catalogues.map(({ title }, index) => new Option(title, String(index))));
    const index = catalogues.findIndex(({ path }) => path.split("/").at(-2) === datasetName);
    datasetField.selectedIndex = Math.max(0, index);
    get("data-tiles").hidden = false;
    loadDataset();
  }

  stateField.addEventListener("change", () => navigate("#downloads" + (stateField.value ? "&state=" + stateField.value : "")));
  countyField.addEventListener("change", () => navigate("#downloads&county=" + countyField.value));
  datasetField.addEventListener("change", loadDataset);
  query.addEventListener("input", () => {
    page = 0;
    renderPage();
  });
  for (const [id, delta] of [["data-prev", -1], ["data-next", 1]]) {
    get(id).addEventListener("click", () => {
      page += delta;
      renderPage();
    });
  }

  return { show, close: () => request?.abort() };
}
