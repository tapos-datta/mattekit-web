# MatteKit Web

Local in-browser edge refinement and foreground color decontamination for segmentation masks. For iOS and macOS, use the Swift package [MatteKit](https://github.com/tapos-datta/MatteKit).

**[Open the live demo](https://mattekit.dattavision.com)** in a browser with WebGPU. Your photos stay on your device.

[![The demo: the same cutout without MatteKit on the left and with MatteKit on the right, on a dark background](docs/images/demo.jpg)](https://mattekit.dattavision.com)

## Examples

Each photo is cut out with the same mask twice and shown over a new plain color. "Mask only" is the photo multiplied by the mask, with its original edge colors. "Mask + MatteKit" is the output of this library with default settings. The close-ups are where the two differ most.

![Curls on a light wall: the pale rim of the wall is gone after MatteKit](docs/images/example-curls-light-wall.jpg)

![Sunlit curls: the yellow light at the edge is reduced after MatteKit](docs/images/example-sunlit-curls.jpg)

![Black hair in the wind: the pale background in the strands is gone after MatteKit](docs/images/example-black-hair-wind.jpg)

### Limits

MatteKit changes colors, not the mask. An object that the mask includes, such as a twig or a blade of grass, stays in the cutout. In strong motion blur, part of the edge can turn gray:

![Flying red hair: the blurred edge at the top right turns gray after MatteKit](docs/images/example-flying-red-hair.jpg)

The demo application contains these photos and two more. All photos are CC0; see the [credits](apps/web/src/assets/samples/CREDITS.md).

## Quick Start

```ts
import { MatteProcessor } from 'mattekit';

const processor = await MatteProcessor.create(); // create once, reuse across photos
const result = await processor.refine(photo, mask);
const png = await result.toPngBlob(); // full size, straight alpha

result.dispose();
processor.dispose();
```

`photo` and `mask` can be an `ImageBitmap`, `HTMLImageElement`, `HTMLCanvasElement`, `OffscreenCanvas`, `ImageData`, or `VideoFrame`. To connect a segmentation model (such as ONNX Runtime Web, Transformers.js, or MediaPipe), implement `MaskProvider` and call `processor.cutout(photo, provider)`. See the [library guide](packages/mattekit/README.md) for full API options, cancellation, and error handling.

## Architecture and Pipeline

`MatteEngine` runs all stages in linear light on `rgba16float` textures (with `r32float` / `rgba32float` for guided-filter statistics) behind an internal `GpuBackend` interface:

1. **Upload and mask preparation:** Converts the photo to linear sRGB or Display P3, reads the mask as stored values (no sRGB transfer) using `maskChannel` (`automatic`, `red`, or `alpha`), and optionally applies a guided filter, morphology (`edge.shift`), feathering (`edge.feather`), or `inwardFeather`.
2. **Foreground color decontamination:** Estimates clean subject colors at semi-transparent edge pixels using either `ConsistentColors` (default, using pull-push hole filling) or two-pass `BlurFusion`.
3. **Edge tinting:** Optionally shifts edge hue toward nearby opaque subject pixels (`edgeTint`).
4. **Output:** Produces a full-resolution cutout (`toPngBlob()`, `toImageData()`), final mask (`toMaskImageData()`), and optional unmasked clean foreground (`toForegroundImageData()`).

All GPU textures are reused through a size-and-format pool, and each `MatteProcessor` executes refinements serially in FIFO order so peak GPU memory stays bounded.

## Browser Compatibility and Privacy

- **WebGPU required:** Runs in browsers with WebGPU in a secure context (`HTTPS` or `localhost`). Verified in Chromium on macOS; Safari, Firefox, and mobile browsers are not yet formally tested.
- **Server-safe import:** Importing `mattekit` in SSR or Node is safe; `MatteProcessor.create()` rejects with `MatteError` (`code: 'webgpuUnavailable'`).
- **Local-first privacy:** All image decoding, GPU refinement, and PNG encoding execute inside the browser. No user images or masks are uploaded.

## Workspace Layout

```text
mattekit-web/
├── packages/
│   └── mattekit/    # Zero-dependency TypeScript library for browsers (WebGPU, Canvas)
├── apps/
│   └── web/         # Local Vite + TypeScript demo application
├── docs/            # Technical notes and README comparison images
└── e2e/             # Playwright browser end-to-end tests
```

## Prerequisites

- Node.js 20 or newer
- pnpm 12 (`corepack enable pnpm`)

## Installation

```bash
pnpm install
```

Install the Chromium browser for Playwright end-to-end tests once:

```bash
pnpm exec playwright install chromium
```

## Development

Build the core library once, then start the local web application:

```bash
pnpm --filter mattekit build
pnpm dev
```

Open the printed address in a browser with WebGPU. The app starts with a sample. Set "Compare" to "Mask only" to see the same cutout without MatteKit beside the result. Drop a photo and its mask, change the settings, and download the cutout as a PNG. A photo that needs more than 4 GB of GPU memory is refined at a reduced size only after you accept it.

## Build, Typecheck, and Lint

```bash
pnpm build         # Build packages/mattekit and apps/web
pnpm typecheck     # Run strict TypeScript checks across all packages
pnpm lint          # Run ESLint across the repository
pnpm format:check  # Check Prettier formatting
pnpm format        # Format files with Prettier
```

## Testing

```bash
pnpm test          # Run Vitest unit tests in all packages
pnpm test:gpu      # Run only the GPU parity tests
pnpm test:e2e      # Run all Playwright browser tests
```

## Use the Library in Another Project

`mattekit` is currently distributed as a private `.tgz` archive (`"private": true`) until the API stabilizes in downstream projects; public npm publishing is planned after that.

```bash
pnpm package       # Test, build, and write release/mattekit-<version>.tgz
```

Copy the file to the other project and install it, for example with `npm install ./vendor/mattekit-0.1.0.tgz`. The [library guide](packages/mattekit/README.md) describes the API. `pnpm package` installs the file in a temporary project and tests it there.

For a new version, change `version` in `packages/mattekit/package.json` and `MATTEKIT_VERSION` in `src/index.ts`, and add an entry to the [changelog](packages/mattekit/CHANGELOG.md).

## Project Documentation

- [packages/mattekit/README.md](./packages/mattekit/README.md): Complete TypeScript API guide, configuration options, memory estimation, and error handling.
- [docs/why-cutouts-have-color-halos.md](./docs/why-cutouts-have-color-halos.md): Technical explainer on segmentation vs alpha matting vs foreground color decontamination.
- [GOAL.md](./GOAL.md): Project goal, MatteKit 0.4.0 parity requirements, and milestones.
- [ENGINEERING_STANDARDS.md](./ENGINEERING_STANDARDS.md): Engineering and code quality standards.

## Contributing

1. Run `pnpm typecheck`, `pnpm lint`, and `pnpm test` before opening a pull request.
2. Run `pnpm test:e2e` locally on a machine with WebGPU support (GitHub Actions runners do not have a GPU).
3. Keep `packages/mattekit` free of runtime third-party dependencies and match the CPU reference parity tolerances defined in [AGENTS.md](./AGENTS.md).

## License

[MIT](LICENSE)
