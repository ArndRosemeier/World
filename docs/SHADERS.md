# Shaders

Arnd (2026-12-04): shader counts spiralled in earlier games; he wants them **drastically** fewer, ideally under ten,
by making shaders parameterized rather than by budgeting them. The design (proposal doc, "Under ten shaders"): one
shader per *job*, not per *look*: surface, ground, blended, depth, sky, blur, AO, composite. A look is data.

## The proof: the surface shader (`src/app/surface/`)

| Piece | File | What it does |
| --- | --- | --- |
| Look table | `looks.ts` | Each look is a row of a float texture: colour, roughness, metal, clear coat, sheen, emissive, alpha cut, an albedo layer, up to 4 pattern layers (an opcode and its numbers). A new look is a row, never a shader. |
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

Measured in the cloud (SwiftShader, 2026-12-04), 20 looks, 244 objects the classic way:

| | classic | surface |
| --- | --- | --- |
| shaders built | 41 (21 material, 20 shadow) | 3 (2 material, 1 shadow) |
| draw calls | 489 | 27 |
| warm-up | 1.9 s | 1.1 s |
| frame (software GPU) | 1.16 s | 1.74 s |

The software GPU runs every branch of the pattern loop for every pixel, so its frame time says little about a real
GPU's; that needs a measurement on a graphics card.

## Traps

- **A node first read inside a branch is declared there.** The surface read `normalWorld` first inside its pattern
  loop's `If`; the lighting read it after, unset wherever the branch did not run: no sun, no shadows on every look
  without a moss layer. Read such nodes into a `toVar()` before the loop.
- **A material's `setupPosition` is not the shadow pass's.** The shadow pass draws with its own material and borrows
  only the position node: skinning and placement go in `positionNode`, or casters stand at the origin.
- **Instanced attributes in separate buffers run out**: 7 vertex attributes and 6 instance attributes were 13 buffers,
  past WebGPU's 8; interleave them.
