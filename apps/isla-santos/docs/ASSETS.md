# Assets: provenance and licences

Every file the game ships that was not written by hand in this repository is listed here, with
where it came from, who owns it and how to rebuild it.

## Characters (Meshy)

Six rigged characters in `public/models/characters/`, generated with [Meshy](https://www.meshy.ai)
in December 2026 on the project owner's paid Meshy plan.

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

Credits spent: 144 for pictures and models, 36 for rig checks and rigs (one rig check failed on
Meshy's side and was resubmitted).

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
- Base colour only: no normal or roughness maps. Faces are soft at close range.
- No facial bones: no lip sync or expressions.

## Player avatars: the plan

Meshy characters are presets: a player can pick one but not change it. A creator with face and
body sliders and swappable clothes needs one shared base body with separate clothing pieces. The
options checked in December 2026:

| Option | Status | Verdict |
|---|---|---|
| MetaHuman (Epic) | Usable outside Unreal since MetaHuman 5.6 (June 2025); free below $1M revenue | Built for Unreal's renderer (strand hair, large textures); too heavy for a browser game, and its creator cannot run inside ours |
| Ready Player Me | Bought by Netflix in December 2025, shut down 31 January 2026 | Gone |
| Avaturn, Avatar SDK | Paid selfie-to-avatar services | Costs money and ties player identity to a vendor; needs the owner's approval |
| Character Creator 5 | Paid; an in-game creator using its content is not covered by the standard licence | Authoring only |
| MakeHuman / MPFB2 | Open source; exported characters and bundled assets are CC0 | **Chosen base** |
| Anny (NAVER LABS) | Apache-2.0 body model built on MakeHuman's CC0 assets | Alternative base |
| Microsoft Rocketbox | 115 rigged avatars, MIT | Crowd filler at best; older art |

Plan: presets now; then a base body imported from MakeHuman's CC0 data (morph targets for the
sliders, skin tone in the shader) with hair and clothing as separate skinned pieces on the same
skeleton, which the existing retarget layer animates; clothing becomes server-owned inventory.
Meshy keeps story characters, crowds, police, props and vehicles, and can generate individual
clothing pieces for the creator.

## Build tools (not shipped)

Used only by `tools/assets/`, at development time.

| Package | Version | Licence |
|---|---|---|
| @gltf-transform/core, extensions, functions | 4.5.1 | MIT |
| meshoptimizer | 1.3.0 | MIT |
| sharp | 0.35.6 | Apache-2.0 (its bundled libvips is LGPL-3.0-or-later; used as a separate library at build time, never shipped) |

The runtime decoder (`three/examples/jsm/libs/meshopt_decoder.module.js`) comes with three.js
(MIT).
