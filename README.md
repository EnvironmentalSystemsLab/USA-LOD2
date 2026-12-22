# USA-LOD2
US buildings, vegetation and terrain

USA-LOD2 catalogs LiDAR-derived building models by U.S. county and county equivalent, using five-character Census GEOIDs. The coverage explorer includes all 50 states, the District of Columbia, Puerto Rico, and four other U.S. territories. Downloadable study areas and work in progress are marked separately.

**Use terms** — The [USA-LOD2 Noncommercial License](LICENSE) permits noncommercial use of original ESL materials. Commercial use requires a [separate written license](mailto:tkdogan@cornell.edu?subject=USA-LOD2%20commercial%20license). **AI and machine learning training are prohibited**, including for research. [Data and third-party exceptions](#sources-and-licenses) apply.

## Download CityJSONSeq

Open the [Downloads index](https://es.aap.cornell.edu/USA-LOD2/#downloads) to choose a state, county and dataset. Search by tile ID and download individual layers directly from GitHub.


The municipal 3D views use classified terrain on a 400 m grid. The opening tiles show water, open ground and pavement. [Albany City](https://es.aap.cornell.edu/USA-LOD2/#county=36001&tile=602800_4723200) · [City of Ithaca](https://es.aap.cornell.edu/USA-LOD2/#county=36109&tile=375600_4700400) · [Town of Ithaca](https://es.aap.cornell.edu/USA-LOD2/#county=36109&tile=374000_4703200).

[Explore Tempe in 3D](https://es.aap.cornell.edu/USA-LOD2/#county=04013&tile=413600_3699600) across 753 published 400 m cells. The opening tile shows classified ground cover, including water, open ground and pavement. [Download Maricopa County tiles](https://es.aap.cornell.edu/USA-LOD2/#downloads&county=04013&dataset=county-completed).


[Browse the Ithaca tile table](catalog/us/36-ny/36109-tompkins/ithaca/README.md) · [Buildings](catalog/us/36-ny/36109-tompkins/ithaca/buildings/) · [Vegetation](catalog/us/36-ny/36109-tompkins/ithaca/vegetation/) · [Terrain](catalog/us/36-ny/36109-tompkins/ithaca/terrain/)

All 249 compressed Ithaca files are stored here in USA-LOD2. The [machine-readable catalog](https://es.aap.cornell.edu/USA-LOD2/catalog/us/36-ny/36109-tompkins/ithaca/catalogue.json) lists a relative path, public download URL, bounds, counts, byte size and SHA-256 checksum for every layer in each of 83 cells. Unzip the gzip stream and read the first line as the CityJSON header. Each remaining line is a CityJSONFeature.

## Research citation

Research under the [USA-LOD2 project license, section 5](LICENSE) requires citing the methods manuscript.

> Dogan, T., & Chen, S. (2026). *USA-LOD2: How reliable are reconstructed roofs when LiDAR observations are missing?* [Manuscript in preparation, working title].

For reproducibility, also cite the dataset version you used. The dataset creator is Timur Dogan, Cornell University.

> Dogan, T. (2026). *USA-LOD2: Ithaca, New York — LoD2 buildings, vegetation and LiDAR terrain* (Version 2026-12-20) [Dataset]. https://es.aap.cornell.edu/USA-LOD2/

[Download citation metadata](CITATION.cff). For ODbL material this citation is a request for scholarly credit. Follow the [terms for each layer](licenses/data-notice.txt) and retain the underlying source notices.

## Explore locally

Use Node.js 24 and Python 3.9 or newer.

```sh
npm ci
npm run dev
```

Open [the local explorer](http://127.0.0.1:5173/). Search by city, county, state, or GEOID in the county directory. Clear **Tracked counties only** to include areas without a catalog entry. Links like `#county=36109` open the corresponding county. The build also writes a machine-readable `catalog.json` in the website root.

### Explore Ithaca in 3D

From the **U.S. map**, click the blue **Ithaca · 3D** marker or browse New York → Tompkins County → Ithaca. Orange markers show work in progress. Breadcrumbs take you back up the map.

The [Ithaca grid](https://es.aap.cornell.edu/USA-LOD2/#county=36109&city=Ithaca) outlines the City and Town of Ithaca and shows 628 of 639 planned 400 m cells. Color indicates building count. Click a cell to update the downloads. Double-click it or choose **Open 3D** to view the model. The same controls work with the tile list. **Tile grid** returns to the selected cell.

**Download all 3 layers** saves buildings, vegetation and terrain for the selected cell in one ZIP. Use the arrow on the button to choose a subset in the grid or 3D view. One layer downloads directly as a gzip-compressed CityJSONSeq file. Multiple layers download as a ZIP containing those files. Display settings never change the exported data.

Try the [hillside example](https://es.aap.cornell.edu/USA-LOD2/#county=36109&tile=378000_4699000). Choose **Terrain elevation** to see a Turbo scale in metres above NAVD88, adjusted to the cell. Toggle **Show terrain** in **Customize** to expose the building bases.

**Massing** pairs outlined buildings with green tree canopies. **Customize** shows tree visibility, tree transparency and building mesh wires. These settings carry over between tiles in the same session. **Building height** colors each mesh by its vertical extent in metres, with a Turbo scale adjusted to the current tile. **Roof source** distinguishes LiDAR-fitted and inferred roofs. The terrain receives shadows. With terrain hidden or unavailable, a surface interpolated from model bases receives shadows for display only. Plan view fits the tile and focus mode hides the interface until you exit it. Light and dark themes follow your system until you choose one.

In **Customize**, toggle **Show shadows** or set **Date** and **Local time**. Drag the time slider to see the sun move across the tile. The initial view uses June 21 at 4 p.m. in the city’s time zone. The date, time and shadow preference carry over between tiles. SunCalc estimates the sun direction from the tile center. Below the horizon the viewer keeps ambient lighting and hides cast shadows. A skipped daylight-saving hour has no solar position, and a repeated hour uses the earlier occurrence. Shadows are illustrative and omit surrounding tiles.

The explorer loads buildings, vegetation and terrain on demand from this repository. Select a building in the viewer or building list to inspect its roof fit and save its CityJSON feature.

### Vegetation examples

The [83 vegetation tiles](catalog/us/36-ny/36109-tompkins/ithaca/vegetation/) use USGS 3DEP NY_FingerLakes_1_2020 returns and the Gheospatial Ithaca footprints. The [curved buildings in this example](https://es.aap.cornell.edu/USA-LOD2/#county=36109&tile=377500_4699000) illustrate why the distance to a wall matters.

EnergyAtlas 936f75e7 uses a 1.5 m façade buffer. It excludes nearby returns up to the estimated 95th percentile roof height plus 0.5 m, screens around building-class returns, and checks crown support. Each 500 m cell has 45 m of context. After fitting, the publisher checks the estimated trunk center against the citywide source footprints and displayed ground faces using the same 1.5 m clearance. This removes wall artifacts that survive the height test. It can omit real trees very close to walls. A crown may still overhang a roof. These estimates are not a surveyed tree inventory.

The grid, 3D viewer and downloads all use the same local `viewer.catalogue`. Each tree uses separate geometry instances for its crown and trunk.

To reproduce the export, run EnergyAtlas `Reconstructor.Run` with its default settings on the buffered EPSG:6347 survey, passing each 500 m cell as the ownership envelope. Include every footprint intersecting the buffered region. Export one `east_north.json` per cell with `settings` (the serialized ReconstructionSettings) and `trees` (one object per peak-owned tree). Each tree records base coordinates `x,y,z`, height `h`, crown and trunk radii `r,tr`, crown return count `n` and occupied cell count `c`. With Shapely 2.1 or later and pyproj installed, supply the matching city catalog directory with its building files and one tree tile for the unit geometry templates.

```sh
python3 scripts/publish-vegetation.py trees IthacaFootprintData.geojson original \
  original/vegetation/377500_4699000.city.jsonl.gz staging/vegetation \
  --engine "EnergyAtlas 936f75e7"
```

### Terrain examples and source data

For classified terrain, choose **Ground cover** in the 3D color menu. The viewer reads EnergyAtlas’s per-triangle classes for paved ground, open ground, water, built surfaces and unknown ground. Terrain elevation remains available for both classified and unclassified tiles.

The [terrain catalog](catalog/us/36-ny/36109-tompkins/ithaca/terrain/) covers all 83 Ithaca cells. EnergyAtlas reconstructed a 3 m grid using USGS 3DEP NY_FingerLakes_1_2020 ground and water returns (classes 2 and 9) with 45 m of context around each cell. Areas without nearby support remain open. Each file contains a CityJSONSeq 2.0 `TINRelief` with triangle indices in a `CompositeSurface`.

The grid uses projected coordinates (EPSG:6347 horizontally and NAVD88 in metres vertically). The conversion from cached EPSG:26918 coordinates used an approximate datum transformation with no horizontal shift because local correction grids were unavailable. Allow for horizontal uncertainty when comparing these examples with survey data.

To regenerate the terrain, place the EnergyAtlas v1 terrain JSON files with aligned 500 m cores in one directory. Then combine the local building export and both companion exports. Run these commands from the repository root. The indexer checks source checksums and copies all three layers into the county directory.

```sh
python3 scripts/publish-terrain.py /path/to/aligned-cells staging/terrain \
  --epsg 6347 --vertical-epsg 5703 \
  --source 'USGS 3DEP NY_FingerLakes_1_2020 ground and water returns · EnergyAtlas 936f75e7'
python3 scripts/index-city.py catalog/us/36-ny/36109-tompkins \
  original/catalogue.json staging/vegetation staging/terrain
```

The separate [55-building EnergyAtlas sample](https://es.aap.cornell.edu/USA-LOD2/samples/ithaca-terrain-2026-12-20.zip) includes `massing.json`, `reconstruction.json` and `terrain.json` in the native EPSG:26918 frame. The Tompkins County manifest records its checksum and license.

### Reading roof confidence

Select **Roof confidence** to map the tile’s high, medium and low counts onto the roofs. Following Gheospatial’s `Building.RoofCertainty`, a fitted roof scores high below 0.2 m P90, medium from 0.2 m up to 0.5 m, and low at 0.5 m or above. Inferred and unscored roofs always score low. P90 is the 90th percentile of absolute vertical differences from supporting LiDAR points. This measures agreement with those points. It does not establish accuracy against an independent survey.

Select a building to see its method, return count, grid coverage, median error and P90 when published. Run `node --test` for roof, sunlight, terrain and download checks.

### Street and water context

The static Ithaca basemap is clipped from the Census Bureau’s 2025 TIGER/Line roads and area water for Tompkins County. The source URLs are in `licenses/data-notice.txt`. To regenerate it, install pyshp and Shapely and run the following command using the two downloaded archives.

```sh
python3 scripts/city-basemap.py tl_2025_36109_roads.zip tl_2025_36109_areawater.zip site/geo/ithaca.json --bounds -76.57 42.39 -76.425 42.49
```

## Repository layout

```text
catalog/us/
  04-az/04013-maricopa/dataset.json
  36-ny/
    36001-albany/dataset.json
    36109-tompkins/
      dataset.json
      coverage.geojson
      ithaca/
        README.md                Clickable table with every tile and layer
        catalogue.json           File paths, download URLs and SHA-256 checksums
        buildings/               CityJSONSeq building tiles
        vegetation/              CityJSONSeq tree tiles
        terrain/                 CityJSONSeq terrain tiles
site/                            Coverage explorer, boundaries, and native sample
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

To list a county dataset in Downloads, put its CityJSONSeq `catalogue.json` beside its `buildings/`, `vegetation/` and `terrain/` folders under the county. Set `dataset.downloadOnly` to `true` in the tile catalog to keep that dataset in the repository and out of the Pages build. The index reads the catalog and files from GitHub. Give the 3D viewer a separate catalog for any tiles you want to show on Pages.

## Releases without Git LFS

Keep the manifests, display boundaries, website, and example tiles in Git. Publish production models as immutable GitHub Release assets or HTTPS objects. Keep the point clouds and intermediate files on the processing host or in a separate data store. A production shard contains Energy Atlas `massing.json` meshes and `reconstruction.json` fit reports for one or more buffered processing batches. The packager also includes each batch’s native `terrain.json` when present and verifies its tile and face counts against the report.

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

USA-LOD2 is source-available. The [project license](LICENSE) covers the original software, documentation, interface and any independently protected original data contributions controlled by ESL. It preserves prior grants, including the [MIT release at 961856d](https://github.com/EnvironmentalSystemsLab/USA-LOD2/blob/961856d/LICENSE).

| Material | Terms |
| --- | --- |
| Original USA-LOD2 materials, including any ESL rights in the standalone terrain and vegetation compilations | [Noncommercial use only, no AI training](LICENSE). Contact [ESLAB](mailto:tkdogan@cornell.edu?subject=USA-LOD2%20commercial%20license) for a commercial license. |
| Overture-derived model databases and the Ithaca sample ZIPs | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The project restrictions do not limit ODbL rights. Retain the [data notice](licenses/data-notice.txt) and [Overture attribution](https://docs.overturemaps.org/attribution/). |
| CityJSONSeq buildings and geometry templates | See the [city catalog](catalog/us/36-ny/36109-tompkins/ithaca/catalogue.json) and [source notices](licenses/data-notice.txt). Underlying source rights remain in effect. |
| Third-party libraries and fonts | [Individual software notices](docs/software-notices.txt) |

The project license leaves independently available facts and public domain sources unrestricted. Packaging multiple layers together preserves their respective terms.

The map uses 2025 Census 1:20 million cartographic boundaries, supplemented by TIGERweb geometry for American Samoa, Guam, the Northern Mariana Islands, and the U.S. Virgin Islands. These display boundaries identify jurisdictions. Use authoritative analysis boundaries for clipping point clouds. [Census cartographic boundaries](https://www.census.gov/geographies/mapping-files/2025/geo/carto-boundary-file.html) · [Census TIGERweb](https://tigerweb.geo.census.gov/tigerweb/)
