# Chroma Gulch - Asset and licence register

Everything that ships to a player, and everything used to build and test it. If it is not on
this page it is not in the game.

## What ships

| Asset | Source | Licence | Notes |
|---|---|---|---|
| All 3D models, materials and textures: chameleons, bird gangs, Don Gallo, eggs, buggy, horses, plane, town, nests, landmarks, props, terrain, water, sky | Written for this project; generated in code at start-up (`src/client/src/render/`) | Original work, part of this repository | No downloaded meshes, textures or images. See `ART_DIRECTION.md`. |
| All sound effects, ambience, voices and music | Written for this project; synthesised in WebAudio at runtime (`src/client/src/audio/`) | Original work, part of this repository | No samples and no audio files. See `AUDIO.md`. |
| Interface, icons, map | Written for this project; DOM, CSS and canvas | Original work, part of this repository | Icons are drawn in code or are plain text. The home-screen icons (`src/client/icons/`, four PNGs) are the tab icon's egg (`src/client/favicon.svg`, drawn for this project) on dark wood, drawn by `tools/icons.mjs`. |
| Rye (display typeface), latin and latin-ext, weight 400 | `@fontsource/rye` 5.3.1 | SIL Open Font License 1.1 | Shipped as woff2/woff, unmodified. |
| Zilla Slab (text typeface), latin and latin-ext, weights 400 and 600 | `@fontsource/zilla-slab` 5.3.1 | SIL Open Font License 1.1 | Shipped as woff2/woff, unmodified. |
| three.js 0.187.0 | npm `three` | MIT | Bundled into the client script. |
| ws 8.23.2 | npm `ws` | MIT | Server only: never sent to a player. In the server's image its licence is in `node_modules/ws/LICENSE`. |

The OFL allows the fonts to be bundled and redistributed with software; it asks that the licence
travel with them and that they are not sold on their own. MIT asks the same of its notice. Every
player is sent the fonts and three.js, so the build writes the three licences, in full, to
`licenses.txt` beside the game (`tools/build.mjs`), the server sends it as text, and the title
screen links to it ("Licences", in the line at the foot). A package that starts appearing in the
client's script without an entry in that list stops the build.

## What is used to build and test, and does not ship

| Tool | Version | Licence |
|---|---|---|
| esbuild | 0.28.2 | MIT |
| ESLint | 9.39.5 | MIT |
| globals | 17.15.0 | MIT |
| @accesslint/core (the rule engine behind `npm run a11y`) | 0.21.0 | MIT |
| Playwright with Chromium (performance and browser checks; provided by the environment, not a dependency of the project) | - | Apache-2.0 |
| Node.js test runner, zlib, crypto | Node 22 | part of Node |

## Names and likenesses

Chroma Gulch, its places (Dusty Fork, Glint Hollow, Bonewash Canyon, Reedwater, the Roost), its
gangs and Don Gallo are original to this project. Nothing in the game reproduces characters,
art, music or levels from another game.

## The trailer

The trailer (`tools/trailer/`, see the README) is drawn and sounded by the game itself; the
trailer tools add the captions and camera moves. The one exception is its opening, a studio ident
(the "[jovian games]" VHS card) that the project's owner supplied for it. The ident is not in
this repository. `cut.mjs --intro` adds it when the trailer is put together. Its frame rate,
colour standard and sound level are set to match the trailer (for a 60 fps ident, every other
frame is kept), and its sound is cut to the length of its picture. Nothing else is changed.
Its static goes dark for a frame three times in half a second (at 6.0, 6.3 and 6.6 s); with
the static's own cut in and fade out, that is about four changes from light to dark in one
second, more than the three a second that WCAG 2.3.1 allows. The 60 fps original has the same
three, and they are left as supplied.

## Placeholders

None are known in the shipped client: there is no stand-in geometry, no stock sound and no
lorem-ipsum text. Things that are finished but plain are listed as work, not as placeholders, in
`STATUS.md`.

## Rule for additions

A new asset goes in this table in the same commit that adds it: where it came from, its licence,
and whether it was modified. Generated or AI-assisted assets are recorded as such, with the tool
and its terms.
