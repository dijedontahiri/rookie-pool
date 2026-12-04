# ROOKIE venue artist sources

The editable pool and snooker sets live under `/Volumes/External SSD/ROOKIE/Art/pool` and `/Volumes/External SSD/ROOKIE/Art/snooker`. Each contains a standalone GLB, a packed Blender source, a physical profile, independent re-open evidence and three fixed game-camera renders. The output manifest gives file sizes, SHA-256 digests and the exact source digests used for each build.

The other two full sets are under `/Volumes/External SSD/ROOKIE/Art/venues/foundry` and `/Volumes/External SSD/ROOKIE/Art/venues/arena`, each with its own pool, snooker and lighting folders. Set `ROOKIE_ART_VENUE=foundry` or `ROOKIE_ART_VENUE=arena` when running `export.mjs` or `validate-glbs.mjs`. The default is the original club. The Blender surface baker reads the venue identifier from the packed scene. It writes a room-specific cloth map and floor map alongside the runtime textures and keeps raw lighting passes in that venue's external lighting folder.

After a physical room change, export the room, regenerate its cloth and floor maps, and install its two calibrated `.env` outputs per sport. A final export with `ROOKIE_BAKE_PROBES=preserve` includes the shipping inputs without feeding the new reflection back into another capture. Run the Khronos validator against that export. Each venue has its own manifest and conformance receipt in this directory.

Open either `Velvet-*.blend` in Blender. The outliner separates room architecture, table fittings, balls, cue, lights, cameras and reference empties. Table parts retain their original names before the runtime batches by material. The cloth is centred at the origin. Blender uses metres, +X across the width, +Y toward the foot and +Z upward. Timeline markers 1, 2 and 3 select Broadcast, Overhead and Cue. Enable the TableCollisionDebug collection to inspect the pocket centres, drop lines, rail/jaw endpoints and spots.

The procedural PBR material definitions live in `../src/materials.ts`, `table.ts`, `pieces.ts`, `venue.ts` and `furnishings.ts`. The packed image nodes in Blender remain editable. Raytraced rendering in Blender and the game’s PBR renderer use different light transports. The fixed QA JPEGs show the game’s exact lights and reflection probes from the artist build.

## Rebuild the two tables

Use Blender 4.5.14, the project’s pinned Vite and Babylon 9.37.1, Chrome and the matching official Babylon serializer. The first acquisition of the serializer is a separate production-tool step. A verified 339 KB tarball is retained in the external Art/tools directory. The exporter itself runs offline, verifies its SHA-512 and serves only its isolated authoring build over a temporary ephemeral loopback port.

```sh
node packages/renderer/authoring/export.mjs
```

Set `ROOKIE_ART_DIR`, `BLENDER_BIN` or `ROOKIE_SERIALIZERS_TGZ` to use another output location or local installation. The default Blender is the existing installation under `/Volumes/External SSD/Apps/Blender-4.5.14`. The pinned tarball is [the official npm package](https://registry.npmjs.org/@babylonjs/serializers/-/serializers-9.37.1.tgz). Both profiles must complete verification before previous art files are replaced. The exporter freezes the compiled source revision, records its SHA-256s, closes its local HTTP listener and cleans its temporary build. It reports any files edited in the live source tree after compilation.

Blender independently imports the GLB, packs images, saves the editable source, reopens it and checks all reference transforms, playing width and length, the ball geometry’s radial error and each collider nose endpoint against an actual table vertex. glTF triangle fronts are aligned to the authored vertex normals for path-traced editing. Blender verifies that the bed, rug and parquet all face upward. The fixed cameras must point along the game camera’s direction, texture images must open from their packed contents, and all ball IDs must be present. These checks establish the digital model’s fit to the selected physics profile. Real-table calibration is recorded separately in `packages/physics/VERIFICATION.md`.

## Scanned venue furnishings and offline occlusion

The game ships two 3D scans from Poly Haven under CC0-1.0. The Mid Century Lounge Chair is by Kuutti Siitonen. Sofa 02 is by Kirill Sannikov. The source file URLs, checksums and resulting GLB dimensions are in [venue-props.json](venue-props.json). The local license copy is in [licenses/CC0-1.0.txt](licenses/CC0-1.0.txt). [Lounge chair](https://polyhaven.com/a/mid_century_lounge_chair) · [Settee](https://polyhaven.com/a/sofa_02) · [Poly Haven license](https://polyhaven.com/license)

Each shipping GLB contains a tangent normal, color and packed AO/roughness/metalness atlas. The source conversion keeps the seat facing glTF +Z, uses real metres and puts its origin at floor centre. The chair has 4,500 triangles and the settee has 2,728. The contact mask is baked from the shipped mesh using a deterministic 112-ray cosine-weighted hemisphere per floor texel. Its world-space dimensions and data are in [floor-ao.json](floor-ao.json). Runtime furniture placement shares geometry, materials and textures across lounge chairs.

```sh
python3 packages/renderer/authoring/venue_sources.py "/Volumes/External SSD/ROOKIE/Art/source"
blender --background --factory-startup --python-exit-code 1 --python packages/renderer/authoring/venue_props.py -- "/Volumes/External SSD/ROOKIE/Art/source" "$PWD/packages/renderer/assets"
blender --background --factory-startup --python-exit-code 1 --python packages/renderer/authoring/floor_ao.py -- "$PWD/packages/renderer/assets"
blender --background --factory-startup --python-exit-code 1 --python packages/renderer/authoring/prop_review.py -- "$PWD/packages/renderer/assets" "/Volumes/External SSD/ROOKIE/Art/venue-props.jpg"
```

The furniture conversion uses the macOS `sips` utility to downsample source images. Reuse the retained, checksum-verified inputs under `Art/source` for offline conversions. The download helper requires Internet access when acquiring a source file. All graphics assets used in play are bundled locally.

## Cloth and floor illumination

Each sport has separate Cycles receivers for the cloth and room floor. The cloth map is 1024 × 512 and the floor is 1024 × 1024. Each PNG contains an 8-bit linear multiplier. Half-resolution versions and the unfiltered float32 diffuse-indirect and visibility passes are retained under `Art/lighting`. File digests, metric receiver bounds, transport parameters and measured values are in [surface-lighting.json](surface-lighting.json).

The UV bake uses a pure white diffuse receiver, 20 path samples and three diffuse bounces. Its room contains the closed camera-cutaway walls, modeled window apertures, overhead fixtures and all three scanned seats. The moving balls, cue and authored contact decals are excluded. Each overhead rectangle emits immediately below its opal face. A second pass measures hemispherical visibility with 18 samples per evaluation and a reach of 0.24 m on the bed or 1.10 m on the floor. Direct lighting remains in the runtime PBR lights.

The indirect field is smoothed and normalized against its 90th percentile. The bed reference uses the inner 76% of its length and 66% of its width to exclude its covered margins. The ambient multiplier is `1 − wI × (1 − clamp(indirect/P90, 0, 1)) − wA × (1 − visibility)`. For cloth, wI is 0.24 and wA is 0.45. For floor, wI is 0.34 and wA is 0.43. The runtime binds the result as a linear ambient texture with analytical-light impact 0.42. Its floor UV2 uses `U = 0.5 + tableV/length`, `V = 0.5 + tableU/width` and the cloth already has the same projection. The top row of each PNG lies on the table’s positive U side. The furniture decals add a low residual at the finest contact edges.

Regenerate after changing the static geometry, lights, materials or furniture poses. From the repository root with Blender available as `blender`:

```sh
art="/Volumes/External SSD/ROOKIE/Art"
ROOKIE_BAKE_PROBES=0 node packages/renderer/authoring/export.mjs
for sport in pool snooker; do
  blender --background --factory-startup "$art/$sport/Velvet-$sport.blend" --threads 3 --python-exit-code 1 --python packages/renderer/authoring/bake_surfaces.py -- "$sport" "$PWD/packages/renderer/assets" "$art/lighting" || exit 1
done
node packages/renderer/authoring/export.mjs
```

The last export packs the finished runtime maps into the GLB and editable Blender files. The lighting receipts retain the hash of the input Blender scene and a constructor/asset digest with these four generated light maps excluded. Each bake uses a fresh neutral receiver and disconnects glTF occlusion inputs.

## Reflection review

The full export captures two 640 × 320 Cycles equirectangular images. The ball probe sits 0.18 m above the cloth. The general probe sits in the playing aisle 0.97 m across the long cushion and 1.35 m above the floor. Both include the complete room and furniture. Blender camera markers are unbound before assigning the probe. The camera faces +X, with image-right toward Babylon +Z. Rectangular light-source geometry remains visible in the upper hemisphere. For each sport, `venue-bounce.hdr/.env` preserve the raw room capture. The two `matched-*.env` candidates blend this measured room response with the original receiver-specific studio lighting. The room contributes 67% of the general probe and 92% of the phenolic probe after matching the reference’s solid-angle-weighted mean. The phenolic candidate also matches the steep lower hemisphere to the game’s existing baize exposure, with a smooth transition through the horizon. The corresponding full-sphere HDRs, measured means and peaks, and fixed-camera comparison frames are in the sport’s Art folder. `probe-calibration.json` records the calibration used for that export.

The full export requires the original verified Studio Small 08 HDR at `Art/source/studio_small_08_1k.hdr` with MD5 `de3ba64222895aca876b1d1c2e0cf81a`. The shipping renderer selects its probes independently. [Studio Small 08](https://polyhaven.com/a/studio_small_08)


## Portable file conformance

Run `node packages/renderer/authoring/validate-glbs.mjs` to check the saved GLBs with the pinned Khronos glTF Validator 2.0.0-dev.3.10. It uses the verified package retained under `Art/tools` and deletes its temporary extraction. The exported index winding and normals agree, and each normal-mapped primitive carries an explicit orthonormal tangent frame. The validator recorded zero errors and zero warnings for both files. Its informational messages include extension coverage, unused UV sets and non-power-of-two textures. [GLB and reflection checksums](conformance.json)

The runtime uses the per-sport gallery and phenolic environments at zero additional rotation. `cloth_reflection.py` traces the lower-hemisphere rays from the centre of a resting ball back into the 180 mm table capture. The exporter filters this receiver-specific HDR into the phenolic environment. The gallery uses the original camera height. The matching GLB validation checks both resulting environment files against the runtime bytes.


For a release that retains its approved environment files while revising presentation details, use `ROOKIE_BAKE_PROBES=preserve node packages/renderer/authoring/export.mjs`. This refreshes editable geometry and the three actual game-camera captures. It independently hashes the retained radiance masters and verifies that both matched cubes for each sport equal the bytes selected by the runtime. The receipt records the source-constructor digest used for the light capture. Blender also checks the four pool or eight snooker foot-contact patches against their respective leveler or leg centers.

The independent Blender reopen also compares all ball centres with the canonical starting layout to within 1 µm. It measures 30 adjacent pairs in each five-row pack. The pool release uses tangent object balls. The snooker reds retain their 80 µm setup separation. Each art profile’s validation record contains the measured gap range.

The current artist sets include the canted window bay, sash bars, stone seat, iron balustrade, end glazing and six separate number reels in their case. Both assemblies share the exterior texture in the runtime inventory. The domestic seating sits in the side alcoves. Each sport has its own rebuilt gallery and table-height reflection captures and cloth and floor bakes. The per-sport reopen measurements include editable object counts, table dimensions, rack spacing and the maximum distance between the mesh nose and the collision profile. Both GLBs are checked by the pinned validator. [Reopen measurements](manifest.json) · [GLB receipts](conformance.json) · [Lighting receipts](surface-lighting.json)

The club also has four wall-elevation receivers per sport. `wall_visibility.py` casts 32 cosine-weighted visibility rays and samples the three window openings against the furnished Blender scene. The texels share physical coordinates across the dado, mouldings and plaster. To regenerate, pass the sport and runtime asset directory after Blender’s `--` separator, as for the surface baker.

### Pocket visibility and wool

After changing a pocket’s heel, throat, net or rolled rim, run Blender on that sport’s saved scene for each venue with `--python bake_pocket_light.py -- SPORT RENDERER_ASSETS`. To bake directly from current runtime geometry, start the renderer probe and run `node packages/renderer/authoring/pocket-mesh.mjs SPORT TABLE_MESH.json`. Pass the mesh path as the last argument after `SPORT RENDERER_ASSETS` when running the Blender script. The script traces 48 sky samples and 48 area-weighted samples across the venue’s emitting surfaces at each of 50,004 lattice positions. It writes the side and corner volumes used for all six openings. Re-export both sport masters once these maps are frozen.

`node mill-cloth.mjs PATH_TO_CABAN_DIFF_1K.jpg` verifies the source photograph and regenerates the 768 px wool colour map. In the same directory, `node brush-nap.mjs` uses FFmpeg and cwebp to lay those fibres in one direction and produce the matching snooker colour and normal maps. Both maps tile around the bed and cushion crowns. [Graphics inventory](../assets-manifest.json)


### Clubhouse camera and cue finishes

The home camera uses the current room, lights and ball positions. To reproduce the cold-start still and the two silent settings previews, run the renderer probe and set `ROOKIE_FILM_DIR` to a render folder on the external SSD before running `node packages/renderer/authoring/home-film.mjs`. The encoder receives 91 actual frames at 1920 × 1080. The published still is the settled camera position. The ash and maple cue relief maps are derived from their licensed veneer scans by `shaft_finish.py`.
