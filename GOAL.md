# MatteKit Web: Project Goal and Requirements

## 1. Project Goal

MatteKit Web is a local, in-browser TypeScript and GPU port of MatteKit 0.4.0. It performs edge refinement and foreground color decontamination for any segmentation mask directly in a web browser, with no server and no cloud uploads.

The product is the library. The workspace has two parts:

1. **`packages/mattekit`**: The product. A zero-dependency TypeScript and WebGPU library that mirrors the MatteKit 0.4.0 public API and numerical behavior.
2. **`apps/web`**: A demo that explains the library with sample photos, a comparison of the mask alone with the result, and all settings. It gets no editor features. A photo editor is a separate project that installs the library.

## 2. Core Functional Requirements (MatteKit 0.4.0 Parity)

### Photo and Video Entry Points

- **`MatteProcessor`**: Refines a single image with a mask (`refine`) or with a `MaskProvider` (`cutout`). Runs one GPU refinement at a time per processor instance, queueing concurrent calls in order so GPU memory never stacks up. Provides `purgeCaches()` and `dispose()` for explicit GPU resource release.
- **`VideoMatteSession`**: Runs the same GPU pipeline on a stream of video or webcam frames (`process`, `reset`, `dispose`). After the first frame at a given resolution, it reuses pooled textures with zero per-frame allocations.

### Configuration (`MatteConfiguration`)

Support the full MatteKit 0.4.0 configuration surface and presets (`MatteConfiguration.photo` and `MatteConfiguration.video`):

| Property            | Default                                | Behavior                                                                                                                                                                                                                                |
| ------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `colorEstimation`   | `consistent` (`protectsSubject: true`) | Foreground color decontamination method: `consistent` (pull-push local subject/background fill with trust-weighted compositing) or `blurFusion` (two-pass Blur-Fusion, Forte and Pitié, ICIP 2021).                                     |
| `edgeTint`          | `0.5`                                  | Edge hue tinting strength from `0.0` to `1.0`. Band scales with image short side (4 px at 1080 px, clamped 2 to 16 px).                                                                                                                 |
| `maskChannel`       | `automatic`                            | Mask channel selection: `automatic` (alpha when any pixel is transparent, otherwise red), `red`, or `alpha`. Stored values are read without color-space transfer distortion.                                                            |
| `largeBlurSize`     | `automatic`                            | Blur-Fusion large pass kernel: `automatic` (12 % of short side, 131 px at 1080 px, minimum 9 px, odd) or fixed odd pixels (minimum 3 px).                                                                                               |
| `smallBlurSize`     | `7`                                    | Blur-Fusion small pass kernel (odd, minimum 3 px).                                                                                                                                                                                      |
| `largePassScale`    | `1.0`                                  | Blur-Fusion large pass resolution scale (`0.25` to `1.0`; `0.5` in `.video`).                                                                                                                                                           |
| `maskRefinement`    | `null`                                 | Optional color guided filter (`radius` default 3 % of short side, minimum 2 px; `epsilon` default `0.0001`). Runs statistics at reduced resolution above 1080 px short side (Fast Guided Filter).                                       |
| `edge`              | `none`                                 | `shift` (`-16` to `16` px morphological square erode/dilate), `feather` (`0` to `32` px Gaussian sigma), and `inwardFeather` (`null`, `automatic` 0.5 % of long side clamped 2 to 24 px, or `0` to `32` px; affects color stages only). |
| `colorMaskExponent` | `1.0`                                  | Blur-Fusion only: exponent from `1.0` to `4.0` applied to the mask for color estimation without changing output alpha.                                                                                                                  |
| `outputsForeground` | `false`                                | When `true`, exposes the decontaminated foreground layer separately from the composited cutout.                                                                                                                                         |
| `alphaFormat`       | `straight`                             | Output alpha representation (`straight` or `premultiplied`). PNG export is always straight alpha.                                                                                                                                       |
| `temporalSmoothing` | `0.0`                                  | Video only (`0.0` to `0.95`; `0.6` in `.video`): blends with the previous mask where differences are under `0.1`, fades out to `0.3`, and passes larger motion through immediately.                                                     |

### Mask Providers (`MaskProvider`)

- Keep `packages/mattekit` zero-dependency so callers can pass any mask (`ImageBitmap`, `HTMLCanvasElement`, `OffscreenCanvas`, `ImageData`, or `VideoFrame`).
- Define a `MaskProvider` interface with `mask(image)` and optional `recommendedConfiguration`.
- Segmentation models belong to the application that uses the library. It connects its model, for example with ONNX Runtime Web, Transformers.js, or MediaPipe, through a `MaskProvider`.

## 3. Technical Architecture and Constraints

### Workspace Layout

```text
mattekit-web/
├── packages/
│   └── mattekit/        # Zero-dependency TypeScript + WebGPU library
└── apps/
    └── web/             # Local browser application (Vite + TypeScript)
```

### GPU and Color Pipeline

- **Primary backend:** WebGPU with WGSL compute shaders stored as inline TypeScript strings.
- **Backend abstraction:** Isolate GPU buffer, texture, and pass dispatch behind a small internal backend interface so a WebGL2 fallback can be added without duplicating pipeline logic.
- **Color space and precision:** Perform all math in linear light on `rgba16float` textures (and `r32float` / `rgba32float` where guided-filter statistics require 32-bit precision). Convert sRGB/Display P3 input to linear Display P3 on ingest and back to sRGB on output, and process rows from the bottom up, as MatteKit does.
- **One pipeline:** Photo and video share the same engine stages and configuration resolution.

### Local-First and Privacy

- All image decoding, GPU processing, PNG encoding, and optional segmentation inference must run 100 % locally in the browser.
- Never transmit user images, masks, or video frames to any remote server.
- Optional segmentation model weights may be downloaded once and cached in the browser Cache API or IndexedDB for offline reuse.

## 4. Verification and Parity Criteria

Every ported GPU stage must be verified against a TypeScript port of the corresponding MatteKit 0.4.0 CPU reference implementation in a real browser (Vitest + Playwright):

| Stage                             | Reference Tolerance                                                     |
| --------------------------------- | ----------------------------------------------------------------------- |
| Blur-Fusion foreground estimation | Within `0.01` alpha-weighted MAE on soft pixels (`0.05 < alpha < 0.95`) |
| Consistent edge colors            | Matches `ConsistentColorsReference` within `0.01`                       |
| Edge tint                         | Matches `EdgeTintReference` within `0.01`                               |
| Guided filter                     | Matches `GuidedFilterReference` within `0.01`                           |
| Inward feather                    | Matches `InwardFeatherReference` within `0.01`                          |
| Edge shift (morphology)           | Matches `MorphologyReference` within `0.005`                            |
| Temporal smoothing                | Matches `TemporalSmoothingReference` within `0.005`                     |

Additional verification gates:

- Compare WebGPU outputs against Swift `matte` CLI golden outputs on synthetic scenes.
- Verify texture pool reuse (allocation count stays flat after the first frame of a given size) and clean `dispose()` / `purgeCaches()`.
- Verify edge cases: mismatched mask and image dimensions, opaque vs. transparent masks, all-black and all-white masks, cancellation, and invalid/non-finite configuration inputs.

## 5. Milestones

1. **Workspace Scaffold**: TypeScript workspace (`packages/mattekit`, `apps/web`), Vite library build, Vitest + Playwright browser GPU test runner, and `MatteConfiguration` resolution logic.
2. **Core Engine Parity (`refine`)**: WebGPU backend, texture pool, linear color pipeline, mask preparation, guided filter, morphology, inward feather, Blur-Fusion, pull-push fill, consistent colors, and edge tint, all passing CPU reference parity tests.
3. **Demo App**: Sample photos, drag-and-drop photo and mask upload, live parameter controls, split/checkerboard/solid-color background preview, foreground layer view, and straight-alpha PNG download.
4. **Library Package**: A versioned package file with correct types, a guide, a license, and a test in a separate project.
5. **Video and Webcam Support**: `VideoMatteSession` with temporal smoothing and zero-allocation frame loop, plus a small live example in `apps/web`.
6. **Optional WebGL2 Fallback**: Fallback backend for browsers without WebGPU support.
