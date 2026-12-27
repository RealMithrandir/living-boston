# 64° North — Reykjavík Reimagined

An independent non-commercial creative digital city by Satish Bonthu,
built on [Living Boston](https://github.com/RealMithrandir/living-boston)
by Philip Anderson, part of [Living World](https://world.pja.fyi).

## Phase 1 — Run Reykjavík locally

From the repository root, on Linux, macOS, or Windows via WSL, with Node
22.12+ and uv installed:

```sh
npm ci
CITY=reykjavik npm run bake
CITY=reykjavik npm test
CITY=reykjavik npm run build
CITY=reykjavik npm run dev
```

Open http://localhost:5173. The bake needs internet access, several GB of
memory and disk space. It generates city-specific tiles rather than using
Boston's tiles. If the existing tiles or history belong to another city,
set TILES_DIR and DATA_DIR to separate directories or move the old data
first (do not delete it). See [the upstream guide](../../docs/NEW_CITY.md).
For an offline smoke test of the server without polling providers, use
`CITY=reykjavik DISABLE_ADAPTERS=. npm run dev`.

## Use the pre-baked Phase 1 archive

The city was successfully baked on 27 December 2026 from the Iceland OSM
extract, Overture release 2026-12-16.0, and Terrain Tiles. The optional
archive `living-reykjavik-city-8dad12b5af.tar` can be unpacked rather
than running the bake. It is a separate artifact (not checked into Git).
Use a fresh clone or a dedicated tile directory to avoid overwriting the
tiles of another city:

```sh
mkdir -p web/public
# Replace the path with the archive you downloaded.
tar -xf /path/to/living-reykjavik-city-8dad12b5af.tar -C web/public
CITY=reykjavik npm test
CITY=reykjavik npm run dev
```

The archive contains a `city/` directory, its attribution notice and the
compressed geometry. SHA-256:

```text
254b202c4ce1b70f5437f702a79fe0f1329947b9fbbb319854d5cfe5956a6b96
```

The bake processed 59,888 Overture building records (source inventory,
not a count of rendered buildings), 51,854 OSM building records before
deduplication, and a 3,800 × 3,800 terrain raster. It produced 865 near
ground tiles, 70 far ground tiles, 462 full building tiles, 462 mid-detail
building tiles, 44 far building tiles, and 560 vegetation/lighting tiles.
The complete test suite passed all 60 tests after baking, and the
production build passed. The local server served the correct city title
and tile metadata with adapters switched off. No public deployment or
GPU performance validation is implied. Headless software WebGL rendered the
downtown and Hallgrímskirkja camera views. The Church appears as a coarse
extrusion: OSM contains detailed building-part heights that the generic
bake currently ignores. The visual check also reported a resource 404;
optional overlays and fallback media are not bundled here. For the data terms see
[DATA_NOTICE.md](DATA_NOTICE.md).

## Initial extent and fidelity

The origin is 64.1466° N, 21.9426° W. The nominal 36 × 36 km extent
covers the central urban peninsula, the nearby capital area, Reykjavík
Domestic Airport and part of Esja; it does **not** cover Keflavík
International Airport. The broad aircraft query is not a guarantee of
complete coverage or display beyond the baked region.

The Places panel supplies 10 camera targets, including Hallgrímskirkja,
Harpa, Tjörnin, the Old Harbour, Sólfarið's waterfront, Perlan, Grótta,
the domestic airport and a regional overview. A saved view does not
imply an accurate bespoke landmark model. The generic bake uses real
footprints and known building heights where available, estimated heights
elsewhere, and representative procedural materials/vegetation. Material
rules are provisional until checked against the rendered geometry. The
north season preset is the engine's temperate calendar, not a calibrated
Icelandic climate model. Airport altitude uses the reference elevation;
the geoid correction is not yet calibrated.

## Data inventory

| Source | Intended use | Status |
| --- | --- | --- |
| [Geofabrik Iceland extract](https://download.geofabrik.de/europe/iceland.html) / [OpenStreetMap](https://www.openstreetmap.org/copyright) | Streets, land use, buildings, inland water | Configured for bake; ODbL attribution required |
| [Overture](https://overturemaps.org/) | Water, building footprints and attributes | Upstream worldwide bake; preserve source terms and attribution |
| [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) | Terrain elevation | Upstream worldwide bake; retain attribution |
| [OurAirports](https://ourairports.com/data/) | BIRK reference coordinates and open runways | Reference data, public domain; closed 06/24 excluded |
| [Reykjavík GIS (LUKR)](https://reykjavik.is/en/geospatial-information) | Future authoritative building geometry, height, and history | Candidate only; login and reuse terms must be checked |
| [Strætó open data](https://www.straeto.is/en/open-data) | Future bus routes and real-time positions | Static schedules publicly described; real-time approval required; not integrated |
| [Open-Meteo](https://open-meteo.com/) | Weather | Existing global adapter; coverage and conditions to be tested |
| [Icelandic Meteorological Office](https://en.vedur.is/) | Future local weather, aurora and seismic data | Candidate only; endpoints and terms to be verified |

Coordinates for saved views are approximate public map references:
[Hallgrímskirkja](https://www.latlong.net/place/hallgr-mskirkja-reykjav-k-iceland-21823.html),
[Harpa](https://musicbrainz.org/place/8447cc88-cee1-4891-aa65-c168c70ac408),
[Tjörnin](https://en.wikipedia.org/wiki/Tj%C3%B6rnin),
[Old Harbour](https://mapcarta.com/N5830610821),
[Sólfarið](https://mapcarta.com/N295480918),
[Perlan](https://mapcarta.com/26216526),
[Grótta](https://mapcarta.com/36021034).

The upstream [data licensing guide](../../DATA_LICENSES.md) distinguishes
the MIT source code from data licenses. Keep the original attribution
and OpenStreetMap credit visible. No local live feeds have been added
in this phase. Existing globally applicable feeds retain their own
terms and are not guaranteed to return data in Iceland.

## Next milestones

1. Refine terrain, materials, landmark geometry and camera compositions on a real GPU; inspect each saved view. Prioritize Hallgrímskirkja using its mapped OSM building parts (including the tower dimensions) rather than a generic extrusion.
2. Investigate LUKR data and higher-fidelity 3D models where reuse is allowed.
3. Verify local weather, transit, maritime, tide, aurora and seismic feeds.
4. Add an original cinematic Reykjavík experience and optionally
   simulation-informed wind and sound fields, explicitly distinguishing
   observation from estimation and simulation.

No public deployment is implied by this branch.
