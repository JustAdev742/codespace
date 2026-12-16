# Combat: weapons, shooting, damage and going down

Code: `src/client/gameplay/combat/` (loadout, shot geometry, hit volumes, effects, HUD, firing
range), `src/client/gameplay/character/hold.ts` and `down.ts` (how the body holds a weapon and
falls), `src/shared/content/weapons.ts` (handling) on top of
`src/shared/services/catalogWeapons.ts` (the stats the online server validates).

## How a shot runs

The combat system runs once per rendered frame, after the camera, so a shot goes where the
crosshair is on the frame it is fired.

| Stage | File | What it does |
|---|---|---|
| Controls and timing | `loadout.ts` | Which weapon is in the hands, rounds in each magazine, reserve ammunition, drawing, holstering, reloading and the fire interval. Pure state, unit-tested without rendering or physics. |
| Spread | `ballistics.ts` | The cone a shot lands in: hip or aimed, more while moving or in the air, less crouched, plus bloom that builds while firing. Seeded random source, so tests repeat exactly. |
| Sight line | `system.ts` | A ray from the camera through the crosshair finds the point being aimed at. It starts level with the player's chest, so nothing behind the player can be "aimed at". |
| Bullet | `system.ts` | The bullet then flies from the muzzle of the weapon as drawn to that point. Cover between the gun and the target stops it even when the camera can see past. If the barrel pokes through a wall, the shot leaves from the body instead. |
| What it hits | `targets.ts`, `hitboxes.ts` | The nearest of the physics world (static world, terrain, vehicles, loose objects) and the registered targets. Characters are hit on capsules that follow the posed skeleton, so a crouched body is lower and a raised arm can take the bullet. |
| Damage | `shared/content/weapons.ts` | The same rules as the online server: headshot multiplier, shotgun pellets falling off with distance, armor absorbed first. Limb hits do 75 %. |
| Effects | `fx.ts` | Muzzle flash with a light, tracers, impact particles by surface (concrete, metal, dirt, wood, flesh, water, glass) and bullet holes. Four pooled draw calls; nothing is allocated per shot. |
| Body | `character/hold.ts` | Two-bone arm IK brings the weapon to the eye line and aims it where the crosshair points. Pistols are held in both hands at eye level; long guns are shouldered. Each hand closes on its grip: the palm on the grip's side, the knuckles along its front face, from the grip's measured shape and the hand's measured size ([player](PLAYER.md#hands)). |

The body's pose follows the combat state one frame later, so the trigger is only live once the
weapon is up *in the pose on screen*. A shot never leaves a lowered muzzle.

## Weapons

Six firearms and one melee weapon, all invented for Isla Santos. Damage, fire interval, pellets
and range come from the catalogue the server validates; the rest is client handling.

| Weapon | Type | Damage | Head | Rate | Magazine | Reload | Range | Notes |
|---|---|---|---|---|---|---|---|---|
| Viper 9mm | Pistol | 22 | ×2 | 375 rpm, semi | 16 | 1.4 s | 60 m | |
| Warden .45 | Pistol | 34 | ×2 | 188 rpm, semi | 8 | 1.6 s | 70 m | Heavier kick |
| Hornet SMG | SMG | 17 | ×1.6 | 800 rpm, auto | 30 | 2.0 s | 55 m | |
| Breaker 12 | Shotgun | 11 × 8 pellets | ×1.3 | 71 rpm, pump | 6 | 0.45 s per shell | 25 m | Shell-by-shell reload; the trigger interrupts it |
| Tern AR-7 | Rifle | 26 | ×2 | 545 rpm, auto | 30 | 2.2 s | 160 m | |
| Longreach .308 | Sniper | 95 | ×3 | 43 rpm, bolt | 5 | 2.8 s | 600 m | Telescopic sight while aiming |
| Leather Sap | Melee | 18 | | 100 per minute | | | 1.6 m reach | |
| Fists | Melee | 9 | | 133 per minute | | | 1.4 m reach | Single-player only; not a catalogue item |

Players have 100 health and up to 100 armor.

Behaviours:

- **Stance.** The weapon comes up when aiming or firing and stays up for 1.1 s afterwards, then
  lowers to the ready. Firing from the hip works; aiming tightens the spread and zooms the view.
- **Aiming.** The camera moves in over the right shoulder and the body turns to face the aim
  point and strafes. The crosshair's gap shows the real spread in pixels and turns red on a
  living body within the weapon's range.
- **Recoil.** Each shot kicks the view up and a little sideways, less when crouched or aiming.
- **Reloading.** R reloads; an empty magazine reloads by itself once the last shot has cycled.
- **Quick clicks.** A semi-automatic click during the fire interval is remembered for 0.15 s
  and fires as soon as it can.
- **Melee.** A punch takes 0.46 s and lands at 0.15 s on the nearest target in front.
- **Vehicles.** Bullets nudge cars. Shooting from a vehicle is not implemented.

## Health, going down and coming back

- Health comes back to 50 after 8 s without being hurt (3 points per second). Armor does not.
- At 0 health the player falls (`character/down.ts`), the screen reads "Lights out" and names
  where they will wake up. After 6 s they wake at the nearest hospital or clinic from
  `shared/services/catalogSpawns.ts` (on the test range: the firing line), unarmed in the hands
  but keeping their weapons.
- Hurt marks around the crosshair point toward whoever hit the player.

## Controls (on foot)

| Action | Keyboard and mouse | Gamepad (standard mapping) |
|---|---|---|
| Aim | Right mouse button (hold) | LT |
| Fire / punch | Left mouse button | RT |
| Reload | R | B (with a gun out) |
| Punch (empty hands or the sap) | Q, or the fire button | B, or RT |
| Next / previous weapon | Mouse wheel, or 2 / 1 | RB / LB |
| Holster / draw the last weapon | X | Not bound yet |

## Where to try it

On the island the player starts unarmed: weapons will come from shops, pickups and missions.
Until those exist, two URL options arm the player:

- `?world=range` boots the **test range** instead of the island, with every weapon and a
  **firing range** west of the spawn: steel plates at 12, 25 and 50 m that ring and swing,
  four dummies that flinch, fall and get up after 6 s, cover to shoot around, and a sparring
  partner who returns fire once hit.
- `?weapons=all` (or a list such as `?weapons=viper_9mm,tern_ar`) arms the player on the island.

`/lab/character.html?weapon=tern_ar&raise=1&aimPitch=0.2` (dev server) shows the hold pose of
any weapon on any character, with `punch=<0..1>` and `down=<seconds>&supine=0|1` for the punch
and the fall. Add `cam=hand&view=right` (or `left`, `rear`, `above`; `hand=L` for the other
hand) for a close look at a grip.

## For other systems

- **NPC shooters** call `combat.fire(def, muzzle, dir, sourceId, ownTarget)` (`CombatToken`):
  the same resolver, effects and sound as the player's shots.
- **Anything that can be shot** registers a `CombatTarget` with `CombatTargetsToken`: an id, a
  material (flesh, metal, wood), a ray test and a `damage()` handler. Characters use
  `CharacterHitbox`; the firing range's plates are a worked example of a prop.
- **Events**: `combat:shot` (one per trigger pull) and `combat:kill`. Police, witnesses and
  missions listen to these rather than polling.

## Testing it

```bash
npx vitest run src/client/gameplay/combat src/client/gameplay/character
npx playwright test tests/e2e/combat.spec.ts
```

The e2e test plays the firing range through the real game: aim at a dummy, a body shot, a
headshot, a kill, a reload, a rifle burst on a plate, a bullet hole on the backstop, the scope
and a 50 m plate, a punch, return fire from the sparring partner, going down and waking up.

Debug commands, through `window.__ISLA__.call(...)`:

| Command | What it does |
|---|---|
| `combat` | State: weapon, magazine, reserve, aim and raise, the muzzle position, the view ray, what is under the crosshair, counters, the last shot. |
| `combatGive(id?, rounds?)` | Gives a weapon with ammunition, or everything when no id is passed. |
| `combatSelect(id, instant = true)` | Puts a weapon in the hands at once, or through the holster and draw. |
| `combatInput({ aim?, fire?, reload?, frames? })` | Works the controls: `aim` stays as set, `fire` holds the trigger for `frames` frames. |
| `combatAimAt(x, y, z)` | Turns the view toward a world point (repeat for a few frames to converge). |
| `combatHurt(amount, fromX?, fromZ?)` | Damages the player. |
| `combatTargets` | Lists registered targets. |
| `range`, `rangeSpar(on)`, `rangeReset` | Firing-range state, start or stop the sparring partner, stand everything back up. |

## Known limits

- **The four fingers close together** ([player](PLAYER.md#hands)): no finger rests on the
  trigger, and the default character's spread fingers stay spread on a grip.
- **The rifle's optic sits below the eye line.** The stock is shouldered correctly but the
  head does not lean to the sight yet.
- **Only the test range has anything to shoot at.** Pedestrians, police and gang members are
  not in the game yet; they will register as targets and shooters through the interfaces above.
- **Single-player damage only.** Online, the server already validates fire requests and applies
  damage, but the client does not send them yet, so players cannot hurt each other.
- **No cover system, no blind fire, no throwables, no shooting from vehicles.**
- **The fall is a posed animation, not a ragdoll.** Bodies do not react to slopes or stairs.
- **Recoil and aim sensitivity are untuned by hand.** They were checked for correctness in a
  software-rendered browser; feel needs a session on real hardware.
