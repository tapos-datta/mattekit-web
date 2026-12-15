# MatteKit Web

Local in-browser edge refinement and foreground color decontamination for segmentation masks. For iOS and macOS, use the Swift package [MatteKit](https://github.com/tapos-datta/MatteKit).

**[Open the live demo](https://tapos-datta.github.io/mattekit-web/)** in a browser with WebGPU. Your photos stay on your device.

[![The demo: the same cutout without MatteKit on the left and with MatteKit on the right, on a dark background](docs/images/demo.jpg)](https://tapos-datta.github.io/mattekit-web/)

## Examples

Each photo is cut out with the same mask twice and shown over a new plain color. "Mask only" is the photo multiplied by the mask, with its original edge colors. "Mask + MatteKit" is the output of this library with default settings. The close-ups are where the two differ most.

![Curls on a light wall: the pale rim of the wall is gone after MatteKit](docs/images/example-curls-light-wall.jpg)

![Sunlit curls: the yellow light at the edge is reduced after MatteKit](docs/images/example-sunlit-curls.jpg)

![Black hair in the wind: the pale background in the strands is gone after MatteKit](docs/images/example-black-hair-wind.jpg)

### Limits

MatteKit changes colors, not the mask. An object that the mask includes, such as a twig or a blade of grass, stays in the cutout. In strong motion blur, part of the edge can turn gray:

![Flying red hair: the blurred edge at the top right turns gray after MatteKit](docs/images/example-flying-red-hair.jpg)

The demo application contains these photos and two more. All photos are CC0; see the [credits](apps/web/src/assets/samples/CREDITS.md).

## Workspace Layout

```text
mattekit-web/
├── packages/
│   └── mattekit/    # Zero-dependency TypeScript library for browsers (WebGPU, WebAssembly, Canvas)
├── apps/
│   └── web/         # Local Vite + TypeScript web application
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

```bash
pnpm package       # Test, build, and write release/mattekit-<version>.tgz
```

Copy the file to the other project and install it, for example with `npm install ./vendor/mattekit-0.1.0.tgz`. The [library guide](packages/mattekit/README.md) describes the API. `pnpm package` installs the file in a temporary project and tests it there.

For a new version, change `version` in `packages/mattekit/package.json` and `MATTEKIT_VERSION` in `src/index.ts`, and add an entry to the [changelog](packages/mattekit/CHANGELOG.md).

## Project Documentation

- [GOAL.md](./GOAL.md): Project goal, MatteKit 0.4.0 parity requirements, and milestones.
- [ENGINEERING_STANDARDS.md](./ENGINEERING_STANDARDS.md): Engineering and code quality standards.

## License

[MIT](LICENSE)
