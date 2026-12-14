# MatteKit 0.4.0 to MatteKit Web Stage and Kernel Map

## Engine Module Mapping

| MatteKit 0.4.0 (Swift)                   | MatteKit Web Target (`packages/mattekit/src/`) | CPU Reference (`Tests/MatteKitTests/Reference/`)                                           | Parity Tolerance                                                |
| ---------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `MatteConfiguration.swift`               | `configuration.ts`                             | Covered by configuration tests                                                             | Exact match                                                     |
| `Engine/ColorPipeline.swift`             | `engine/colorPipeline.ts`                      | Tested via end-to-end parity                                                               | Linear sRGB/P3 round-trip                                       |
| `Engine/TexturePool.swift`               | `engine/texturePool.ts`                        | Allocation count tests                                                                     | Zero new allocations on reuse                                   |
| `Engine/MaskPreparation.swift`           | `engine/maskPreparation.ts`                    | `GuidedFilterReference.swift`, `MorphologyReference.swift`, `InwardFeatherReference.swift` | Guided filter `0.01`, Inward feather `0.01`, Edge shift `0.005` |
| `Engine/MatteEngine.swift` (Blur-Fusion) | `engine/blurFusion.ts`                         | `BlurFusionReference.swift`                                                                | `0.01` alpha-weighted MAE (`0.05 < alpha < 0.95`)               |
| `Engine/PullPushFill.swift`              | `engine/pullPushFill.ts`                       | Verified via `ConsistentColorsReference.swift` and `EdgeTintReference.swift`               | `0.01`                                                          |
| `Engine/ConsistentColors.swift`          | `engine/consistentColors.ts`                   | `ConsistentColorsReference.swift`                                                          | `0.01`                                                          |
| `Engine/EdgeTint.swift`                  | `engine/edgeTint.ts`                           | `EdgeTintReference.swift`                                                                  | `0.01`                                                          |
| `Video/VideoMatteSession.swift`          | `video/videoMatteSession.ts`                   | `TemporalSmoothingReference.swift`                                                         | `0.005`                                                         |
| `MatteProcessor.swift`                   | `processor.ts`                                 | Concurrency, cancellation, and cache tests                                                 | Serial FIFO execution                                           |

## Metal Kernel Inventory (`MatteShaderSource.swift`)

All 20 compute kernels in MatteKit 0.4.0:

- **Blur-Fusion:** `packInitial`, `fuseAndPack`, `fuseAndComposite`
- **Guided Filter:** `guidedStatistics`, `guidedCoefficients`, `guidedReconstruct`
- **Mask Preparation & Edge Adjustment:** `selectMaskChannel`, `minimumMasks`, `blendMasks`, `hardStepStatistics`, `antialiasHardSteps`
- **Pull-Push Fill:** `pullFromImage`, `pullDown`, `pushUp`
- **Consistent Edge Colors:** `consistentTrust`, `consistentComposite`
- **Edge Tint:** `edgeTintSeeds`, `edgeTintGate`, `edgeTintComposite`
- **Video Temporal Smoothing:** `temporalSmooth`

Metal Performance Shaders (MPS) filters used by Swift MatteKit that need explicit separable WGSL compute passes in WebGPU:

- Separable box blur (horizontal + vertical passes, odd kernel size, clamp-to-edge)
- Separable Gaussian blur (horizontal + vertical passes for `edge.feather` and `edge.inwardFeather`)
- Separable square morphology erode/dilate (min/max filter for `edge.shift`)
- Bilinear downsample/upsample (for `largePassScale`, Fast Guided Filter, and mask resizing)

## Metal-to-WGSL Translation Notes

- **Texture coordinates:** Both Metal and WebGPU compute textures use `(0, 0)` at the top-left corner with integer texel coordinates in `textureLoad` / `textureStore`. Always bounds-check `gid.x >= dims.x || gid.y >= dims.y` at the start of every compute kernel.
- **Clamping out-of-bounds reads:** `textureLoad` in WGSL does not automatically clamp coordinates. Clamp integer coordinates explicitly with `clamp(coord, vec2<i32>(0), dims - vec2<i32>(1))` to match Metal clamp-to-edge behavior.
- **Storage texture formats:** WebGPU supports `rgba16float` as a storage texture (`write` access) on standard adapters. Verify `float32-filterable` or use `textureLoad` for `r32float` / `rgba32float` guided-filter statistics so the shader does not depend on optional filterable-float32 extensions.
- **Uniform buffers:** Pack scalar parameters into 16-byte-aligned WGSL uniform structs (`vec4` / explicit padding) to match WebGPU alignment rules.
- **Workgroup size:** Use `@workgroup_size(16, 16)` (256 threads) for 2D image passes and dispatch `ceil(width / 16)` by `ceil(height / 16)`.
- **Linear color space:** Decode sRGB input to linear light on upload (or in the first pass) and encode back to sRGB on output. Never apply gamma conversion to mask channels.
