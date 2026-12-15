import type { GpuPixelFormat } from '../backend.js';

/** Generates a separable 1D box blur WGSL shader for a specific output storage format. */
export function createBoxBlurWgsl(format: GpuPixelFormat): string {
  return /* wgsl */ `
struct BoxParams {
  // 0 = horizontal, 1 = vertical
  axis: f32,
  radius: f32,
  // 0 = zero padding, 1 = edge clamping
  clampBorder: f32,
  _pad: f32,
};

@group(0) @binding(0) var sourceTex: texture_2d<f32>;
@group(0) @binding(1) var destTex: texture_storage_2d<${format}, write>;
@group(0) @binding(2) var<uniform> params: BoxParams;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = vec2<i32>(textureDimensions(destTex));
  if (i32(id.x) >= dims.x || i32(id.y) >= dims.y) {
    return;
  }
  let radius = i32(params.radius);
  let kernel = f32(2 * radius + 1);
  let isVertical = params.axis > 0.5;
  let clampBorder = params.clampBorder > 0.5;
  let base = vec2<i32>(id.xy);
  var sum = vec4<f32>(0.0);

  for (var offset = -radius; offset <= radius; offset = offset + 1) {
    let coord = select(
      vec2<i32>(base.x + offset, base.y),
      vec2<i32>(base.x, base.y + offset),
      isVertical
    );
    if (clampBorder) {
      let clamped = clamp(coord, vec2<i32>(0), dims - vec2<i32>(1));
      sum = sum + textureLoad(sourceTex, clamped, 0);
    } else if (coord.x >= 0 && coord.x < dims.x && coord.y >= 0 && coord.y < dims.y) {
      sum = sum + textureLoad(sourceTex, coord, 0);
    }
  }
  textureStore(destTex, base, sum / kernel);
}
`;
}

/** Generates a separable 1D clamped Gaussian blur WGSL shader truncated at 4 sigma. */
export function createGaussianBlurWgsl(format: GpuPixelFormat): string {
  return /* wgsl */ `
struct GaussianParams {
  // 0 = horizontal, 1 = vertical
  axis: f32,
  sigma: f32,
  radius: f32,
  _pad: f32,
};

@group(0) @binding(0) var sourceTex: texture_2d<f32>;
@group(0) @binding(1) var destTex: texture_storage_2d<${format}, write>;
@group(0) @binding(2) var<uniform> params: GaussianParams;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = vec2<i32>(textureDimensions(destTex));
  if (i32(id.x) >= dims.x || i32(id.y) >= dims.y) {
    return;
  }
  let radius = i32(params.radius);
  let invTwoSigmaSq = 1.0 / max(2.0 * params.sigma * params.sigma, 1e-8);
  let isVertical = params.axis > 0.5;
  let base = vec2<i32>(id.xy);
  var sum = vec4<f32>(0.0);
  var weightSum = 0.0;

  for (var offset = -radius; offset <= radius; offset = offset + 1) {
    let fOffset = f32(offset);
    let weight = exp(-(fOffset * fOffset) * invTwoSigmaSq);
    let coord = select(
      vec2<i32>(base.x + offset, base.y),
      vec2<i32>(base.x, base.y + offset),
      isVertical
    );
    let clamped = clamp(coord, vec2<i32>(0), dims - vec2<i32>(1));
    sum = sum + textureLoad(sourceTex, clamped, 0) * weight;
    weightSum = weightSum + weight;
  }
  textureStore(destTex, base, sum / max(weightSum, 1e-8));
}
`;
}

/** Generates a separable 1D square min/max morphology WGSL shader with edge clamping. */
export function createMorphologyWgsl(format: GpuPixelFormat): string {
  return /* wgsl */ `
struct MorphologyParams {
  // 0 = horizontal, 1 = vertical
  axis: f32,
  radius: f32,
  // 0 = min, 1 = max
  isMax: f32,
  _pad: f32,
};

@group(0) @binding(0) var sourceTex: texture_2d<f32>;
@group(0) @binding(1) var destTex: texture_storage_2d<${format}, write>;
@group(0) @binding(2) var<uniform> params: MorphologyParams;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = vec2<i32>(textureDimensions(destTex));
  if (i32(id.x) >= dims.x || i32(id.y) >= dims.y) {
    return;
  }
  let radius = i32(params.radius);
  let isVertical = params.axis > 0.5;
  let isMax = params.isMax > 0.5;
  let base = vec2<i32>(id.xy);
  var best = textureLoad(sourceTex, base, 0);

  for (var offset = -radius; offset <= radius; offset = offset + 1) {
    let coord = select(
      vec2<i32>(base.x + offset, base.y),
      vec2<i32>(base.x, base.y + offset),
      isVertical
    );
    let clamped = clamp(coord, vec2<i32>(0), dims - vec2<i32>(1));
    let sample = textureLoad(sourceTex, clamped, 0);
    best = select(min(best, sample), max(best, sample), isMax);
  }
  textureStore(destTex, base, best);
}
`;
}

/**
 * Generates an explicit bilinear scaling WGSL shader (avoids float32-filterable hardware dependency).
 * `flipsRows` also reverses the row order of the destination.
 */
export function createBilinearScaleWgsl(
  format: GpuPixelFormat,
  options: { readonly flipsRows: boolean } = { flipsRows: false },
): string {
  const destinationRow = options.flipsRows ? 'destDims.y - 1u - id.y' : 'id.y';
  return /* wgsl */ `
@group(0) @binding(0) var sourceTex: texture_2d<f32>;
@group(0) @binding(1) var destTex: texture_storage_2d<${format}, write>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let destDims = textureDimensions(destTex);
  if (id.x >= destDims.x || id.y >= destDims.y) {
    return;
  }
  let srcDims = textureDimensions(sourceTex);
  let srcSize = vec2<f32>(f32(srcDims.x), f32(srcDims.y));
  let destSize = vec2<f32>(f32(destDims.x), f32(destDims.y));
  let samplePos = clamp(
    (vec2<f32>(f32(id.x), f32(id.y)) + vec2<f32>(0.5)) * srcSize / destSize - vec2<f32>(0.5),
    vec2<f32>(0.0),
    srcSize - vec2<f32>(1.0)
  );
  let low = vec2<i32>(floor(samplePos));
  let high = min(low + vec2<i32>(1), vec2<i32>(srcDims) - vec2<i32>(1));
  let weight = samplePos - vec2<f32>(low);

  let top = mix(
    textureLoad(sourceTex, low, 0),
    textureLoad(sourceTex, vec2<i32>(high.x, low.y), 0),
    weight.x
  );
  let bottom = mix(
    textureLoad(sourceTex, vec2<i32>(low.x, high.y), 0),
    textureLoad(sourceTex, high, 0),
    weight.x
  );
  textureStore(destTex, vec2<u32>(id.x, ${destinationRow}), mix(top, bottom, weight.y));
}
`;
}

/** Generates a 1D row reduction WGSL shader reducing width -> 1 pixel per row (min or mean). */
export function createReduceRowWgsl(format: GpuPixelFormat): string {
  return /* wgsl */ `
struct ReduceParams {
  // 0 = min, 1 = mean
  isMean: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var sourceTex: texture_2d<f32>;
@group(0) @binding(1) var destTex: texture_storage_2d<${format}, write>;
@group(0) @binding(2) var<uniform> params: ReduceParams;

@compute @workgroup_size(1, 64)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let srcDims = textureDimensions(sourceTex);
  if (id.y >= srcDims.y || id.x > 0u) {
    return;
  }
  let y = i32(id.y);
  let isMean = params.isMean > 0.5;
  var acc = select(textureLoad(sourceTex, vec2<i32>(0, y), 0), vec4<f32>(0.0), isMean);
  for (var x: u32 = 0u; x < srcDims.x; x = x + 1u) {
    let val = textureLoad(sourceTex, vec2<i32>(i32(x), y), 0);
    if (isMean) {
      acc = acc + val;
    } else {
      acc = min(acc, val);
    }
  }
  let outVal = select(acc, acc / f32(srcDims.x), isMean);
  textureStore(destTex, vec2<i32>(0, y), outVal);
}
`;
}

/** Generates a 1D column reduction WGSL shader reducing height -> 1x1 (min or mean). */
export function createReduceColumnWgsl(format: GpuPixelFormat): string {
  return /* wgsl */ `
struct ReduceParams {
  // 0 = min, 1 = mean
  isMean: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var sourceTex: texture_2d<f32>;
@group(0) @binding(1) var destTex: texture_storage_2d<${format}, write>;
@group(0) @binding(2) var<uniform> params: ReduceParams;

@compute @workgroup_size(1, 1)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x > 0u || id.y > 0u) {
    return;
  }
  let srcDims = textureDimensions(sourceTex);
  let isMean = params.isMean > 0.5;
  var acc = select(textureLoad(sourceTex, vec2<i32>(0, 0), 0), vec4<f32>(0.0), isMean);
  for (var y: u32 = 0u; y < srcDims.y; y = y + 1u) {
    let val = textureLoad(sourceTex, vec2<i32>(0, i32(y)), 0);
    if (isMean) {
      acc = acc + val;
    } else {
      acc = min(acc, val);
    }
  }
  let outVal = select(acc, acc / f32(srcDims.y), isMean);
  textureStore(destTex, vec2<i32>(0, 0), outVal);
}
`;
}
