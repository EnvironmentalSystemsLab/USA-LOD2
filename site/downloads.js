async function readLayer(tile, layer, signal) {
  const response = await fetch(tile[layer].url, { signal });
  if (!response.ok) throw new Error(layer);
  let bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 31 || bytes[1] !== 139) {
    // Some hosts apply HTTP content decoding to the gzip payload.
    const end = bytes.indexOf(10);
    if (end < 0 || JSON.parse(new TextDecoder().decode(bytes.subarray(0, end))).type !== "CityJSON") {
      throw new Error(layer);
    }
    const { gzipSync } = await import("fflate");
    bytes = gzipSync(bytes);
  }
  return [layer + "-" + tile.id + ".city.jsonl.gz", bytes];
}

export async function tileFile(tile, layers, signal) {
  if (!layers.length || layers.some((layer) => !tile[layer])) throw new Error("Missing layer");
  const files = await Promise.all(layers.map((layer) => readLayer(tile, layer, signal)));
  if (files.length === 1) return [files[0][0], new Blob([files[0][1]], { type: "application/gzip" })];
  const { zipSync } = await import("fflate");
  const data = zipSync(Object.fromEntries(files), {
    level: 0,
    comment: "Layer terms and sources: https://es.aap.cornell.edu/USA-LOD2/data-notice.txt\n" +
      "Research citation: https://es.aap.cornell.edu/USA-LOD2/citation.txt",
  });
  return ["USA-LOD2-" + tile.id + ".zip", new Blob([data], { type: "application/zip" })];
}

export function mountDownload(host, tile, signal) {
  const ui = document.getElementById("tile-download").content.cloneNode(true);
  const primary = ui.querySelector(".save-layers");
  const action = ui.querySelector(".save-selection");
  const menu = ui.querySelector("details");
  const error = ui.querySelector(".download-error");
  const choices = [...ui.querySelectorAll("input")].filter((input) => {
    if (tile[input.value]) return true;
    input.closest("label").remove();
    return false;
  });
  const selected = () => choices.filter((input) => input.checked).map((input) => input.value);
  let busy = false;
  function refresh() {
    const layers = selected();
    const count = layers.length;
    const label = count === 0 ? "Choose layers" : count === 1 ? "Download " + layers[0]
      : count === choices.length ? "Download all " + count + " layers" : "Download " + count + " layers";
    primary.querySelector("span").textContent = busy ? "Preparing…" : label;
    primary.disabled = action.disabled = busy || !count;
    primary.title = count > 1 ? "ZIP · " + layers.join(", ") : label;
    choices.forEach((input) => { input.disabled = busy; });
  }
  async function save() {
    if (busy || !selected().length) return;
    menu.open = false;
    error.hidden = true;
    busy = true;
    refresh();
    try {
      const [filename, blob] = await tileFile(tile, selected(), signal);
      if (signal.aborted || !primary.isConnected) return;
      const link = document.createElement("a");
      link.download = filename;
      link.href = URL.createObjectURL(blob);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch (reason) {
      if (!signal.aborted) {
        console.warn("Tile download failed", reason);
        error.textContent = "Could not load every selected layer. Retry or choose fewer layers.";
        error.hidden = false;
      }
    } finally {
      busy = false;
      refresh();
    }
  }
  primary.addEventListener("click", save);
  action.addEventListener("click", save);
  menu.addEventListener("change", () => { error.hidden = true; refresh(); });
  refresh();
  host.replaceChildren(ui);
}
