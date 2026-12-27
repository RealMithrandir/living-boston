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

1. Complete the real data bake and visually inspect shoreline, buildings,
   mountain terrain and each saved camera view.
2. Investigate LUKR data and higher-fidelity 3D models where reuse is allowed.
3. Verify local weather, transit, maritime, tide, aurora and seismic feeds.
4. Add an original cinematic Reykjavík experience and optionally
   simulation-informed wind and sound fields, explicitly distinguishing
   observation from estimation and simulation.

No public deployment is implied by this branch.
