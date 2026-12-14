---
name: mattekit-port
description: >-
  Ports a MatteKit 0.4.0 Swift/Metal image or video matting stage to TypeScript
  and WebGPU/WGSL and verifies numerical parity against the CPU reference and
  Swift CLI. Use this skill when porting any MatteKit engine stage, shader
  kernel, configuration rule, or reference test into mattekit-web.
---

# MatteKit Swift/Metal to WebGPU Porting Runbook

Follow this procedure when porting any stage from the MatteKit 0.4.0 Swift/Metal reference repository (`~/Documents/Personal/MatteKit`) into `mattekit-web`.

Consult [Stage and Kernel Map](./references/stage-map.md) for the file mapping, Metal kernel inventory, parity tolerances, and Metal-to-WGSL translation rules.

## Steps

1. **Inspect the Swift stage and its CPU reference.**
   - Read the target engine file under `Sources/MatteKit/Engine/` (or `Sources/MatteKit/Video/`) and its shaders in `Sources/MatteKit/Engine/MatteShaderSource.swift`.
   - Read the matching CPU reference under `Tests/MatteKitTests/Reference/` and its test file under `Tests/MatteKitTests/`.
   - Note every constant, clamping range, odd-kernel rule, and border-handling rule (for example, clamp-to-edge and `rgba16float` vs. `r32float` precision).

2. **Port the CPU reference and synthetic tests first.**
   - Implement the pure TypeScript CPU reference in `packages/mattekit/test/reference/`.
   - Add unit tests covering the exact synthetic scenes and edge cases from the Swift test suite (soft disks with hair strands, green screen, smooth texture, borders, and extreme masks).
   - Run the CPU reference unit tests before writing GPU shaders so the oracle is verified first.

3. **Translate the Metal kernel and pipeline pass to WGSL + TypeScript.**
   - Add the WGSL compute kernel(s) as inline TypeScript strings in `packages/mattekit/src/engine/shaders.ts`.
   - Implement the TypeScript pass using the internal GPU backend and texture pool.
   - Preserve exact linear-light conversion, stored-value mask reads (no sRGB transfer on masks), and `rgba16float` / `r32float` texture formats.
   - Ensure every borrowed texture is returned to the pool on both success and error paths.

4. **Verify GPU parity in a real browser.**
   - Run the Vitest + Playwright browser test suite for the stage.
   - Assert the WebGPU output matches the TypeScript CPU reference within the stage tolerance listed in [Stage and Kernel Map](./references/stage-map.md) (`0.01` for color/filter stages, `0.005` for edge shift and temporal smoothing), including image borders.
   - When adding or modifying end-to-end `refine` stages, also compare against golden outputs produced by the Swift `matte` CLI on synthetic inputs.

5. **Verify memory and resource hygiene.**
   - Confirm repeated runs at the same resolution do not grow texture pool allocations.
   - Confirm `purgeCaches()` and `dispose()` destroy all allocated `GPUTexture` and `GPUBuffer` objects without WebGPU validation errors.

## Validation Checklist

- Typecheck (`tsc --noEmit`) passes with `strict: true`.
- CPU reference unit tests pass.
- Real-browser WebGPU parity tests pass within tolerance with zero WebGPU validation warnings.
- `packages/mattekit` still has zero runtime dependencies in `package.json`.
