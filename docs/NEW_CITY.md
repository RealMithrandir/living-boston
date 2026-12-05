# Start a city

A city is one folder, `cities/<id>/`. The engine around it draws the place, runs the feeds and serves the page, and it does
not name any city. This guide takes you from coordinates to your own streets with live aircraft, ships and weather in an
afternoon, and then to the local feeds that make it yours.

Boston is the reference: `cities/boston/` uses every part described here. Seattle (`cities/seattle/`) is the small example,
built by following this page: 590,000 buildings, about 350 buses and trains, 50 aircraft and the ships on Puget Sound, from two
JSON files and one 25-line feed. It is an example to read, not a finished city.

## 1. Make the folder

Fork the repository, then:

```sh
npm install
npm run new-city -- seattle "Seattle" 47.6062 -122.3321 17
```

The arguments are a folder name, the city's name, the latitude and longitude of its centre, and half the width of the area
in kilometres (14 if left out; up to 60). It writes two files:

- **`city.json`**: the place. Centre, bounds, time zone, the nearest airport with its runway ends, an opening view, and words.
- **`bake.json`**: what to build the map from.

Then check what it guessed:

- **Bounds.** Widen them to take in the harbor, the airport or a neighbouring town. The centre must stay inside.
- **`bake.json` "osm".** The address of an OpenStreetMap extract that covers the place. [Geofabrik](https://download.geofabrik.de/)
  lists them by region; take the smallest one that contains your bounds.
- **`airport.geoidM`.** The geoid height at the airport, in metres. Left at 0, aircraft are drawn a few tens of metres too high or low.
- **`sea`.** `[south, west, north, east]` of the water you want ships on. Left out, the bounds are used.

Every field is described in [`shared/city.ts`](../shared/city.ts), and the server says plainly what is wrong with the file when it starts.

## 2. Bake the map

```sh
echo "CITY=seattle" >> .env      # or put CITY=seattle in front of each command
npm run bake
```

This needs [uv](https://docs.astral.sh/uv/), 1 to 2 GB of disk and about 4 GB of memory, and takes 5 to 15 minutes. It builds
buildings, terrain, water, streets, trees and street lamps from OpenStreetMap, Overture Maps and open elevation tiles, into
`web/public/city/`. Where a building's height is not recorded it is estimated from the kind of building, so towers that
OpenStreetMap and Overture have no height for come out too short. Seattle's 35 by 38 km took about ten minutes, most of it
reading the state's OpenStreetMap file.

If you already have another city's tiles there (Boston's, from `tools/get-city.sh`), the bake stops and tells you. Move them, or
set `TILES_DIR` to another folder.

Three optional files make the bake better. Add them when you want to, and bake again:

| File | What it adds |
|---|---|
| `bake.json` → `"gtfs": [addresses]` | Transit lines drawn on the map, from each agency's static GTFS zip. Vehicles then follow them. |
| `bake.json` → `"landmarks": [[regex, style, tint]]` | Materials for named buildings. Styles: wood, brick, brownstone, stone, concrete, glass, industrial, civic, structure, modern. |
| `areas.geojson` | Named neighborhoods as polygons with a `name`. They label the map and mark where streets are lit and built up. `bake.json` → `"dense"` can limit that to some of them. Without the file, the 2.5 km about the centre is one area named after the city. |

A place with an official 3D model or LiDAR can have its own recipe instead, as `cities/<id>/bake.sh`; Boston's is the example.

## 3. Run it

```sh
npm run dev          # http://localhost:5173
```

With nothing but `city.json`, these feeds are already running, because they work anywhere:

| Feed | What you see |
|---|---|
| Aircraft | Planes around the city, with routes, and runway use at your airport |
| Ships | Vessels in your sea area |
| Weather | The sky, cloud, rain and snow follow a weather model for your centre |
| Sky | Sun, Moon, planets, satellites overhead, space station passes |
| Earthquakes | Within 400 km, and large ones anywhere |
| Wildlife | iNaturalist sightings from the last two days |

History is kept in `data/`. It belongs to one city: the server refuses to start on another city's history, and tells you to set `DATA_DIR`.

## 4. Add transit

If an agency publishes GTFS-realtime vehicle positions, it needs no code. Add it to `city.json`:

```json
"transit": [
  { "id": "kcm", "name": "King County Metro",
    "vehicles": "https://s3.amazonaws.com/kcm-alerts-realtime-prod/vehiclepositions.pb",
    "gtfs": "https://metro.kingcounty.gov/GTFS/google_transit.zip" }
]
```

`vehicles` is the positions feed and `gtfs` is the agency's static GTFS zip, used for route names, colours and kinds. The feed is
named `transit-kcm`, and needs a source record of that name (next section). Put the same zip under `"gtfs"` in `bake.json` and
bake again, and trains run on their own lines. [The Mobility Database](https://mobilitydatabase.org/) lists feeds by place.

Check it against the real service before you start the server:

```sh
npm run probe -- '^transit-' 10
```

## 5. Add local feeds

Everything else that makes the place itself is a feed you write: one small file under `cities/<id>/adapters/`, picked up
automatically. [`cities/seattle/adapters/water/tide.ts`](../cities/seattle/adapters/water/tide.ts) is a whole one in 25 lines:
it reads the tide gauge on the waterfront, and the harbor in the scene rises and falls with it.

[ADAPTERS.md](ADAPTERS.md) has the contract and the rules. Three of them matter from the first day:

- **Every feed has a source record** in `cities/<id>/registry/*.json`: who publishes it, under what terms, how often, and what
  you saw when you tested it. `npm test` fails without one, and `npm run registry` writes your `DATA_SOURCES.md` from them.
- **Read the terms.** Record a source you may not use as `restricted` and move on. The default aircraft feed is for personal,
  non-commercial use, and the OpenStreetMap attribution has to stay visible.
- **Privacy is part of the design.** Nothing about a named person. No medical calls. Crime and fire only delayed and
  generalized. A feed that maps people to their homes does not belong in a living city.

A feed in your folder with the same name as an engine feed replaces it. Boston does this for the weather, with the station at
its airport in place of the model.

## 6. What the city notices

`cities/<id>/rules.ts` exports `RULES`: small functions that read across sources and say something true, such as a gale
warning that coincides with fallen-tree reports. A city without the file runs fine and notices nothing yet.
[Boston's](../cities/boston/rules.ts) is the example, and its tests are in `cities/boston/tests/`.

## 7. Words, pictures and tests

- **`city.json` → `places`, `labels`, `text`**: saved views, names on the water, the search hint, credits, and who runs it.
- **`boot.svg`**: the skyline drawn on the loading screen. Without it there is a plain horizon.
- **`static/media/`**: `poster.jpg`, `social.jpg` (1280×640, the link preview) and `preview.mp4`, shown where the 3D scene cannot run.
- **`tests/`**: what must stay true of your city. `npm test` runs the engine's tests and yours.

## 8. Put it online

[DEPLOY.md](DEPLOY.md) is the same for every city. Set `CITY` and `COMPOSE_PROJECT_NAME` (for example `living-seattle`) in the
server's `.env`. `tools/pack-city.sh` packs your tiles into one file and pins its checksum in `cities/<id>/tiles.env`; publish the
file (a GitHub release works) and put its address there as `CITY_URL`, so others can fetch your tiles without baking.

Then add your city to the list at [Living World](https://github.com/RealMithrandir/living-world).

## Staying up to date

If your fork only adds `cities/<id>/`, it never conflicts with the engine:

```sh
git remote add upstream https://github.com/RealMithrandir/living-boston
git pull upstream main
```

A fix to a worldwide feed, or a new feature in the renderer, reaches your city on that pull. Two things can ask something of you,
and both are announced in the release notes: a new version of `city.json` (the `"v"` field, checked at startup), and a change
to the tile format, which means baking again.

Fixes to the engine are welcome as pull requests. If you find you have to edit an engine file to make your city work, that is
a gap in the engine: open an issue, so the next city does not have to.

## What is not generic yet

- **Features of your own.** A city can add feeds, rules, words and pictures, but not its own server routes or panels.
- **Country-wide feeds.** Weather alerts, tide predictions and river gauges are still inside Boston's folder, written for the United States.
- **Northern temperate seasons.** Leaves and snow follow a calendar tuned on Boston. A southern city will have its seasons reversed.
- **English, and Boston's habits.** The interface is in English, temperatures in Fahrenheit, cars on the right.
- **Replayed transit.** Playback draws past vehicles on their lines using Boston's route names.
- **Some of Boston's vocabulary.** The model still has Silver Line and Amtrak as kinds of vehicle, and cards know the Green Line's branches.
