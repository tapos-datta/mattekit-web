# MatteKit Web Agent Rules

These rules apply to all work inside the `mattekit-web` repository. Also follow [ENGINEERING_STANDARDS.md](./ENGINEERING_STANDARDS.md) for code quality, TypeScript, testing, and dependency discipline.

## Architecture and Dependencies

- **Zero-dependency core:** Keep `packages/mattekit` free of runtime third-party dependencies. Use only standard Web APIs (WebGPU, Canvas/OffscreenCanvas, ImageBitmap, VideoFrame, WebCodecs). Put UI frameworks and optional ML segmentation runtimes (ONNX Runtime Web, Transformers.js, MediaPipe) in the application that uses the library, through `MaskProvider`.
- **Library first:** The library is the product. `apps/web` is a demo that explains it. Do not add editor features to the demo.
- **One pipeline per idea:** Photo (`MatteProcessor`) and video (`VideoMatteSession`) must share the same GPU engine, configuration resolution, and shader stages. Never duplicate algorithm code between photo and video paths.
- **Backend boundary:** Keep WebGPU device, texture pool, and compute pass dispatch behind an internal GPU backend interface so a future WebGL2 backend can reuse the same pipeline orchestration.
- **Local-first privacy:** Never upload user images, masks, or video frames to any external service. All refinement and optional segmentation must execute locally in the browser.

## Shaders and GPU Resource Management

- **Inline WGSL shaders:** Store WGSL shader sources as inline TypeScript template strings (for example, `src/engine/shaders.ts`), not as external `.wgsl` runtime fetches. This keeps the library bundler-agnostic and safe in offline or single-file builds.
- **Linear light and precision:** Run color estimation, guided filter, and edge tint in linear light on `rgba16float` textures. Use `r32float` or `rgba32float` for guided-filter statistics so variance does not lose precision.
- **Read masks as stored values:** Never apply sRGB-to-linear transfer to mask values. Match MatteKit 0.4.0 `MaskChannel` rules (`automatic` picks alpha if any pixel has alpha < 1, otherwise red).
- **Serial GPU execution:** A `MatteProcessor` instance must run one GPU refinement at a time and queue concurrent calls in FIFO order so peak GPU memory never multiplies.
- **Texture pooling and cleanup:** Reuse intermediate textures by size and format through a texture pool. Every public GPU-owning object (`MatteProcessor`, `VideoMatteSession`, `MatteResult`) must provide explicit cleanup (`dispose()` / `purgeCaches()`) that calls `GPUTexture.destroy()`.

## TypeScript Code Style

- Enable `strict: true` in `tsconfig.json`. Avoid `any`; use `unknown` and narrow types explicitly.
- Use top-level imports only.
- Use clear, unabbreviated names (`calculateKernelSize`, `foregroundTexture`, not `calcKSize`, `fgTex`). Standard acronyms (`GPU`, `URL`, `ID`, `PNG`, `RGBA`, `WGSL`) and single-letter loop indices are allowed.
- Keep comments focused on technical reasons (math invariants, browser GPU quirks, precision limits). Never mention AI tools, prompts, or external planning files in code or repository documentation.

## Porting and Verification Gates

- **Reference parity required:** Every GPU stage must have a matching TypeScript CPU reference test derived from MatteKit 0.4.0. Do not mark a stage complete until browser GPU tests pass within the documented tolerances (`0.01` for color/filter stages, `0.005` for edge shift and temporal smoothing).
- **Test in a real browser:** Run WebGPU tests in a real Chromium/Playwright browser context, not only in mocked Node unit tests.
- **Check allocations:** For `VideoMatteSession`, verify that texture allocation count does not increase after the first frame of a given size.
- **Compile and test before reporting:** Run typecheck, build, and tests after every code change. Report any unverified browser or GPU checks explicitly.
