# Assets: provenance and licences

Every file the game ships that was not written by hand in this repository is listed here, with
where it came from, who owns it and how to rebuild it. Three sources are in use: models generated
with Meshy on the project owner's paid plan (owned by the account holder), CC0 textures from
Poly Haven, and the CC0 MakeHuman data behind the people kit. Nothing else may be added without
recording it here (docs/CONVENTIONS.md).

## Characters (Meshy)

Thirteen rigged characters in `public/models/characters/`, generated with [Meshy](https://www.meshy.ai)
in December 2026 on the project owner's paid Meshy plan (Pro).

**Where Meshy is used (the owner's decision, 16 December 2026).** Meshy is for main characters
and for things that need it: story characters, hero props, vehicles and weapons. Everyone else,
which means pedestrians, crowds and player avatars, comes from the customisable character system
([below](#people-the-customisable-character-system-makehuman-and-mpfb-cc0)), because a fixed set
of generated people repeats on every street. The seven pedestrians and the second officer in the
table were made before that decision and fill the streets until the character system replaces
them. Do not generate more pedestrians with Meshy.

**Licence.** On a paid plan the account holder owns the assets they generate and no attribution
is required ([Meshy pricing](https://www.meshy.ai/pricing),
[commercial use](https://help.meshy.ai/en/articles/16102098-can-i-use-meshy-assets-commercially)).
Ownership follows the plan active when a model was generated, so these stay owned if the plan
changes later. Models generated on the free plan would be CC BY 4.0 and need a credit to Meshy:
record the plan here for every new asset.

**Originality.** Each character is an original design written for Isla Santos. The prompts
describe no real person, no existing game character and no logos, lettering or branding (the
police badge is a plain star).

| id | File | Role | Triangles | Texture | Image task | 3D task | Rig task |
|---|---|---|---|---|---|---|---|
| protag-m | protag-m.glb | Protagonist (masculine) | 30,527 | 2048 | 01a27c4d-ff67-702d-8ce0-0af54f952800 | 01a27c4f-d26a-704a-88a9-a1e17649e6c8 | 01a27c52-62f9-7577-839b-53296415cb20 |
| protag-f | protag-f.glb | Protagonist (feminine) | 30,572 | 2048 | 01a27c4e-07c1-7587-a63d-94e8aceee940 | 01a27c4f-d8b2-74bc-a6d1-87f27c38209e | 01a27c52-65db-73e2-b1f3-b3ae98ab577d |
| police-m | police-m.glb | Police officer | 20,717 | 2048 | 01a27c4e-0eba-7070-8ad6-04406849bfc7 | 01a27c4f-dee5-7412-9c4b-fbf1eb51768f | 01a27c52-68c6-779d-84cf-797460ec9e2e |
| business-m | business-m.glb | Pedestrian, office worker | 20,096 | 1024 | 01a27c4e-3047-70a0-a17d-52cfa7ec35be | 01a27c4f-ed58-72c8-b272-827e8b0d0021 | 01a27c52-6c05-73dd-b9cb-2c67d208bdbc |
| casual-f | casual-f.glb | Pedestrian, beach-goer | 20,304 | 1024 | 01a27c4e-37c7-7206-9b9f-81856f846773 | 01a27c4f-f327-723c-aae7-bde9d0d5de76 | 01a27c52-d67b-74db-a5c0-c56c9cbbcb51 |
| street-m | street-m.glb | Pedestrian, street crew | 20,904 | 1024 | 01a27c4e-3f4c-747e-aa32-2ce183d5da66 | 01a27c4f-f977-7027-bce0-857c35823b8f | 01a27c52-6ee1-7725-aeff-a8bb312ac636 |
| police-f | police-f.glb | Police officer | 20,841 | 1024 | 01a27e18-be6b-71e4-9942-8b4f9c3738c7 | 01a27e1a-66eb-7798-8852-3e7c77e9057e | 01a27e1c-3a6f-73a5-b4d3-c2ed3996f36b |
| business-f | business-f.glb | Pedestrian, office worker | 20,645 | 1024 | 01a27e1a-6d04-77c2-b346-04d03d2098bf | 01a27e1b-1acd-764e-9904-31f31d83fc2b | 01a27e21-9345-7748-b09d-3a52c241fb2e |
| senior-m | senior-m.glb | Pedestrian, retiree | 20,289 | 1024 | 01a27e1a-742c-741f-a5d6-003b3b67c62d | 01a27e1b-20cc-762a-85df-b209a11b9f6e | 01a27e21-9653-74d3-8f8b-730d3115e291 |
| jogger-f | jogger-f.glb | Pedestrian, runner | 20,402 | 1024 | 01a27e18-98f5-7469-a4d9-283f3dcee2d3 | 01a27e1a-4724-751b-89ad-789b705524c7 | 01a27e1c-2d02-77e2-85e9-2b0d328bcfd9 |
| worker-m | worker-m.glb | Pedestrian, construction worker | 21,031 | 1024 | 01a27e18-a1b2-7624-9526-c50ddc5e1170 | 01a27e1a-4dd8-769c-94f9-4fe731d37cef | 01a27e1c-3074-7167-90d6-d54e72aad140 |
| street-f | street-f.glb | Pedestrian, street style | 20,600 | 1024 | 01a27e18-ad5e-7693-baba-69883316dc74 | 01a27e1a-54ee-745d-8ec8-9b3f3362ffa9 | 01a27e1c-33be-7365-a7c2-ec54fb9469ac |
| tourist-m | tourist-m.glb | Pedestrian, tourist | 20,425 | 1024 | 01a27e18-b3d9-70b0-9935-63d5740d626e | 01a27e1a-5fb8-753b-a75a-b484e35f0e86 | 01a27e1c-36ce-76d3-a9dc-4372e955e951 |

The last seven are the second batch (16 December 2026). Their rig checks were tasks
01a27e1b-bb40-726c-a0df-1c4330efc8de (police-f), 01a27e21-3aa5-719c-8665-1d556766a811
(business-f), 01a27e21-3be0-75c3-a232-2964dfbaa0f0 (senior-m),
01a27e1b-b65b-71a0-826e-72f99e091e1c (jogger-f), 01a27e1b-b79b-7772-a67c-d9d0e7f3aa53
(worker-m), 01a27e1b-b8cd-766d-9212-027f9057bbc0 (street-f) and
01a27e1b-b9ff-737a-9625-e5cc36c44e8e (tourist-m). Two first pictures were rejected for a dark
outline behind the figure and made again (business-f: 01a27e18-8930-77cc-a890-c0b0ee993b4a,
senior-m: 01a27e18-90a0-7106-a964-94b5f9ab2c4b).

### How they were made

1. **Reference picture**: Meshy `text_to_image`, model `nano-banana-pro`, 1:1. The picture is
   only a texture and shape reference; it is not shipped.
2. **Model**: Meshy `image_to_3d`, geometry `meshy-t2.5` with `pose_mode: t-pose` and
   `target_polycount` 30,000 (protagonists) or 20,000 (everyone else), texture `meshy-n1`
   (a 2048 base-colour map).
3. **Rig**: `check_rigging`, then `rig_model` with `animation_type: biped`,
   `skeleton_template: mixamo`. The result is a 28-joint Mixamo-named skeleton
   (`mixamorig:Hips` and so on).
4. **Processing**: `node tools/assets/process-character.mjs <in.glb> <out.glb> [--texture 2048]
   [--quality 86]` checks the skin and the joints the game needs, drops tangents, prunes and
   deduplicates, re-encodes the texture as WebP and compresses the mesh with meshopt
   (quantisation plus `EXT_meshopt_compression`). About 6 MB in, 350–650 KB out.
5. **Runtime**: `CharacterLibrary` (`src/client/gameplay/character/library.ts`) loads a file once
   with `GLTFLoader` and the meshopt decoder, and clones it per character with
   `SkeletonUtils.clone`. `analyseSkeletal` (`skeletal.ts`) measures the skeleton in the game's
   character space and the procedural animator drives it through a retarget layer, so no
   animation clips ship with the models.

Credits spent: first batch, 144 for pictures and models and 36 for rig checks and rigs (one rig
check failed on Meshy's side and was resubmitted). Second batch, 228: nine pictures 81, seven
models 105, seven rig checks 7, seven rigs 35.

### Prompts

Every prompt ends with the same framing: *"She/He stands in a T-pose: arms stretched straight out
to the sides at shoulder height, palms facing down, fingers straight and together, legs straight
and slightly apart, feet flat and pointing forward, neutral face looking straight at the camera.
Realistic adult human proportions, photorealistic modern video game character model, detailed
fabric and skin. Plain light-grey seamless studio background, soft even front lighting, no cast
shadows, the whole body from the top of the head to the soles visible with margin, centered, no
props, no text, no logos."*

- **protag-m**: a man in his early thirties with warm tan skin and Latino features, short
  dark-brown curly hair with faded sides, a neatly trimmed short beard, athletic build; fitted
  olive-green short-sleeve henley, thin silver chain, dark charcoal slim cargo trousers with a
  black leather belt, tan suede desert boots, black wristwatch on the left wrist.
- **protag-f**: a woman in her late twenties with light-brown skin, a short platinum-blonde
  pixie haircut with darker roots, small gold hoop earrings, slim athletic build; fitted cropped
  sage-green bomber jacket over a white ribbed tank top, high-waisted black slim jeans, white
  leather sneakers.
- **police-m**: a male police officer in his forties with medium-brown skin, short cropped black
  hair, clean-shaven, sturdy build; light-blue short-sleeve uniform shirt with dark navy shoulder
  epaulettes and a plain silver star-shaped badge, dark navy uniform trousers, black duty belt
  with closed pouches, polished black boots; no hat, no lettering, no weapon.
- **business-m**: a businessman in his fifties with fair skin, receding short grey hair,
  rectangular black-framed glasses, slightly heavy build; white dress shirt with rolled sleeves,
  loosened navy-blue tie, light-grey suit trousers, brown belt, brown oxford shoes.
- **casual-f**: a woman in her twenties with dark-brown skin and voluminous natural black curly
  hair in a high puff, slim build; fitted mustard-yellow tank top, light-wash denim shorts, tan
  leather sandals, round sunglasses pushed up on her head, thin gold bracelet.
- **street-m**: a young man in his early twenties with light olive skin, a short black buzz cut
  and a thin moustache, lean build; black hoodie with the hood down, grey jogger sweatpants, white
  high-top sneakers, gold chain necklace.
- **police-f**: a female police officer in her thirties with dark-brown skin, black hair in a
  tight low bun, athletic build; the same uniform as police-m; no hat, no lettering, no weapon.
- **business-f**: a woman in her late thirties with East Asian features and light skin,
  shoulder-length straight black hair, pearl stud earrings, slim build; cream silk blouse tucked
  into high-waisted navy tailored trousers, thin tan belt, black low block-heel pumps, slim
  silver watch.
- **senior-m**: a man in his late sixties with brown skin and South Asian features, thinning
  white hair combed back, a short white beard, a slight paunch; untucked short-sleeve pale-blue
  checked shirt, khaki chinos, brown loafers, steel watch.
- **jogger-f**: a woman in her early thirties with fair freckled skin and an auburn high
  ponytail, athletic build; coral-pink racerback sports top, black three-quarter leggings, grey
  and white running shoes, black fitness band.
- **worker-m**: a construction worker, a man in his forties with deep-brown skin, a shaved head
  and a short black beard, broad heavy build; plain orange hi-vis vest with two grey reflective
  bands over a grey t-shirt, worn blue work jeans, tan work boots; no helmet, no tools.
- **street-f**: a woman in her early twenties with medium-brown skin and Latina features, a
  sleek dark-brown high bun, gold hoop earrings, slim build; oversized light-wash denim jacket
  open over a black crop top, olive cargo trousers, chunky white sneakers.
- **tourist-m**: a man in his fifties with pale sunburnt skin, thinning sandy-blond hair and a
  round belly; teal camp-collar shirt with a large pale leaf pattern open over a white t-shirt,
  beige cargo shorts, white ankle socks and brown sandals, aviator sunglasses.

The two pictures that were made again put the T-pose sentence first and add *"clean edges with
no outline, no halo and no drop shadow behind the figure"*.

### Adding a character

1. Write an original prompt in the framing above; generate the picture, the model and the rig as
   in steps 1 to 3. Log the request and task ids.
2. Download the rigged GLB into a new empty folder outside the repository and run
   `process-character.mjs` on it into `public/models/characters/<id>.glb`.
3. Add an entry to `CHARACTER_ASSETS` in `src/client/gameplay/character/catalog.ts` (height in
   metres, `fem`, `girth`, triangle count) and a row to the table above.
4. `npx vitest run src/client/gameplay/character/` checks every catalogue model: height, hip
   ratio, facing, left/right and that the animator reproduces its own targets on that skeleton.

### Known limits

- Clothes, hair and body are one fused mesh with one texture, so these characters cannot be
  re-dressed or reshaped. Player customisation needs the modular creator described below.
- The skeletons have no finger bones. The game adds finger joints at load time by measuring
  each hand's mesh ([player](PLAYER.md#hands)); the four fingers close together.
- Base colour only: no normal or roughness maps. Faces are soft at close range.
- No facial bones: no lip sync or expressions.
- A watch or a band moves the rigger's wrist joint up the arm, so a hand can measure up to 14 %
  of the height (jogger-f, senior-m). A loose cuff over the hand is skinned to the hand bone;
  the thumb is told from it by lying wholly to one side of the fingers (street-f).
- Thirteen people cannot fill a city: the same faces repeat. See the decision at the top of
  this section.

## Vehicles (Meshy bodies, procedural wheels)

Seven car bodies in `public/models/vehicles/`, generated with Meshy in December 2026 on the same
paid plan as the characters (so the project owner owns them; no attribution required). The game
builds the wheels, tyres, brakes and wheel-well liners itself (`src/client/gameplay/vehicles/wheels.ts`,
`library.ts`), so the bodies were asked for without wheels. Ten catalogue cars use them: three
are variants (used Civica, Sereno LX, Vela R) with their own handling, rims and calipers.

**Originality.** Each body is an original design described in words; the prompts name no real
make or model and ask for no logos, badges, lettering or number plates. Brand and model names
(Halden, Brisa, Vantor, Marlow, Solano, Atlas) are invented for Isla Santos.

| id | File | Body | LOD0 / LOD1 triangles | KB (from ~6 MB) | Image task | 3D task |
|---|---|---|---|---|---|---|
| halden_civica | halden_civica.glb | Compact hatchback, teal | 28,862 / 6,347 | 786 | 01a27c90-b6c0-7748-910d-5767b72b1a89 | 01a27c92-885a-771c-a6f4-6eb20167713b |
| brisa_sereno | brisa_sereno.glb | Mid-size saloon, silver | 25,109 / 5,518 | 951 | 01a27c92-9dba-708d-93ac-b2ca3990f3d0 | 01a27c95-ba51-7485-968d-cbc5bb3fceb6 |
| vantor_ridgeback | vantor_ridgeback.glb | Mid-size SUV, forest green | 25,417 / 5,587 | 649 | 01a27c92-a464-7257-8869-711cf914087b | 01a27c95-c7be-7660-b6c6-790207d95937 |
| marlow_stallion_gt | marlow_stallion_gt.glb | Muscle coupe, crimson with stripes | 26,605 / 5,852 | 728 | 01a27c92-b111-7762-a70f-08e41afeb2d5 | 01a27c95-d939-7559-8dd1-2b3e49dacd0a |
| solano_vela | solano_vela.glb | Sports coupe, sunset orange | 28,269 / 6,218 | 879 | 01a27c92-b6ff-75fc-9f3d-18826ed1ad7b | 01a27c95-ec38-77c4-8397-df380e11d54c |
| atlas_courier | atlas_courier.glb | Panel van, white | 26,216 / 5,766 | 979 | 01a27c92-be51-7530-85b4-e8210ea7f3d9 | 01a27c95-fcaf-72d7-b45b-e6467de81638 |
| police_cruiser | police_cruiser.glb | Police saloon, black and white, light bar | 27,146 / 5,971 | 777 | 01a27c92-c4b6-77e0-84c2-3371a7ff3c0a | 01a27c96-0b08-729c-974e-3de4fef5715a |

### How they were made

1. **Reference picture**: Meshy `text_to_image` (default model), 4:3, a three-quarter front
   product render on white. Every prompt ends: *"IMPORTANT: the car has NO wheels and NO tyres:
   all four wheel arches are empty dark openings and the body rests on nothing. No logos, no
   badges, no text, no number plates, no people."* The bodies described:
   - **Civica**: a compact five-door hatchback city car, friendly rounded design, teal-blue
     metallic, black window trim, LED headlights.
   - **Sereno**: a mid-size four-door saloon, elegant conservative design, long roofline,
     silver-grey metallic, chrome window trim, slim LED headlights.
   - **Ridgeback**: a mid-size five-door SUV, tall and boxy, black wheel-arch cladding and lower
     bumpers, roof rails, dark forest-green metallic.
   - **Stallion GT**: a two-door muscle coupe, very long bonnet with a power bulge, short rear
     deck, wide stance, fastback roof, slit headlights, deep crimson with two thin black stripes.
   - **Vela**: a front-engine two-seat sports coupe, low and wide, cabin set far back, a single
     side vent behind the front wheel, small rear spoiler lip, sunset-orange metallic, black
     splitter.
   - **Courier**: a panel delivery van, high flat roof, short sloping nose, sliding side door,
     no windows behind the front doors, plain white.
   - **Police cruiser**: a four-door patrol saloon, black body with white front doors and roof,
     slim roof light bar with red and blue lenses, black push bar, spotlight by the driver's
     mirror, and no lettering.
2. **Model**: Meshy `image_to_3d`, geometry `meshy-t3-preview` (triangle topology,
   `target_polycount` 30,000), texture `meshy-7` with PBR maps, and a short texture prompt
   restating the paint, glass, trim and lamps.
3. **Processing**: `tools/assets/process-vehicle.mjs` (its header documents every step): faces
   the car to −z, scales it to its real length, finds the wheel arches and fits the wheels to
   them, cuts away the wheel-well filler Meshy added despite the prompt, finds the head, tail
   and light-bar lamps and writes a lamp mask, adds a LOD1 at 22 %, converts the textures to WebP
   and compresses the mesh with meshopt. The report it prints is what `BODIES` in
   `src/shared/content/vehicles.ts` copies. The commands used:

   | id | Options |
   |---|---|
   | halden_civica | `--length 4.05 --tyre 0.195` |
   | brisa_sereno | `--length 4.85 --tyre 0.215` |
   | vantor_ridgeback | `--length 4.78 --tyre 0.245` |
   | marlow_stallion_gt | `--length 4.9 --tyre 0.255` |
   | solano_vela | `--length 4.5 --tyre 0.255` |
   | atlas_courier | `--length 5.4 --tyre 0.215 --head 0.63,0.96,-2.45` |
   | police_cruiser | `--length 5.05 --tyre 0.245 --lightbar --head 0.7,0.65,-2.3` |

   The van's and the police car's headlamps are the same colour as their paint, so their lamp
   search is centred on a point read off a front elevation (`--head`).
4. **Checking**: `/lab/vehicle.html` (dev server) shows any car from any side, by day or night,
   with lamps, wheels, steering, suspension and the lamp markers; `?mode=lineup` shows them all.

Seven pictures and seven models were generated, with no retries. The source downloads (about
6 MB each) are not committed; the account owner can download them again from the task ids.

### Known limits

- The bodies are single meshes: doors, bonnet and boot do not open and nothing deforms in a
  crash.
- The glass is opaque (part of the texture), so the driver is hidden rather than seen through
  the windows.
- Meshy bakes some lighting into the base colour; the paint cannot be recoloured per car yet.

## Weapons (Meshy)

Six firearm models in `public/models/weapons/`, generated with Meshy in December 2026 on the
same paid plan as the characters (so the project owner owns them; no attribution required).
The melee weapons (fists, the Leather Sap) are drawn without a model.

**Originality.** Each weapon is an original design described in words: the prompts name no real
manufacturer or model and ask for no logos, markings or lettering. The names (Viper, Warden,
Hornet, Breaker, Tern, Longreach) are invented for Isla Santos.

| id | File | Weapon | Triangles | KB (from MB) | Image task | 3D task |
|---|---|---|---|---|---|---|
| viper_9mm | viper_9mm.glb | Compact 9mm pistol, black | 7,757 | 272 (6.5) | 01a27d01-3468-76af-82c4-7a481b6f1ab3 | 01a27d03-ca10-71b9-aa60-5e3386a3061a |
| warden_45 | warden_45.glb | Full-size .45 pistol, steel and walnut | 7,900 | 400 (7.0) | 01a27d01-3b7a-77ec-a16b-ea62b0368056 | 01a27d03-d04f-75cc-a4a9-ed5bcad9473e |
| hornet_smg | hornet_smg.glb | Compact submachine gun, black | 9,452 | 340 (7.6) | 01a27d01-4b2e-762a-8c7f-341bc52a6636 | 01a27d03-d638-77c8-824d-198a5e3c456b |
| breaker_12 | breaker_12.glb | Pump-action 12 gauge shotgun, black | 10,259 | 182 (5.0) | 01a27d01-555b-71aa-b08c-723898b25593 | 01a27d03-daf7-7491-8169-79071bfa33d0 |
| tern_ar | tern_ar.glb | 5.56 carbine, tan and black, red dot | 12,107 | 536 (7.9) | 01a27d01-5f2d-75d3-aee4-aeead142ec70 | 01a27d03-e010-76b8-b66e-3a711b2c6ec7 |
| longreach_308 | longreach_308.glb | Bolt-action .308 rifle, olive stock, scope | 10,990 | 335 (6.5) | 01a27d01-65fe-713e-81f0-8b231a3dc1d7 | 01a27d03-e507-75a9-a184-f9f1988f313e |

### How they were made

1. **Reference picture**: Meshy `text_to_image` (default model), 4:3 for the pistols, 3:2 for
   the submachine gun, shotgun and carbine, 16:9 for the long rifle. Every prompt opens
   *"Three-quarter side view of a ... of original design, muzzle pointing to the right"* and
   ends *"the entire weapon visible and centered, isolated on a plain pure white background,
   realistic product photograph, soft even studio lighting, sharp focus, no text, no logos, no
   markings, no hands"*. The weapons described:
   - **Viper 9mm**: a compact semi-automatic 9mm pistol, matte black steel slide with angular
     front and rear serrations, dark graphite polymer frame with a textured grip, small
     integrated trigger guard, low-profile sights.
   - **Warden .45**: a full-size .45 caliber semi-automatic pistol, brushed stainless steel
     slide and frame, dark walnut grip panels, exposed hammer, long straight trigger, classic
     duty pistol proportions.
   - **Hornet SMG**: a compact submachine gun, matte black receiver with a short shrouded
     barrel, straight vertical box magazine in front of the trigger guard, pistol grip, short
     vertical foregrip, slim folding stock, simple flip-up rear sight.
   - **Breaker 12**: a 12 gauge pump-action shotgun, matte black receiver, black synthetic
     full stock with a rubber recoil pad, ribbed black pump forend, tube magazine under the
     barrel, bead front sight.
   - **Tern AR-7**: a modern 5.56 carbine, desert tan and black two-tone finish, slim
     free-float handguard with slots, compact red dot sight, curved polymer magazine, pistol
     grip, adjustable collapsible stock, short muzzle brake.
   - **Longreach .308**: a bolt-action .308 rifle, olive green synthetic stock with a
     thumbhole grip and adjustable cheek rest, long heavy fluted black barrel, large black
     telescopic scope, bolt handle on the near side, folded bipod under the forend.
2. **Model**: Meshy `image_to_3d`, geometry `meshy-t3-preview` (triangle topology,
   `target_polycount` 8,000 for the pistols, 10,000 for the submachine gun and shotgun, 12,000
   for the rifles), texture `meshy-7` with PBR maps.
3. **Processing**: `tools/assets/process-weapon.mjs` (its header documents every step) turns
   the barrel to −z, scales the weapon to its real length, moves the origin to where the right
   hand grips it, finds the muzzle from the barrel's end face, converts the textures to WebP
   (1024) and compresses the mesh with meshopt. It prints the anchors (muzzle, left hand,
   stock) that `HANDLING` in `src/shared/content/weapons.ts` copies. The grip, support and
   stock points were read off the side elevation the tool draws (`--elevation`, centimetre
   grid; values are z,y in metres in its measuring frame). `tools/assets/measure-grip.mjs`
   then measures each processed model's grip (how far it leans, how far its front face is from
   the grip point, its width) and prints the `grip` entry for the same table; the hold pose
   lays the hand on the grip from those numbers. The commands used:

   | id | Options |
   |---|---|
   | viper_9mm | `--length 0.19 --grip 0.056,0.052` |
   | warden_45 | `--length 0.216 --grip 0.068,0.052` |
   | hornet_smg | `--length 0.55 --grip 0.025,0.115 --support -0.195,0.135 --stock 0.265,0.14` |
   | breaker_12 | `--length 1.0 --grip 0.21,0.105 --support -0.18,0.125 --stock 0.495,0.085` |
   | tern_ar | `--length 0.89 --grip 0.145,0.125 --support -0.20,0.225 --stock 0.44,0.19` |
   | longreach_308 | `--length 1.15 --grip 0.25,0.065 --support -0.10,0.105 --stock 0.56,0.10` |

4. **Runtime**: `WeaponModels` (`src/client/gameplay/combat/weaponModels.ts`) loads a file once
   and hands out instances that share geometry and materials. The hold pose
   (`src/client/gameplay/character/hold.ts`) places the weapon in the right hand and brings the
   left hand to the support point.
5. **Checking**: `/lab/character.html?weapon=<id>&raise=1` (dev server) shows any weapon held
   by any character.

Six pictures and six models were generated, with no retries: 174 credits (9 per picture, 20
per model). The source downloads (5 to 8 MB each) are not committed; the account owner can
download them again from the task ids.

### Known limits

- Each weapon is one rigid mesh: slides, bolts, pump forends and magazines do not move, and
  nothing is ejected.
- No separate magazines: a reload lowers the weapon for its duration and no magazine changes
  hands.
- The scope's lenses are opaque; aiming the Longreach draws a scope overlay on screen instead.

## People: the customisable character system (MakeHuman and MPFB, CC0)

Pedestrians, crowds and (next) the player's own character are built at run time from one kit
in `public/models/humans/`, made by `tools/humans/build-kit.ts` from MakeHuman's CC0 data. Each
person is a body shape (sex, age, build, ethnic face shape, height), a skin, an eye colour and a
set of separate skinned pieces (hair, brows, lashes, clothes, shoes, hat) on one 22-bone
Mixamo-named skeleton, so the game's animator drives them like any other character.
`src/client/people/` turns a plain-data `PersonSpec` into a mesh; `randomPerson(kit, seed)` draws
a resident, and a crowd passes the looks already in view so nobody in sight is dressed alike.

| File | What it is | Size |
|---|---|---|
| `people-m.glb`, `people-f.glb` | Body (27,300 and 27,732 triangles), seven body morphs (age, heavy, thin, muscular, African, Asian, Caucasian), eyes, brows, lashes, clothes, shoes, hats and hair, all skinned to the skeleton; every piece but brows and lashes also has simpler versions for distance (nodes `<node>#lod1` to `#lod3`, triangle lists over the piece's own vertices) | 4.2 MiB, 4.8 MiB |
| `tex/` | 100 WebP textures: 18 skins (young, middle and old; three complexions; per sex), 6 eye colours, and a colour map and normal map per piece | 8.0 MiB |
| `kit.json` | Every piece: slot, label, colours (its own, or tinted per person from a palette), pick weight and age limit, the body triangles it covers (near, and with a wider tolerance for the simpler versions), the garments it is worn over, its simpler versions' triangles and error in metres, author and licence | 0.43 MiB |

Pieces in the kit: men 10 outfits, 2 tops, 2 bottoms, 6 shoes, 1 hat, 6 hairstyles; women 5
outfits, 4 tops, 5 bottoms, 3 dresses, 7 shoes, 9 hairstyles; both 4 brows and 2 lashes.

**Sources and licence.** Everything comes from the MakeHuman project and is released under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/); no attribution is required, but
the authors are recorded. The program code of MakeHuman and MPFB (AGPL and GPL) is not used.
`tools/humans/sources.ts` lists every download with its URL and SHA-256, and the build stops if a
file changes upstream.

| Source | Used for |
|---|---|
| MakeHuman 1.3.2 wheel (PyPI), `makehuman/data/targets.npz` | Body morph targets |
| MPFB2 (`makehumancommunity/mpfb2`): `base.obj`, `rig.mixamo.json`, `weights.mixamo.json` | Base mesh hm08, skeleton placement, skin weights |
| MakeHuman system assets (`makehuman_system_assets_cc0.zip`) | Body proxies, skins, eyes, brows, lashes, the casual, office, sports and work outfits, shoes, fedora, most hair |
| Community packs (`shirts01`, `pants01`, `skirts01`, `dress01`, `suits01`, `shoes01`, `hair01`, each the `_cc0` release) | Tops, trousers and shorts, skirts, dresses, suits, ankle boots, messy hair and curled bob |

Authors named in the pieces' own files: MRT (fifteen community pieces), Joel Palmius (women's
T-shirt), MakeHuman edited by Elvaerwyn (men's T-shirt); the system assets name no author
(MakeHuman team). **Licence check:** a piece whose own file names a licence other than CC0 is
refused by the build. One hairstyle in `hair01` (`rehmanpolanski_hair_bun_brown`) says AGPL3
although its pack is released as CC0, so it is left out.

**What the build changes.** Positions are converted to metres and quantised; each piece is
skinned through MakeHuman's proxy bindings; textures are resized and converted to WebP; tinted
pieces are stored as shading only and coloured per person; texels no piece uses are filled with
the mean colour; the MakeHuman logo on the system T-shirts and the site watermark in their
texture corners are painted out with plain fabric copied from the same texture. Which body
triangles each garment covers, and which garment triangles a top or skirt hides on the garment
under it, are measured by casting rays from the inner surface.

**Rebuild:** `npx tsx tools/humans/build-kit.ts` (about a minute; downloads go to `.cache/humans/`).

**Known limits.**
- Every person in a street-sized crowd gets a different body; a body is baked on first use
  (about 40 ms) and the factory keeps 24 unused bodies for reuse.
- A person costs about 8 draw calls and 40,000 to 60,000 triangles. There is no simplified
  version for distant crowds yet, so the street should keep the nearest two dozen people as full
  meshes.
- One idle stance for everyone; no hat-over-hair fitting (only men draw the fedora).
- The player's character creator, and clothing as server-owned inventory, are not built yet.

Options checked before choosing MakeHuman (December 2026):

| Option | Status | Verdict |
|---|---|---|
| MetaHuman (Epic) | Usable outside Unreal since MetaHuman 5.6 (June 2025); free below $1M revenue | Built for Unreal's renderer (strand hair, large textures); too heavy for a browser game, and its creator cannot run inside ours |
| Ready Player Me | Bought by Netflix in December 2025, shut down 31 January 2026 | Gone |
| Avaturn, Avatar SDK | Paid selfie-to-avatar services | Costs money and ties player identity to a vendor; needs the owner's approval |
| Character Creator 5 | Paid; an in-game creator using its content is not covered by the standard licence | Authoring only |
| MakeHuman / MPFB2 | Open source; exported characters and bundled assets are CC0 | **Chosen base** |
| Anny (NAVER LABS) | Apache-2.0 body model built on MakeHuman's CC0 assets | Alternative base |
| Microsoft Rocketbox | 115 rigged avatars, MIT | Crowd filler at best; older art |

## Terrain and road textures (Poly Haven, CC0)

Twenty files in `public/assets/textures/`, used by the world renderer.

All from [Poly Haven](https://polyhaven.com) — every Poly Haven asset is released under
**CC0 1.0 Universal** (public domain dedication, https://polyhaven.com/license). Downloaded at
1k (1024 × 1024) from the URLs below on 2026-12-16 and re-encoded with ImageMagick to save space
(`-strip`; diffuse maps JPEG quality 88, OpenGL normal maps quality 85 with 4:4:4 chroma so the
normal channels are not subsampled). Pixel content and size are otherwise unchanged. Total on
disk: 9.2 MB for 20 files (the originals were 19.4 MB).

| File prefix | Used for | Real size | Author(s) | Source |
|---|---|---|---|---|
| `leafy_grass` | terrain layer 0, grass (parks, lawns, irrigated land) | 2 m | Charlotte Baglioni | https://polyhaven.com/a/leafy_grass |
| `aerial_grass_rock` | terrain layer 1, dry grass (hills, chaparral) | 15 m | Rob Tuytel | https://polyhaven.com/a/aerial_grass_rock |
| `dry_ground_rocks` | terrain layer 2, dirt | 4 m | Rob Tuytel | https://polyhaven.com/a/dry_ground_rocks |
| `rock_ground_02` | terrain layer 3, rocky ground on steep slopes and peaks | 3 m | Rob Tuytel | https://polyhaven.com/a/rock_ground_02 |
| `rock_face_03` | terrain layer 4, cliffs (triplanar) | 2.7 m | Dario Barresi, Rico Cilliers | https://polyhaven.com/a/rock_face_03 |
| `coast_sand_01` | terrain layer 5, sand (beaches, seabed) | 15 m | Rob Tuytel | https://polyhaven.com/a/coast_sand_01 |
| `brown_mud_02` | terrain layer 6, mud (wetlands, lake beds) | 1.3 m | Rob Tuytel | https://polyhaven.com/a/brown_mud_02 |
| `dirty_concrete` | terrain layer 7, urban ground (lots, yards, paved areas) | 3 m | Rob Tuytel | https://polyhaven.com/a/dirty_concrete |
| `asphalt_02` | road carriageways, runways | 3 m | Rob Tuytel | https://polyhaven.com/a/asphalt_02 |
| `concrete_pavement` | sidewalks, curbs, aprons | 1.8 m | Charlotte Baglioni | https://polyhaven.com/a/concrete_pavement |

Each prefix has two files: `<prefix>_diff_1k.jpg` (albedo, sRGB) and `<prefix>_nor_gl_1k.jpg`
(tangent-space normal map, OpenGL convention: +Y up). Direct download URLs follow the pattern
`https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/<prefix>/<prefix>_diff_1k.jpg` (and
`_nor_gl_1k.jpg`), as listed by `https://api.polyhaven.com/files/<prefix>`.

## Building textures (Poly Haven, CC0)

Twenty-eight files in `public/assets/textures/facade/`, used by the building material
(`src/client/world/materials/facadeTextures.ts`, layer order in
`src/client/world/build/facadeStyles.ts`).

All from [Poly Haven](https://polyhaven.com), **CC0 1.0 Universal**
(https://polyhaven.com/license). Fetched at 1k on 2026-12-16 with
`tools/assets/fetch-textures.mjs`, which asks the Poly Haven API for each texture's 1k JPEG
"Diffuse" and "nor_gl" maps, re-encodes them with sharp (metadata stripped; albedo JPEG quality
86, normal maps quality 84 with 4:4:4 chroma) and writes nothing unprocessed to disk. The exact
command is in the tool's header comment. Total on disk: 5.5 MB for 28 files.

| File prefix | Used for | Real size | Author(s) | Source |
|---|---|---|---|---|
| `red_brick_03` | layer 0, red brick walls (sheds, low-rise, row houses) | 1 m | Rob Tuytel | https://polyhaven.com/a/red_brick_03 |
| `whitewashed_brick` | layer 1, pale painted brick | 2 m | Charlotte Baglioni | https://polyhaven.com/a/whitewashed_brick |
| `painted_plaster_wall` | layer 2, painted plaster (apartments, shops) | 2 m | Amal Kumar | https://polyhaven.com/a/painted_plaster_wall |
| `white_stucco_02` | layer 3, stucco (houses, villas) | 1.8 m | Dimitrios Savva | https://polyhaven.com/a/white_stucco_02 |
| `concrete_wall_008` | layer 4, concrete (towers, car parks, industrial) | 2.71 m | Dario Barresi, Charlotte Baglioni | https://polyhaven.com/a/concrete_wall_008 |
| `exterior_wall_cladding_03` | layer 5, panel cladding (modern offices, malls) | 1.96 m | Charlotte Baglioni | https://polyhaven.com/a/exterior_wall_cladding_03 |
| `white_sandstone_blocks_02` | layer 6, dressed stone (civic and older towers) | 2 m | Rob Tuytel | https://polyhaven.com/a/white_sandstone_blocks_02 |
| `granite_tile_03` | layer 7, polished granite (tower bases, banks) | 1.8 m | Charlotte Baglioni | https://polyhaven.com/a/granite_tile_03 |
| `corrugated_iron` | layer 8, corrugated metal (warehouses, hangars, roofs) | 1.12 m | Jenelle van Heerden, Dimitrios Savva | https://polyhaven.com/a/corrugated_iron |
| `white_planks_clean` | layer 9, painted timber boards (beach houses) | 1.8 m | Rob Tuytel | https://polyhaven.com/a/white_planks_clean |
| `clay_roof_tiles_02` | layer 10, clay roof tiles | 2.5 m | Amal Kumar | https://polyhaven.com/a/clay_roof_tiles_02 |
| `roof_slates_02` | layer 11, roof slates | 3 m | Rob Tuytel | https://polyhaven.com/a/roof_slates_02 |
| `bitumen` | layer 12, flat roof membrane | 20 m | Rob Tuytel | https://polyhaven.com/a/bitumen |
| `painted_metal_shutter` | layer 13, roller shutters and garage doors | 2 m | Dario Barresi, Rico Cilliers, Charlotte Baglioni | https://polyhaven.com/a/painted_metal_shutter |

"Real size" is Poly Haven's stated size of the scanned area; the game tiles each layer at the
size listed in `FACADE_LAYERS` (a few are tiled slightly larger or smaller to suit a storey).
As above, each prefix has `<prefix>_diff_1k.jpg` and `<prefix>_nor_gl_1k.jpg`. The colours of a
building come from the texture divided by its mean colour and multiplied by the building's own
tint, so one brick scan serves every brick colour in the city.

Shop signs are **not** an asset: `src/client/world/materials/signAtlas.ts` draws 128 sign faces
on a canvas at start-up from invented shop names and trades (system fonts only).

Everything else the world draws (windows, doors, shopfronts and room interiors behind glass,
water normals, lane markings, rail, structures, sky) is procedural.

## Build tools (not shipped)

Used only by `tools/assets/` and `tools/humans/`, at development time.

| Package | Version | Licence |
|---|---|---|
| @gltf-transform/core, extensions, functions | 4.5.1 | MIT |
| meshoptimizer | 1.3.0 | MIT |
| sharp | 0.35.6 | Apache-2.0 (its bundled libvips is LGPL-3.0-or-later; used as a separate library at build time, never shipped) |

The runtime decoder (`three/examples/jsm/libs/meshopt_decoder.module.js`) comes with three.js
(MIT).
