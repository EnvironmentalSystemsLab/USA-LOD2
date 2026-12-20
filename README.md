# USA-LOD2
US Buildings

Open LoD2 US catalogs LiDAR-derived building models by U.S. county and county equivalent, using five-character Census GEOIDs. The coverage explorer includes all 50 states, the District of Columbia, Puerto Rico, and four other U.S. territories. Downloadable study areas and work in progress are marked separately.

## Explore locally

Use Node.js 24 and Python 3.9 or newer.

```sh
npm ci
npm run dev
```

Open [the local explorer](http://127.0.0.1:5173/). Choose **U.S. coverage** to search by county name, state, or GEOID. Links like `#county=36109` open the corresponding county. The build also writes a machine-readable `catalog.json` in the website root.

### Explore Ithaca in 3D

The explorer opens on a downtown Ithaca model. Choose **Tile map** to browse 500 m cells by building count, or start from **U.S. coverage** and select Tompkins County → **Explore 3D tiles**. A link such as `#county=36109&tile=376500_4699500` opens that cell directly.

**Download building tile** and **Download vegetation tile** save the complete layers for the active cell as compressed CityJSONSeq. Hiding trees, changing the camera, and changing the model colors do not affect downloads. Vegetation is offered only where published.

The default massing view pairs monochrome buildings with green tree canopies. **Building height** colors each mesh by its vertical extent in metres, with a Turbo scale adjusted to the current tile. **Roof source** distinguishes LiDAR-fitted and inferred roofs. Shadows use an approximate surface interpolated from model bases for display only. Plan view fits the tile and focus mode hides the interface until you exit it. Light and dark themes follow your system until you choose one.

The explorer loads the selected building tile on demand and keeps the original building and vegetation downloads on the [Ithaca3d](https://es.aap.cornell.edu/Ithaca3d/) host. Select a building in the viewer or building list to inspect its roof fit and save its CityJSON feature. Ithaca3d supplies its own source attribution; the separate USA-LOD2 sample ZIP remains covered by the license in the Tompkins County manifest.

## Repository layout

```text
catalog/us/
  04-az/04013-maricopa/dataset.json
  36-ny/
    36001-albany/dataset.json
    36109-tompkins/
      dataset.json
      coverage.geojson
site/                            Coverage explorer, boundaries, and a small sample
docs/                            Generated static files served by GitHub Pages
scripts/                         Census import, catalog build, and release packager
licenses/                        Data attribution and license notice
.github/workflows/pages.yml      Static site validation
```

A state directory uses its two-digit Census code and postal abbreviation. A county directory uses the full five-digit GEOID and a readable name. Retain leading zeroes, use the GEOID as the join key, and record a boundary vintage when a county equivalent changes. Create a manifest when work starts or a verified download is available. The map can browse places with no manifest.

| Status | Meaning |
| --- | --- |
| Processing | Reconstruction is queued or running. |
| Sample | A small study area is downloadable. |
| Partial | Production downloads cover part of the planned county footprint inventory. |
| Available | The county release is published with known omissions recorded. |
| Untracked | The county has no catalog entry. |

## Releases without Git LFS

Keep the manifests, display boundaries, website, and tiny example in Git. Publish production models as immutable GitHub Release assets or HTTPS objects. Keep the point clouds and intermediate files on the processing host or in a separate data store. A production shard contains Energy Atlas `massing.json` meshes and `reconstruction.json` fit reports for one or more buffered processing batches.

The packager reads completed Spark batch folders, creates checksummed ZIP shards, and writes a release manifest. Stage a specific, completed set of batches for each immutable version:

```sh
python3 scripts/package-county.py \
  --models /path/to/energy-atlas/models/tompkins \
  --dataset catalog/us/36-ny/36109-tompkins/dataset.json \
  --version 2026-12-20-r1 \
  --output staging/36109-2026-12-20-r1 \
  --base-url https://github.com/EnvironmentalSystemsLab/USA-LOD2/releases/download/us-36109-2026-12-20-r1
```

Upload the ZIPs and the release manifest. Verify the public URLs and checksums, then copy the asset records to the county manifest and add the published extent. Use a new version for replacements. At larger scale, use the same structure on object storage, for example `us/36-ny/36109-tompkins/<version>/`. The packager defaults to 512 MiB of source files per shard and checks the [GitHub Release asset limits](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases).

Each manifest records the point-cloud work units, footprint release, horizontal CRS, known coverage gaps, and asset licenses. Heights are in metres for the current jobs. In the native massing files, each vertex is a projected XYZ triple and each face is a quintuple of three zero-based vertex indices, surface role, and plane index. Roles 0, 1, and 2 mean roof, wall, and ground. Read the `inferred` flag before counting LiDAR-fitted roofs. Batch ownership uses footprint location within the projected grid, with context beyond the batch edge used for fitting.

## Publish the index

GitHub Pages serves the generated `docs/` directory from `main`. After changing the catalog or explorer, run `npm ci` and `npm run pages`, then commit the updated files in `docs/` with the source changes. The workflow checks that the committed site matches a fresh build. The generated index, catalog, boundaries, and sample use relative URLs so they work under the repository path.

[GitHub Pages branch publishing](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site#publishing-from-a-branch)

## Sources and licenses

The repository code uses the [MIT License](LICENSE). The Ithaca sample and Overture-derived model databases use [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Keep the [data notice](licenses/data-notice.txt) with model packages and retain the underlying source attribution. [Overture attribution and licensing](https://docs.overturemaps.org/attribution/)

The map uses 2025 Census 1:20 million cartographic boundaries, supplemented by TIGERweb geometry for American Samoa, Guam, the Northern Mariana Islands, and the U.S. Virgin Islands. These display boundaries identify jurisdictions. Use authoritative analysis boundaries for clipping point clouds. [Census cartographic boundaries](https://www.census.gov/geographies/mapping-files/2025/geo/carto-boundary-file.html) · [Census TIGERweb](https://tigerweb.geo.census.gov/tigerweb/)
