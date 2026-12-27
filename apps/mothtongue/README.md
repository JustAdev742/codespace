# Mothtongue

*You are what they say you are.*

A third-person action-adventure for the browser, made of clay, wool and thread. What people say about
you comes true, and you can never say it yourself. Get somebody to see you with the bonfire at your
back, and the moment they shout that you're on fire, you are.

**What there is so far:** the first half hour, from two hands in wet clay to a doorway you can't get through:
a village on a hill, a harvest supper, a ferry, a goat, and a road where everybody improves a story before
it gets to the next town, where you walk in at the gate and become whatever it was by then. After that, one
night after another: a field with twelve recruits in it, a terrible liar of eleven who shouts for you, and a fire
where the others finish the story and all you can do is laugh, wince, pour or look at your boots. A second player
can sit down at any fire and share the screen. Then over a hill with somebody very large sitting on it, a market
with somebody else being you on the stage, and a third town, which this page isn't going to say anything about, and
all the way home. That is one whole life. Then there is another, for somebody else, in a world that has got the first one
slightly wrong. The rest is in `PROGRESS.md`.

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
download. It remembers how far you got, on that browser only. The first start takes a few seconds longer than the next ones, while everybody is sculpted.

## Your hands

|  | Keyboard and mouse | Gamepad | Fingers |
| --- | --- | --- | --- |
| Walk | W A S D | Left stick | Left thumb, anywhere on the left |
| Look | Mouse, or the arrow keys | Right stick | Right thumb, anywhere else |
| Ring the Tongue, and hold still | E, K or the middle button | Y or right trigger | The red patch |
| Hit somebody | Left button or J | X | The swinging Tongue |
| Roll out of the way | Shift | B or right shoulder | Her, flat out |
| Jump | Space | A | Her, in the air |
| See what they see; in the town, pull the loose thread | Right button, Q or L | Left trigger or shoulder | The eye |
| Stop | Escape or P | Start | Two stitches, top right |

At the potter's bench the mouse, a stick or a thumb moves your hands, and the picture shows you the rest. The
village has things to pick up and put down: that is the ringing button too, and the hitting one throws them.

At a fire, up laughs, down looks at your boots, left winces and right pours somebody a drink; hold it until they have
seen it. The hitting button points at somebody else, and the seeing one says that's not how it went, once a night.

**Two players.** While there is room on the log, or at the fire, the second player presses Enter, or Start on a gamepad.
They get the right-hand half of the picture. On the keyboard they walk with the arrow keys, and have `/` to jump, `.` to
hit, `,` to roll, `M` to see and Enter to ring; if the first player has a gamepad they have the keyboard and mouse to
themselves. Neither of you can see your own knots. Hold the seeing button to look at the other one and point the way,
and when they are standing in the right place, ring: it's a shout. They can say goodnight from the menu whenever they
like, and they are still whoever they were when they next sit down.

**None of it is fixed.** Every key and button in the table can be changed on the Controls page: choose one, and press what
you would rather. If that was doing something already, the two of them swap. The sticks can change hands. On the Sound and
sight page the words can be made up to nearly twice as big, looking up and down can be turned over, seeing what they see can be
pressed once instead of held, and the picture can be asked to keep still: no shaking, no lunging, and no shiver in the
clay. It does that unasked if your computer already asks for less movement. Nobody in the game goes any slower for it.
Nothing in the game is told by colour alone.

The keys go by where they are on the keyboard, not by the letter on them. A phone can be held either way
up: the picture lies on its side for you. On an iPhone, "Add to Home Screen" gives you the whole of the
glass, and the switch on the side turns the sound off.

## If you don't know where to go

Wait a moment. When you haven't been getting anywhere for a while, a gold thread runs along the ground to whatever is next,
and what there is to do there has a label on it with the key, the button or the patch that does it.

If you would rather be told, this is the first evening:

1. **The clay.** Light the lamp. Move slowly up and down over the lump until it is smooth. Choose any name you like: click on it,
   or tap it once and then once more. Then hold the button or your finger down until it has gone all the way in, and wait for it to cool.
2. **The yard.** Pick up the iron clapper, throw it over the wall with the hitting button, and jump over after it. Or carry it round the end.
3. **The green.** Three things, in any order, and all of them are needed. Pick up the hen and throw her up to the boy on the hen-house
   roof. Carry the basket of apples from the foot of the ladder to the long table. Throw the clapper at the wedge by the bell, twice,
   and when that has come out put the clapper down under the bell.
4. **The hill.** Once it is tied to your back, go out at the gate and down to the ferry. Answer the ferrywoman by ringing, and step
   aboard. After that it is the goat: pick him up, and carry him out.

If you shut the page it starts again from the beginning of the part you were in, so nothing much is lost.

## Checks

```bash
npm test
```

All the rules, with no graphics. It takes about a minute, and the longest of them is one whole life from beginning to
end. Three test players of different abilities fight 72 nights
using only what a person could see on the screen, and a fourth fights 16 more with two thumbs on a pane of glass.
Others walk the road, listening, running ahead, ringing at people or putting their lamps out, and have breakfast.
Three more smooth the clay, choose a name, do what they are asked in the village and get themselves across a river. And one
has no idea what any of it is, and goes by the thread and the labels, right to the end.

```bash
npm run typecheck
```

`node tools/fights.ts` prints what a few hundred nights are like: how long, how many Cries, and who won.

## Any scene by address

Add these to the address of the dev server. There are thirty things she can be, six to a part of her:

| | |
| --- | --- |
| Head | `goat`, `bull`, `king`, `twin`, `turnip`, `honest` |
| Hands | `arms`, `grip`, `hot`, `green`, `gold`, `pinch` |
| Back | `fire`, `wings`, `church`, `iron`, `tail`, `rain` |
| Feet | `river`, `strides`, `hooves`, `ghost`, `frost`, `dance` |
| Shadow | `giant`, `crows`, `unseen`, `dead`, `night`, `wolf` |

The people on the road are `mump`, `comfit`, `tib`, `marrow`, `crake` and `tunnock`; over the hill they are
`yarrow`, `quill`, `fell`, `dag` and `mab`.

| Address | What it shows |
| --- | --- |
| `?at=clay` | A new game, from the dark, whatever it remembers. |
| `?at=home&part=yard&home=3` | The village, called the fourth of its forty names. Also `evening`, `gather`, `toast`, `lost`, `marl`, `leave`, `landing`, `crossing`, `overboard` and `ashore`; `&secs=4` starts four seconds into it. |
| `?at=dusk&seed=3` | The road after the ferry, with a goat. |
| `?at=field` | The title, and then the fight in the field. |
| `?at=camp&seed=3` | A night with company, from the log in the field. `&two` for two players, `&night=4&practice=5&knows=3` for one when she has had some practice, `&was=king` for somebody they called a king this morning. |
| `?at=men&seed=5` | The same, from when the men arrive. |
| `?at=fire&cries=wings:7,horns:5&seed=5` | The same, from the fire, after a fight in which seven believed she had wings and five that she had horns. |
| `?seed=84` | The field and everything after it, on that night. The same number is always the same night. |
| `?speed` | The game, with how many pictures a second it is managing at the top. |
| `?scene=night&seed=84` | Straight into the field, with no title. |
| `?scene=night&seed=3&cry=wings&n=9` | Somebody has just shouted it, nine of them believe it, and it is your turn. Also `fire`, `horns`, `giant`, `arms` and `crows`. |
| `?at=road&cries=fire:7,wings:4&seed=3` | The last man has just run, after a fight in which seven believed she was on fire and four that she had wings. |
| `?at=gate&said=bull:3:sweet,river` | Outside the town, with that already waiting for her inside it. A thing, how big it is from 1 to 4, and `sweet` or `sour` if it is. |
| `?at=town&cries=fire:7&by=marrow,tib,comfit&seed=3` | In the square afterwards, having been told by those three on the way. |
| `?at=gate&deed=ferry&by=marrow,tib,comfit` | The worked example out of the brief: a ferry, a goat, and three people who weren't there. |
| `?at=gate&said=fire:3,grip:2&met=lovage` | The same, for somebody who has already had her breakfast there once. |
| `?at=gap&said=bull:3,river&seed=3` | The pass, and who is sitting in it. `&run=insulted,bede&secs=30` has a test player walk the first part of it: `fought`, `insulted`, `brother`, `kinder` or `alone`. |
| `?at=drove&how=kinder&said=bull:3` | The fire on the other side, after any of those five. `&two` for two players. |
| `?at=fair&said=bull:3,river&seed=3` | Low Carding on market day. `&hem=out` or `lit`, `&part=show` to begin on the stage, `&how=sharp`, `steady`, `clumsy` or `shy` for who gets her that far, `&two` for two players. |
| `?at=city&said=bull:3:sweet,river,fire:3&seed=3` | The third town, and everything after it, for somebody who is all of that. Don't, if you haven't been there yet. `&two` for two players. |
| `?at=back&to=head&said=bull:3,river` | Going back to see somebody about one of them. Nor this. |
| `?at=chair&said=bull:3,river&off=head,feet` | A front room. Nor this. |
| `?at=linen&said=bull:3,river&off=head,feet&home=7&knows=3` | The last of it. Really not this. `&part=bell&keeps=none`, `all`, or some of the parts, for how it comes out. |
| `?scene=wear&said=goat:1;goat:2;goat:3;goat:4` | One thing after another, worn. |
| `?scene=tale&said=wings:1;wings:3:sour` | The same things as they are drawn on the road and in the film. |
| `?scene=bonfire&seed=3&bot=steady&t=30` | A still: half a minute into a night played by a test player (`sharp`, `steady` or `clumsy`). |
| `?scene=field` | The set, with nobody in it. |
| `?scene=field&road=12,0.3,1.7&to=30,0,1&souls=night` | The road by night, with everybody who is sitting up beside it. |
| `?scene=field&open=1&day=1&town=0.6,5.2,1.7&look=2.4,-6,1.6&souls=day` | The town in the morning. |
| `?scene=clay&until=press:2` | Two hands and wet clay. Also `work`, `ask`, `choose`, `fetch` and `done`, and how many seconds into it. |
| `?scene=hill&souls&until=lost:24&from=6,1.8,1.5&at=-6,1,-5` | The village on the hill, at any moment of that evening, from anywhere. |
| `?scene=gap&from=-14,2,1.7&at=0,0,2&day=-1.3` | The pass, with nobody in it, from anywhere. `&town` is the market square. |
| `?scene=puppets` | Everybody, standing still to be looked at. `&who=marl` is one of them. |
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
| `src/game` | The clay, the evening, the night, the camera, and the album at the end. |
| `src/ui`, `src/input` | Cloth tape, sewn letters, menus, keys, pads and fingers. |
