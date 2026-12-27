# Reykjavík tile data — attribution and reproducibility

The tile database is offered under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
Keep this notice and the visible OpenStreetMap attribution when using or
redistributing it. The engine software remains MIT-licensed; individual live
feeds and data sources retain their own terms.

- © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
  (ODbL), Iceland extract from [Geofabrik](https://download.geofabrik.de/europe/iceland.html).
- [Overture Maps Foundation](https://overturemaps.org/), release 2026-12-16.0,
  Buildings and Base themes (ODbL); [full attribution and licenses](https://docs.overturemaps.org/attribution/).
  The clipped building records identify OpenStreetMap and Microsoft's Global
  ML Building Footprints (ODbL) as their primary sources.
- [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), read
  27 December 2026; [underlying source attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).

This archive contains processed 3D geometry, not a survey-grade 3D model.
Derived attributes, materials, vegetation and height estimates may be stylized.
Built with the Living Boston engine by Philip Anderson (MIT), original project
https://github.com/RealMithrandir/living-boston. Reykjavík city configuration by
Satish Bonthu, https://github.com/Satish-Bonthu/living-boston/tree/reykjavik/phase-1.

Reproduction: from the branch above, run `CITY=reykjavik npm run bake`
with the upstream Python dependencies and public data access. Source versions
may change in a later bake. Do not use for navigation or safety decisions.
