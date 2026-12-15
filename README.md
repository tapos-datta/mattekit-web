# MatteKit Web

Local in-browser edge refinement and foreground color decontamination for segmentation masks.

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

Open the printed address in a browser with WebGPU. The app starts with a sample. Drop a photo and its mask, change the settings, and download the cutout as a PNG. A photo that needs more than 4 GB of GPU memory is refined at a reduced size only after you accept it.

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

## Sample Images

`apps/web/src/assets/sample-photo.jpg` and `sample-mask.png` are reduced copies of image `40582488762_3ff469cfd2_o` from the [PPM-100](https://github.com/ZHKKKe/PPM) dataset. The mask has the [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) license, which does not permit commercial use. The photo is from Flickr, under a Creative Commons license that permits commercial use and changes.

## Project Documentation

- [GOAL.md](./GOAL.md): Project goal, MatteKit 0.4.0 parity requirements, and milestones.
- [ENGINEERING_STANDARDS.md](./ENGINEERING_STANDARDS.md): Engineering and code quality standards.
