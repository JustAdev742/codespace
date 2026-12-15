# Isla Santos — geographical specification

![Canonical map spec](images/isla-santos-map.png)

*Rendered from `data/world/isla-santos.map.json` by `npx tsx tools/render-map.ts`.*

## Status of the reference image

The brief names `IMG_0768.webp` ("ISLA SANTOS CITY MAP") as the canonical geography. **That
image was not attached to the development session** (it was absent from the conversation and
from the uploads folder). Rather than silently substituting a generic city, the map spec was
authored from the brief's written geography — every named district, its section (north
mountains, west waterfront, central metro, east, south industrial, south waterfront), the four
numbered interstates, the railway, the 0–5 km scale bar — and is marked
`reference.status = "missing"`. Automated tests (`src/shared/world/geo.test.ts`) encode the
brief's compass relationships so recalibration cannot silently break them.

### Calibrating to the image

1. Copy the image to `data/world/reference/IMG_0768.webp`.
2. Open the in-game map and toggle the reference overlay; set `reference.imageToWorld`
   (origin, metres per pixel from the 5 km scale bar, rotation) until the image's coastline sits
   on the rendered coastline.
3. Move coastline vertices, district seeds, roads, rail and water polygons to match. Everything
   in the game (terrain, roads, buildings, AI, map UI, server validation) regenerates from it.
4. Run `npm test` (geography assertions) and `npx tsx tools/render-map.ts`; set
   `reference.status` to `"calibrated"`.

## Coordinate system and map-to-world translation

- Units: metres. Origin: centre of Downtown Isla Santos (Plaza de los Santos).
- Axes: x → east, z → south (north is −z), y → up. Sea level y = 0.
- World bounds (including sea margin): x −8000…8000, z −8800…8400.
- Island extent ≈ 13.3 km east–west × 14.9 km north–south (≈ 150 km² of land), consistent
  with a 0–5 km scale bar spanning roughly a third of the map width.
- Map image ↔ world: `world = origin + R(rotation) · (pixel × metresPerPixel)`, stored in
  `reference.imageToWorld`.
- Elevation: Mt. Corona summit 1,352 m at (500, −5900). City floor 3–90 m, hillside estates
  80–450 m, reservoir surface 392 m.

## Districts (32)

District membership is a power diagram over `seed`/`radius` (straight borders, easy to
recalibrate by moving seeds). Special areas (parks, beaches, airport, port, wetlands, rail
yard, dam, plazas) are explicit polygons in `zones`. Each district carries an archetype,
wealth, density, street pattern and an art-direction brief (`character`) that generation,
traffic, crowds and audio all read.

| Region (brief §) | Districts |
|---|---|
| Northern mountains & highlands (3.2) | Monte Corona Range (Mt. Corona, Observatory, Corona Reservoir & Dam, Ridgeline Park), North Highlands, Palomino Valley, Vinewood Hills, Richman Estates, Northridge Suburbs |
| Northern & central residential (3.3) | Miramar Heights, Del Perro Estates, Elwood Suburbs, Cypress Heights, Eastwood (Uptown), Rockford Hills |
| Waterfront & west (3.4) | Pacifica Beach, Vespucci Beach, Del Sol Beach, Westside, Little Seoul, Lake Miramar + Miramar Park, Pacífica Boulevard |
| Central metropolitan (3.5) | Downtown Isla Santos (CBD), Pillbox District, Strawberry, Mission Row, Chamberlain Hills |
| East (3.6) | Los Santos Wetlands, Oceanview Beach, Marina District |
| South metro & industrial (3.7) | La Mesa Industrial, Banning, Rancho Vista, Davios Park |
| South waterfront & transport (3.8) | Isla Santos Port, Terminal Island, Santos Harbor, Isla Santos International Airport (ISI) |

## Transport network

- **I-1** West Santos Freeway (N–S, west side: Miramar Heights → Westside → Chamberlain Hills → I-4/airport)
- **I-2** East Santos Freeway (N–S, east side: Northridge → Elwood → Cypress Heights → La Mesa → Port)
- **I-3** Crosstown Freeway (E–W, just north of the CBD: Del Perro → Rockford Hills → Eastwood → Oceanview)
- **I-4** Harbor Freeway (E–W, south: Airport → Rancho Vista → Banning → La Mesa → Marina)
- Mountain routes SR-9 Corona Highway and SR-12 Highland Loop; Pacífica Boulevard and the
  Oceanview Coast Road along the coasts; arterials through every district; Santos Gateway
  Bridge and Port Gateway Bridge to Terminal Island.
- **Isla Santos Main Line** (double track, mixed freight/passenger): Port → La Mesa yard →
  Mission Row → Santos Union Station → Northridge → Palomino Valley → north coast.

District street grids, local roads and interchange ramps are generated from each district's
street pattern; the spec holds only the trunk network.

## Vertical slice

Downtown, Pillbox District, Little Seoul, Mission Row and Strawberry
(x −2400…1900, z −1750…2350): the first area brought to full quality.

## Naming note

Several names required by the brief (for example "Vinewood Hills", "Rockford Hills",
"Vespucci Beach", "Los Santos Wetlands", "Little Seoul", "Mission Row", "Pillbox") coincide with
place names in an existing commercial game series. They are used here because the brief
requires them, and they exist only in this data file, so they can be renamed in one edit before
any public or commercial release.
