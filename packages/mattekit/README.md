# mattekit

Edge refinement and foreground color decontamination for any mask, in the browser with WebGPU.

A segmentation mask tells you where the subject is. At soft edges, such as hair and fur, the pixels still mix the subject color with the old background, so a cutout on a new background shows a halo. This library estimates the true color of each edge pixel and removes the old background color. It works with a mask from any source.

- TypeScript, ES modules, no dependencies.
- All work runs locally. The library sends no data.
- The same method as [MatteKit](https://github.com/tapos-datta/MatteKit) 0.4.0 for iOS and macOS.

## Installation

The library is not on npm. Copy the package file to your project and install it:

```bash
npm install ./vendor/mattekit-0.1.0.tgz
```

## Usage

```ts
import { MatteProcessor } from 'mattekit';

const processor = await MatteProcessor.create(); // create once, reuse
const result = await processor.refine(photo, mask);
const png = await result.toPngBlob(); // full size, straight alpha

result.dispose();
processor.dispose();
```

`photo` and `mask` can be an `ImageBitmap`, `HTMLImageElement`, `HTMLCanvasElement`, `OffscreenCanvas`, `ImageData`, or `VideoFrame`. The library also works in a web worker.

The examples use `await` at the top level of a module. Put them in an `async` function when your build target does not support that, such as the default target of Vite 6.

### Load the images

```ts
async function loadPhoto(file: Blob): Promise<ImageBitmap> {
  return createImageBitmap(file, { imageOrientation: 'from-image' });
}

async function loadMask(file: Blob): Promise<ImageBitmap> {
  // Mask values are data, so the browser must not convert their colors or premultiply them.
  return createImageBitmap(file, {
    imageOrientation: 'from-image',
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  });
}
```

### Results

| Method                    | Returns                                                                       |
| ------------------------- | ----------------------------------------------------------------------------- |
| `toImageData()`           | The cutout, in the `alphaFormat` of the configuration                         |
| `toPngBlob()`             | The cutout as a PNG, always with straight alpha                               |
| `toMaskImageData()`       | The final mask, in gray                                                       |
| `toForegroundImageData()` | The clean colors without alpha, or `null` when `outputsForeground` is `false` |

A result keeps GPU textures. Read what you need, and then call `dispose()`. A result cannot be read after its processor is disposed.

## The mask

- White or opaque is the subject. Black or transparent is the background.
- `maskChannel: 'automatic'` reads the alpha channel when a pixel is transparent, and the red channel if not.
- A mask with a different size is scaled to the photo. Use the same aspect ratio.
- The alpha of the cutout is the mask. Only the guided filter, `edge.shift`, and `edge.feather` change it. One exception: a mask with only 0 and 1 gets a narrow smooth edge.
- The alpha of the photo is ignored.

The library changes colors, not the mask. An object that the mask includes stays in the cutout.

## Configuration

Pass only the values that you want to change:

```ts
import { MatteProcessor } from 'mattekit';

const processor = await MatteProcessor.create();
const result = await processor.refine(photo, mask, {
  maskRefinement: { kind: 'guidedFilter', radius: null, epsilon: 0.0001 },
  edge: { shift: -0.5, feather: 0.75 },
  outputsForeground: true,
});
const cleanColors = await result.toForegroundImageData();
```

| Setting              | Default                                         | Effect                                                                                                                        |
| -------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `colorEstimation`    | `{ kind: 'consistent', protectsSubject: true }` | How background color is removed. `{ kind: 'blurFusion' }` is the second method.                                               |
| `edgeTint`           | `0.5`                                           | From 0 to 1. Gives the edge the hue of the nearby subject.                                                                    |
| `maskChannel`        | `'automatic'`                                   | `'automatic'`, `'red'`, or `'alpha'`.                                                                                         |
| `maskRefinement`     | `null`                                          | A guided filter that moves a coarse mask to the edges of the photo. `radius: null` uses 3 % of the short side.                |
| `edge.shift`         | `0`                                             | From -16 to 16 pixels. Negative values shrink the cutout.                                                                     |
| `edge.feather`       | `0`                                             | From 0 to 32 pixels. Softens the edge.                                                                                        |
| `edge.inwardFeather` | `null`                                          | Cleans colors further inside the edge: `{ kind: 'automatic' }` or `{ kind: 'pixels', pixels: 4 }`. The alpha does not change. |
| `outputsForeground`  | `false`                                         | Adds the clean colors to the result.                                                                                          |
| `alphaFormat`        | `'straight'`                                    | `'straight'` or `'premultiplied'`, for `toImageData()`.                                                                       |
| `colorMaskExponent`  | `1`                                             | Only for `blurFusion`. From 1 to 4. Higher values remove more halo.                                                           |
| `largeBlurSize`      | `{ kind: 'automatic' }`                         | Only for `blurFusion`. Kernel of the first pass.                                                                              |
| `smallBlurSize`      | `7`                                             | Only for `blurFusion`. Kernel of the second pass.                                                                             |
| `largePassScale`     | `1`                                             | Only for `blurFusion`. From 0.25 to 1. Lower values are faster.                                                               |
| `temporalSmoothing`  | `0`                                             | For video, which this version does not support. `MatteProcessor` ignores it.                                                  |

The output is sRGB. For a wide-gamut photo, pass `colorSpace: 'display-p3'` as an option of `refine`. A PNG has no color profile, so use `toImageData()` for Display P3.

## Use a segmentation model

Connect any model with a `MaskProvider`. The library contains no model.

```ts
import { MatteProcessor } from 'mattekit';
import type { MaskProvider } from 'mattekit';

declare function runModel(image: unknown): Promise<ImageData>;

const provider: MaskProvider = {
  mask: (image) => runModel(image),
};
const processor = await MatteProcessor.create();
const result = await processor.cutout(photo, provider);
```

## Cancellation

One processor runs one refinement at a time. Other calls wait in order. Cancel an outdated call with an `AbortSignal`, for example when a slider moves:

```ts
import { MatteProcessor } from 'mattekit';
import type { MatteResult } from 'mattekit';

const processor = await MatteProcessor.create();
let active: AbortController | null = null;

async function update(edgeTint: number): Promise<MatteResult | null> {
  active?.abort();
  active = new AbortController();
  const { signal } = active;
  try {
    return await processor.refine(photo, mask, { edgeTint }, { signal });
  } catch (error) {
    if (signal.aborted) {
      return null;
    }
    throw error;
  }
}
```

A cancelled call rejects with a `DOMException` named `AbortError`.

## Errors

```ts
import { MatteError, MatteProcessor } from 'mattekit';

try {
  const processor = await MatteProcessor.create();
  await processor.refine(photo, mask);
} catch (error) {
  if (error instanceof MatteError && error.code === 'insufficientMemory') {
    console.warn('Use a smaller photo.', error.requiredBytes, error.availableBytes);
  } else {
    throw error;
  }
}
```

| Code                                                                    | Meaning                                          | What to do                     |
| ----------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------ |
| `webgpuUnavailable`                                                     | The browser or device has no WebGPU              | Show a message                 |
| `insufficientMemory`                                                    | The photo needs more GPU memory than the limit   | Use a smaller photo            |
| `deviceLost`                                                            | The GPU connection was lost                      | Create a new processor         |
| `invalidImage`, `invalidMask`                                           | The input is empty, too large, or cannot be read | Use another file               |
| `segmentationFailed`                                                    | A `MaskProvider` failed                          | Read `error.cause`             |
| `disposed`                                                              | The processor or result was already disposed     | Correct the order of the calls |
| `shaderCompilationFailed`, `gpuExecutionFailed`, `outputCreationFailed` | The GPU work or the output failed                | Create a new processor         |

A `MaskProvider` can also throw `MatteError.noForegroundFound()` when the photo has no subject.

## Memory

One refinement with the default settings needs about 140 bytes of GPU memory for each pixel: about 1.7 GB for 12 megapixels and 3.3 GB for 24 megapixels. The limit is 4 GB. Change it when you create the processor, and check a size before you start:

```ts
import { MatteProcessor, createMatteConfiguration, estimateRefinementBytes } from 'mattekit';

const bytes = estimateRefinementBytes(photo.width, photo.height, createMatteConfiguration());
const processor = await MatteProcessor.create({ maxMemoryBytes: 2 * 1024 ** 3 });
```

The processor keeps its textures for the next photo. `purgeCaches()` releases them, and `dispose()` releases everything.

To share your own `GPUDevice`, pass it as `device`. Request it with the `maxBufferSize` of the adapter, because the default limit stops photos above 33 megapixels. Install `@webgpu/types` to get type checks for it.

## Browser support

The library needs WebGPU in a secure context (HTTPS or localhost). It is tested in Chromium on macOS. It is not tested yet in Safari, in Firefox, or on phones. Import is safe on a server; `create()` rejects there with `webgpuUnavailable`.

## Limits

- In strong motion blur, part of the edge can turn gray.
- With the guided filter or the inward feather, the colors differ slightly from the Swift version.

## License

MIT
