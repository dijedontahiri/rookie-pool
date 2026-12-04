# ROOKIE art and audio

The home screen and playing cameras share one three-dimensional room. The cold-start photograph and the silent settings preview were captured from the same game camera. The ball positions, table fittings, cloth, cue, furniture, windows and broadcast fixtures are rendered during play.

| Component | Shipped production work |
| --- | --- |
| Pool | Nine-foot playing bed, real drop chords and jaw centres, curved wrapped cushions, recessed lined wells, leather-clad saddles with a brushed nickel perimeter, pearl sights, recessed steel rail fixings and a panelled walnut pedestal cabinet |
| Snooker | Twelve-foot playing bed, separate rounded jaw profile, eight fluted hardwood supports, brass collars, stretched vegetable-tan saddles, burnished hide linings and braided collection nets fastened below the leather sleeves |
| Cues | Tapered maple pool cue and ash snooker cue, shaft relief and roughness derived from the respective veneer scans, layered leather tips, rubbed chalk crowns and turned ferrules, sport-specific joints and butts. The visual bridge adjusts to clear rails and balls. |
| Club | Three-sided sash bay, terrace with ironwork and three-dimensional bay laurels, stone window seat, end windows, six working scoring drums, recessed arched cue cases, coffered ceiling, pleated reading lamp, parquet and wool. Two modified CC0 furniture models have embedded colour, roughness, ambient occlusion and normal maps. |
| Lighting | Three spun enamel shades in the club, louvred softboxes in the arena and suspended strips in the foundry, reading lamp and sconces, moving ball shadows, contact relief and sport-specific Cycles cloth and floor lighting |
| Presentation | Original club mark, self-hosted Instrument Sans, a live clubhouse arrival, sport-specific score graphics, close-camera depth of field, trace-sampled ball motion blur and broadcast replays |
| Audio | The original ROOKIE27 sound bank includes cue strikes, ball contacts, cushion rebounds, pocket returns, room tone and twenty spoken match calls. Both ship as local WAV files and are timed to the shot trace. |
| Foundry Hall | Metric brickwork and concrete scans, steel glazing frames, a raised yard gantry and a distant courtyard, column bases with anchor bolts, heating manifolds, roof trusses, concrete joints and inset drain gratings. |
| Meridian Arena | Textile playing floor, raked seating, handrails, stair lights, acoustic wall panels, pleated stage masking, a timber and bronze entrance with a leaded fanlight, upholstered folding seats and overhead softboxes, television cameras and an illuminated score display that reads the live match. |

The six combinations of venue and table have separate reflection maps for the room and the balls, plus separate cloth, floor and pocket lighting bakes. The material inventory records the source hashes, colour spaces, encodes and physical repeat sizes. [Scans and courtyard sources](../packages/renderer/authoring/venue-surfaces.json)

Use the [runtime inventory](../packages/renderer/assets-manifest.json), [furniture provenance](../packages/renderer/authoring/venue-props.json), [authoring notes](../packages/renderer/authoring/README.md) and [audio manifest](../packages/audio/manifest.json) for sources, processing and verification. The distributable notices ship in the offline pack. Authoring renders, independent Blender files and complete assembled interchange models live on the external art volume. Published game resources are self-contained.

Dijedon Tahiri produced the sound bank with ElevenLabs and supplied the mastered WAV files for this release. The original Daniel broadcaster calls and all table effects play locally. The public [audio inventory](../packages/audio/manifest.json) identifies each take by SHA-256. The build requires no speech service, authoring account or API key.

Andreas Mischok’s Cambridge panorama supplies the distant exterior. The 4096 × 2048 grade sits beyond the modeled stone and ironwork and is bundled for offline play. Both sports use the same exterior orientation. The source digest, processing and distribution licence are recorded with the texture. [Cambridge](https://polyhaven.com/a/cambridge) · [Poly Haven CC0 licence](https://polyhaven.com/license) · [Asset inventory](../packages/renderer/assets-manifest.json)

The two cloth finishes use a cooler blue-green for the pool bed and a warmer green for the snooker nap. The polished phenolic ball material carries the close highlights and numbered medallions through the simulated rotation. Pool cloth and phenolic ball finishes were checked against the manufacturers’ material descriptions. [Iwan Simonis pool cloth](https://iwansimonis.com/pool-cloth/) · [Aramith ball specifications](https://aramith.com/general-specifications/)

## Cup collection and cue workshop

The Vardar Open, Sheffield Silver and Osaka Masters have separately modelled awards with finished inner walls, handles or blades, engraved plates and bevelled plinths. The Blender source builds the original objects, merges the playable inspection geometry by material and lights the photographs. The three short camera moves are rendered from that same collection. Each camera starts at a different azimuth and settles on its corresponding still. The runtime stops each film at its final frame and uses the photograph when reduced motion is enabled. In trophy inspection, the Babylon camera responds to dragging and arrow keys, then stops rendering at rest. [Blender source](../packages/renderer/authoring/circuit/collection.py) · [Interactive studio](../packages/renderer/src/trophy-studio.ts)

The house, Meridian, Tideline and Nocturne photographs and the two playable cue types share the finish catalogue. Their materials change the shaft, butt, inlays, grip and joint. Equipment selection never enters the accepted shot command. The flag atlas uses the MIT-licensed artwork in flag-icons 7.6.0. All country and region artwork ships in the offline download. [Catalogue](../packages/club/finishes.json) · [Cue materials](../packages/renderer/src/cue-finish.ts) · [Flag licence](../packages/club/FLAG_LICENSE.txt)

## Matchplay materials

Velvet Club’s original pool cabinet has swept cross-table pedestals, walnut rail caps, brushed metal pocket saddles, rolled leather lips and a working ball-return display. Pool and snooker have independent pocket meshes. Each has an 8 mm, two-channel visibility field sampled from its editable Blender table, including the cushion heels, slate and liner. It shades the fall of the ball as well as the pocket surface.

Pool uses a tight worsted weave. Snooker has a directional colour and relief pair made from the same neutral wool photograph. The fibre runs along the bed and folds around each cushion nose. The rail grain continues over the crown. The snooker leather throat opens into a linen catch and runner. The 8 mm lighting field for the new throat was traced against 27,551 triangles from the game table. [Snooker cloth reference](https://strachan.co/snooker-cloth/) · [Source scans and shipping hashes](../packages/renderer/assets-manifest.json)

The six ball reflection maps retain each room's upper lighting. The cloth in the lower hemisphere is reprojected to the height of a resting ball before material filtering. The pool cue ball has six equal surface markings that rotate with the solver. Ball contact shadows use the diffuse sphere-over-plane response and share a single draw call. The satin parquet uses the wood scan's occlusion and roughness. [Reflection and pocket authoring](../packages/renderer/authoring/README.md)
