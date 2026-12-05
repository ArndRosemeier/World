# Shaders

Arnd (2026-12-04): shader counts spiralled in earlier games; he wants them **drastically** fewer, ideally under ten,
by making shaders parameterized rather than by budgeting them. The design (proposal doc, "Under ten shaders"): one
shader per *job*, not per *look*: surface, ground, blended, depth, sky, blur, AO, composite. A look is data.

## The proof: the surface shader (`src/app/surface/`)

| Piece | File | What it does |
| --- | --- | --- |
| Look table | `looks.ts` | Each look is a row of a float texture: colour, roughness, metal, clear coat, sheen, emissive, wind sway, alpha cut, an albedo layer, up to 4 pattern layers (an opcode and its numbers). A new look is a row, never a shader. |
| Patterns | `patterns.ts` | The pattern layers' masks (fbm, moss, strata, cells, stripes): one function for the surface (picked by opcode at run time) and for per-look materials. |
| Albedo array | `textures.ts` | Every picture is a layer of one 2D array texture, read by number. |
| Bone table | `bones.ts` | Every skeleton's pose as rows of a float texture; an instance names its first row. No SkinnedMesh. |
| One layout | `mesh.ts` | Every mesh carries the same attributes, interleaved in one buffer (vertices) and one (instances): WebGPU allows 8 vertex buffers. |
| The shader | `surface.ts` | Skins and places in its position node (so the shadow pass borrows it), then reads the look's row and runs its pattern layers in a loop. |

The bench (`shaders.html`, `src/app/bench/`) draws one village both ways in one go (`?mode=` or `#classic`/`#surface`
for one): the surface, and one material per look with InstancedMesh and a SkinnedMesh per posed copy. Frames are
timed until the GPU has finished them (WebGPU: `onSubmittedWorkDone`; WebGL 2, `?gl` or where WebGPU is missing:
a pixel read back), so the screen's refresh caps neither. `npm run dev`, then `npm run bench:shaders` (headless,
prints the numbers; `BENCH_GPU=1` on a machine with a graphics card). Built as a static page it also runs as a
claude.ai artifact ("World shader bench"), for a look on any computer.

Measured on Arnd's PC (2026-12-04: WebGPU, NVIDIA Blackwell, 2802×1932; frames timed until the GPU finished them),
20 looks, 244 objects the usual way:

| | one material per look | surface |
| --- | --- | --- |
| shaders built | 41 (21 material, 20 shadow) | 2 (1 material, 1 shadow) |
| draw calls | 489 | 83 |
| warm-up | 1.44 s | 1.13 s |
| frame | 5.9 ms | 3.1 ms |

On a real GPU the one big shader costs nothing visible: the frame is half as long, mostly from far fewer draws. The
cloud's software GPU (SwiftShader) runs every branch of the pattern loop for every pixel and makes the surface look
1.5× slower there (1.7 s against 1.1 s a frame); its frame times say nothing about a graphics card.

## The view on the set (2026-12-04)

World's view draws with three material shaders and three's output transform, whatever is in sight:

| Shader | Kind | Draws |
| --- | --- | --- |
| ground | `GROUND` (`src/app/materials.ts`) | the land's tiles and the open sea (the sea carries the ground's attributes: its colour, no plants); near the eye six pictures (texgen's natural ground, one texture array of colours and one of normals and relief: 12 samples a pixel), blended by the fields' shares in patches (a tile of noise, one sample: no noise computed per pixel) and their relief; the fields from the same samples (the grass and mud pictures tinted again, furrows computed: no new sample) (2026-12-04, ledger rows 40, 41, 43) |
| surface | `SURFACE` (`src/app/materials.ts`; the shader is `@futuremagic/stage`'s `Surface`) | every marker (agents, places, animals, people and huts far off, dragons), the huts, trees and shrubs near the eye (their looks in `src/app/looks.ts`), and the people near the eye: Actors' crowd figures (0.40.0) draw through `SURFACE_TABLES`, their hair layers of its albedo array, their poses frames of its atlas, their colours rows of its palette; and the animals near the eye: the library's animals baked into those crowd figures (Actors 0.41.0 `addLibrary`), their coats layers of its albedo array (2026-12-05, ledger row 44) |
| glow | `GLOW` (`src/app/materials.ts`) | the overlays' dots (`src/app/overlay.ts`): an instanced quad each, a fixed size in pixels, blended over the view, not lit, not tone-mapped; a camp's ring (a strength below 0). Its own shader because it is a job the surface cannot do: blended light, sized on the screen (2026-12-04, ledger row 39) |
| outputColorTransform | three's | tone mapping and sRGB |

Census in a village up close (seed 1, year 6, `npm run check:shaders`, SwiftShader): before, 10 builds (terrain, sea
twice, hut, marker four times alike, crowd figure, the output transform); after, 4, none built twice; with the crowd figures on the surface (Actors 0.40.0), 3.

Held by two checks: the guard `material` (tools/guards/rules.json) fails on a material made outside `materials.ts` (the
bench excepted); `npm run check:shaders` opens the view in a village and
fails on a shader outside the set or one built twice alike (a slow check, about 4 minutes on SwiftShader).

What the surface gives a new thing without a new shader: a look row (colour, roughness, metal, clear coat, sheen,
emissive, wind sway and flutter, translucency, alpha cut, an albedo layer, 4 pattern layers), per-vertex colour, look
and wind weight (`sway`), per-instance matrix, tint, skeleton and range from the eye (`writeRange`: near its edges a
dithered crossfade, far off whole instances thinned one by one), and back faces as triangles of their own
(`Piece.twoSided`; a double-sided material would be another shader). The surface lives in @futuremagic/stage since
2026-12-04 (the paths above are the bench's, from before the move); World's tables are `SURFACE_TABLES`
(`src/app/materials.ts`), its wind vegetation's `swayed`.

The trees near the eye (2026-12-04) are the surface too, no shader of their own: bark and leaf cards are looks with
pictures (vegetation's textures painted into kept albedo layers, mipmapped), a leaf card's alpha held up in the small
mips and lowered edge-on, a far crown a picture-less look whose cut makes a ragged rim; light through leaves is the
look's translucency.

## Traps

- **A node first read inside a branch is declared there.** The surface read `normalWorld` first inside its pattern
  loop's `If`; the lighting read it after, unset wherever the branch did not run: no sun, no shadows on every look
  without a moss layer. Read such nodes into a `toVar()` before the loop.
- **A material's `setupPosition` is not the shadow pass's.** The shadow pass draws with its own material and borrows
  only the position node: skinning and placement go in `positionNode`, or casters stand at the origin.
- **A TSL `select` on a comparison of an attribute read in the fragment went wrong.** The glow's ring (`iGlow.w < 0`)
  drew as a filled square on SwiftShader; a float from `step` and `mix` instead of `select` draws it right. And WGSL's
  `pow` is undefined for a negative base: square a difference by multiplying it.
- **Instanced attributes in separate buffers run out**: 7 vertex attributes and 6 instance attributes were 13 buffers,
  past WebGPU's 8; interleave them.
