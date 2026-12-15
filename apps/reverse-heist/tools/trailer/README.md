# Trailer tools

Everything in the trailer is the game itself: real nights replayed tick for tick with the
scripted operator, filmed from the game's own cameras by the game's own 3D engine, and the
real operator desk filmed frame by frame on a virtual clock. Nothing is staged or painted.
The edit, the title cards, the score and the sound are made here from `edl.json`.

## Files

| File | What it does |
|---|---|
| `edl.json` | The edit: nights, shots (camera, time, zoom), desk clips, title cards, radio lines, end card. Times are seconds on a 120 BPM grid (a bar is two seconds). |
| `plates.ts` | Replays a night (`Sim` + `OperatorBot`) and renders a camera at any time with interpolation, push-ins and an untagged look. |
| `compose.ts` | Composes one finished frame: plates, desk crops, title cards, the scanner's radio lines, the paper, the end card, transitions and grain. |
| `director.html/ts` | The page Playwright drives for plates and finished frames. |
| `desk.html/tsx`, `desk-capture.cjs` | Mounts the real `Workstation` on a night and films it at 4K on Playwright's virtual clock (CSS animations stepped on the same clock). |
| `paper.html/tsx`, `paper-capture.cjs` | Prints the night's front page with the real debrief component. |
| `render-plates.cjs` | Renders every plate in `edl.json` to `out/plates/<id>/NNNN.jpg`. |
| `render-trailer.cjs` | Composes the trailer and encodes the picture (`FRAMES=a,b,c` for single preview frames). |
| `score.py` | Synthesises the score and sound design from `edl.json` into `out/score.wav` (needs numpy and scipy). |
| `vite.trailer.config.mjs` | A second dev server (port 5174) without hot reload, so editing code cannot reload a long capture. |

`out/` is gitignored: plates, desk films and renders are large and can be made again.

## Making the trailer

From `apps/reverse-heist`:

```bash
npx vite --config tools/trailer/vite.trailer.config.mjs
```

Then, in another terminal, from `apps/reverse-heist/tools/trailer`:

```bash
SPEC='{"mission":"power-failure","seed":2,"skill":0.6,"title":"Power Failure","subtitle":"MERIDIAN TRUST","from":10.5,"feeds":["C26","C16","C20","C19","C13","C01"]}' FRAMES=450 SETTLE=4500 OUT=out/desk-pf2 node desk-capture.cjs
```

```bash
SPEC='{"mission":"power-failure","seed":2,"skill":0.6,"title":"Power Failure","subtitle":"MERIDIAN TRUST","from":35,"feeds":["C16","C26","C20","C19","C13","C01"]}' FRAMES=190 SETTLE=4500 OUT=out/desk-pf2b node desk-capture.cjs
```

```bash
SPEC='{"mission":"cold-aisle","seed":2,"skill":0.6,"title":"Cold Aisle","subtitle":"NORTHGATE DATA EXCHANGE","from":172,"feeds":["C15","C09","C17","C04","C16","C01"]}' FRAMES=200 SETTLE=4500 OUT=out/desk-dc node desk-capture.cjs
```

```bash
node paper-capture.cjs && node render-plates.cjs && python3 score.py && node render-trailer.cjs
```

```bash
INTRO=/path/to/jovian_games_vhs.mp4 bash mix.sh
```

`INTRO` puts a studio ident in front (any size or frame rate, with its own sound, brought to the
trailer's loudness); leave it out for the trailer alone. The Jovian Games ident is not kept in the
repository: it lives inside the published video.

`mix.sh` puts the picture and the score together, levelled to -14 LUFS, as `out/reverse-heist-trailer.mp4`
(high quality, about 110 MB) and `out/reverse-heist-trailer-web.mp4` (about 46 MB).

The published copy is `public/trailer/reverse-heist-trailer.mp4`, served by the game at
`/trailer/` beside a page with a player and a Download button. After re-making the trailer, copy
`out/reverse-heist-trailer-web.mp4` over it, shift the cues in `public/trailer/captions.vtt` if the
timings moved, and correct the size and length on `public/trailer/index.html`.

The desk films start their frame count when the desk has settled, so a clip's `from` in
`edl.json` is a frame of that film: if a capture's `from` or settle time changes, find the
moment again (tag, alarm, end card) and move `from` to match.

The machine needs no graphics card: the engine runs in software (`?gl=force`), about half a
second a 1080p frame, and everything is rendered frame by frame rather than in real time.
