# Mothtongue

*You are what they say you are.*

A third-person action-adventure for the browser, made of clay, wool and thread. What people say about
you comes true, and you can never say it yourself. Get somebody to see you with the bonfire at your
back, and the moment they shout that you're on fire, you are.

**What there is so far:** one night, in one field, with twelve recruits. The rest is in `PROGRESS.md`.

## Play it

In a browser, on a computer, a tablet or a phone: <https://mothtongue.onrender.com>

Or on your own computer. You need [Node](https://nodejs.org) 22.12 or newer, and a computer with a graphics card.

```bash
npm install
```

```bash
npm run dev
```

Then open the address it prints, usually <http://localhost:5173>. Sound on, if you can.

`npm run build` makes a `dist` folder of static files that runs from any web server, in any folder, with
no network. Everything you see and hear is made in code when the game starts, so there is nothing to
download. The first start takes a few seconds longer than the next ones, while everybody is sculpted.

## Your hands

|  | Keyboard and mouse | Gamepad | Fingers |
| --- | --- | --- | --- |
| Walk | W A S D | Left stick | Left thumb, anywhere on the left |
| Look | Mouse, or the arrow keys | Right stick | Right thumb, anywhere else |
| Ring the Tongue, and hold still | E, K or the middle button | Y or right trigger | The red patch |
| Hit somebody | Left button or J | X | The swinging Tongue |
| Roll out of the way | Shift | B or right shoulder | Her, flat out |
| Jump | Space | A | Her, in the air |
| See what they see | Right button, Q or L | Left trigger or shoulder | The eye |
| Stop | Escape or P | Start | Two stitches, top right |

The keys go by where they are on the keyboard, not by the letter on them. A phone can be held either way
up: the picture lies on its side for you. On an iPhone, "Add to Home Screen" gives you the whole of the
glass, and the switch on the side turns the sound off.

## Checks

```bash
npm test
```

All the rules, with no graphics, in about half a minute. Three test players of different abilities fight 72 nights
using only what a person could see on the screen, and a fourth fights 16 more with two thumbs on a pane of glass.

```bash
npm run typecheck
```

`node tools/fights.ts` prints what a few hundred nights are like: how long, how many Cries, and who won.

## Any scene by address

Add these to the address of the dev server.

| Address | What it shows |
| --- | --- |
| `?seed=84` | The whole game, on that night. The same number is always the same night. |
| `?speed` | The whole game, with how many pictures a second it is managing at the top. |
| `?scene=night&seed=84` | Straight into the field, with no title. |
| `?scene=night&seed=3&cry=wings&n=9` | Somebody has just shouted it, nine of them believe it, and it is your turn. Also `fire`, `horns`, `giant`, `arms` and `crows`. |
| `?scene=bonfire&seed=3&bot=steady&t=30` | A still: half a minute into a night played by a test player (`sharp`, `steady` or `clumsy`). |
| `?scene=field` | The set, with nobody in it. |
| `?scene=puppets` | Everybody, standing still to be looked at. |
| `?scene=titleart` | The title, as embroidery. |
| `?scene=samples` | The alphabet, sewn, and what people's words look like on cloth. |

## Where things are

| Folder | What is in it |
| --- | --- |
| `src/sim` | The rules, the people and the fight. Knows nothing about pictures or sound, and runs sixty steps a second. |
| `src/player` | Test players: a mind that sees only what is on the screen, and hands that press real keys, a real pad or a real pane of glass. |
| `src/sculpt` | How everybody and everything is modelled, in workers. |
| `src/render` | Paint, thread, light and the camera's film. |
| `src/audio` | Every sound, the voices and the ballad. |
| `src/game` | The camera, one night from start to finish, and the album at the end. |
| `src/ui`, `src/input` | Cloth tape, sewn letters, menus, keys, pads and fingers. |
