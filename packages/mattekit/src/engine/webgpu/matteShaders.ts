/** Inline WGSL compute shaders porting MatteKit 0.4.0 mask preparation, Blur-Fusion, Consistent Colors, and Edge Tint. */

const SHARED_PULL_PUSH_HELPERS = /* wgsl */ `
const K_EPSILON: f32 = 1e-5;
const K_SURE_SUBJECT: f32 = 0.98;
const K_SURE_BACKGROUND: f32 = 0.02;
const K_SEPARATION_LOW: f32 = 0.002;
const K_SEPARATION_HIGH: f32 = 0.02;
const K_FIT_LOW: f32 = 0.1;
const K_FIT_HIGH: f32 = 0.4;
const K_LUMINANCE: vec3<f32> = vec3<f32>(0.2289746, 0.6917385, 0.0792869);
const K_NO_CORE: f32 = 1000.0;

struct Seeds {
  subject: vec4<f32>,
  background: vec4<f32>,
};

fn seedsAt(
  image: texture_2d<f32>,
  minimumMask: texture_2d<f32>,
  maximumMask: texture_2d<f32>,
  pos: vec2<i32>
) -> Seeds {
  let color = textureLoad(image, pos, 0).rgb;
  let subjectWeight = select(0.0, 1.0, textureLoad(minimumMask, pos, 0).r >= K_SURE_SUBJECT);
  let backgroundWeight = select(0.0, 1.0, textureLoad(maximumMask, pos, 0).r <= K_SURE_BACKGROUND);
  return Seeds(
    vec4<f32>(color * subjectWeight, subjectWeight),
    vec4<f32>(color * backgroundWeight, backgroundWeight)
  );
}

fn pullSum(sum: vec4<f32>) -> vec4<f32> {
  let weight = min(sum.a, 1.0);
  return vec4<f32>((sum.rgb / max(sum.a, K_EPSILON)) * weight, weight);
}

fn coarseSample(coarse: texture_2d<f32>, pos: vec2<u32>, fineSize: vec2<u32>) -> vec4<f32> {
  let coarseDims = textureDimensions(coarse);
  let size = vec2<f32>(f32(coarseDims.x), f32(coarseDims.y));
  let samplePos = clamp(
    (vec2<f32>(f32(pos.x), f32(pos.y)) + vec2<f32>(0.5)) * size / vec2<f32>(f32(fineSize.x), f32(fineSize.y)) - vec2<f32>(0.5),
    vec2<f32>(0.0),
    size - vec2<f32>(1.0)
  );
  let low = vec2<i32>(floor(samplePos));
  let high = min(low + vec2<i32>(1), vec2<i32>(coarseDims) - vec2<i32>(1));
  let weight = samplePos - vec2<f32>(low);
  let top = mix(textureLoad(coarse, low, 0), textureLoad(coarse, vec2<i32>(high.x, low.y), 0), weight.x);
  let bottom = mix(textureLoad(coarse, vec2<i32>(low.x, high.y), 0), textureLoad(coarse, high, 0), weight.x);
  return mix(top, bottom, weight.y);
}

fn fillWith(seed: vec4<f32>, coarse: vec4<f32>) -> vec4<f32> {
  let room = 1.0 - seed.a;
  return vec4<f32>(seed.rgb + room * coarse.rgb, seed.a + room * coarse.a);
}
`;

export const MATTE_SHADERS: Readonly<Record<string, string>> = {
  selectMaskChannel: /* wgsl */ `
struct ChannelParams {
  mode: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var rendered: texture_2d<f32>;
@group(0) @binding(1) var minimumTex: texture_2d<f32>;
@group(0) @binding(2) var outputTex: texture_storage_2d<r32float, write>;
@group(0) @binding(3) var<uniform> params: ChannelParams;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(outputTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let value = textureLoad(rendered, pos, 0);
  let minAlpha = textureLoad(minimumTex, vec2<i32>(0, 0), 0).a;
  let usesAlpha = params.mode > 1.5 || (params.mode < 0.5 && minAlpha < 0.999);
  let chosen = clamp(select(value.r, value.a, usesAlpha), 0.0, 1.0);
  textureStore(outputTex, pos, vec4<f32>(chosen, 0.0, 0.0, 1.0));
}
`,

  hardStepStatistics: /* wgsl */ `
@group(0) @binding(0) var maskTex: texture_2d<f32>;
@group(0) @binding(1) var statisticsTex: texture_storage_2d<rgba32float, write>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = vec2<i32>(textureDimensions(maskTex));
  if (i32(id.x) >= dims.x || i32(id.y) >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  var lowest = 1.0;
  var highest = 0.0;
  for (var dy = -1; dy <= 1; dy = dy + 1) {
    for (var dx = -1; dx <= 1; dx = dx + 1) {
      let samplePos = clamp(pos + vec2<i32>(dx, dy), vec2<i32>(0), dims - vec2<i32>(1));
      let v = textureLoad(maskTex, samplePos, 0).r;
      lowest = min(lowest, v);
      highest = max(highest, v);
    }
  }
  let value = textureLoad(maskTex, pos, 0).r;
  let atEdge = select(0.0, 1.0, (highest - lowest) >= 0.5);
  let graded = select(0.0, 1.0, value > 0.1 && value < 0.9);
  textureStore(statisticsTex, pos, vec4<f32>(graded * atEdge, atEdge, 0.0, 1.0));
}
`,

  antialiasHardSteps: /* wgsl */ `
@group(0) @binding(0) var maskTex: texture_2d<f32>;
@group(0) @binding(1) var minimumTex: texture_2d<f32>;
@group(0) @binding(2) var maximumTex: texture_2d<f32>;
@group(0) @binding(3) var smoothedTex: texture_2d<f32>;
@group(0) @binding(4) var meanStatsTex: texture_2d<f32>;
@group(0) @binding(5) var outputTex: texture_storage_2d<r32float, write>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(outputTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let means = textureLoad(meanStatsTex, vec2<i32>(0, 0), 0).rg;
  let hardness = select(0.0, 1.0 - smoothstep(0.05, 0.15, means.r / means.g), means.g > 0.0);
  let range = textureLoad(maximumTex, pos, 0).r - textureLoad(minimumTex, pos, 0).r;
  let value = mix(
    textureLoad(maskTex, pos, 0).r,
    textureLoad(smoothedTex, pos, 0).r,
    hardness * smoothstep(0.6, 0.9, range)
  );
  textureStore(outputTex, pos, vec4<f32>(value, 0.0, 0.0, 1.0));
}
`,

  guidedStatistics: /* wgsl */ `
@group(0) @binding(0) var imageTex: texture_2d<f32>;
@group(0) @binding(1) var maskTex: texture_2d<f32>;
@group(0) @binding(2) var stats0: texture_storage_2d<rgba32float, write>;
@group(0) @binding(3) var stats1: texture_storage_2d<rgba32float, write>;
@group(0) @binding(4) var stats2: texture_storage_2d<rgba32float, write>;
@group(0) @binding(5) var stats3: texture_storage_2d<rgba32float, write>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(imageTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let color = textureLoad(imageTex, pos, 0).rgb;
  let maskVal = clamp(textureLoad(maskTex, pos, 0).r, 0.0, 1.0);
  textureStore(stats0, pos, vec4<f32>(color, maskVal));
  textureStore(stats1, pos, vec4<f32>(color.r * color.r, color.r * color.g, color.r * color.b, color.g * color.g));
  textureStore(stats2, pos, vec4<f32>(color.g * color.b, color.b * color.b, color.r * maskVal, color.g * maskVal));
  textureStore(stats3, pos, vec4<f32>(color.b * maskVal, 1.0, 0.0, 0.0));
}
`,

  guidedCoefficients: /* wgsl */ `
struct GuidedParams {
  epsilon: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var blurred0: texture_2d<f32>;
@group(0) @binding(1) var blurred1: texture_2d<f32>;
@group(0) @binding(2) var blurred2: texture_2d<f32>;
@group(0) @binding(3) var blurred3: texture_2d<f32>;
@group(0) @binding(4) var coefficientsTex: texture_storage_2d<rgba32float, write>;
@group(0) @binding(5) var<uniform> params: GuidedParams;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(coefficientsTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let s0 = textureLoad(blurred0, pos, 0);
  let s1 = textureLoad(blurred1, pos, 0);
  let s2 = textureLoad(blurred2, pos, 0);
  let s3 = textureLoad(blurred3, pos, 0);
  let count = max(s3.y, 1e-12);

  let meanColor = s0.rgb / count;
  let meanMask = s0.a / count;
  let rr = s1.x / count - meanColor.r * meanColor.r + params.epsilon;
  let rg = s1.y / count - meanColor.r * meanColor.g;
  let rb = s1.z / count - meanColor.r * meanColor.b;
  let gg = s1.w / count - meanColor.g * meanColor.g + params.epsilon;
  let gb = s2.x / count - meanColor.g * meanColor.b;
  let bb = s2.y / count - meanColor.b * meanColor.b + params.epsilon;
  let cov = vec3<f32>(s2.z, s2.w, s3.x) / count - meanColor * meanMask;

  let inv00 = gg * bb - gb * gb;
  let inv01 = rb * gb - rg * bb;
  let inv02 = rg * gb - rb * gg;
  let inv11 = rr * bb - rb * rb;
  let inv12 = rb * rg - rr * gb;
  let inv22 = rr * gg - rg * rg;
  let det = rr * inv00 + rg * inv01 + rb * inv02;

  let slope = vec3<f32>(
    inv00 * cov.r + inv01 * cov.g + inv02 * cov.b,
    inv01 * cov.r + inv11 * cov.g + inv12 * cov.b,
    inv02 * cov.r + inv12 * cov.g + inv22 * cov.b
  ) / max(det, 1e-12);
  let offset = meanMask - dot(slope, meanColor);
  textureStore(coefficientsTex, pos, vec4<f32>(slope, offset));
}
`,

  guidedReconstruct: /* wgsl */ `
@group(0) @binding(0) var imageTex: texture_2d<f32>;
@group(0) @binding(1) var blurredCoeffs: texture_2d<f32>;
@group(0) @binding(2) var countsTex: texture_2d<f32>;
@group(0) @binding(3) var lowerLimit: texture_2d<f32>;
@group(0) @binding(4) var upperLimit: texture_2d<f32>;
@group(0) @binding(5) var refinedMask: texture_storage_2d<r32float, write>;

fn meanCoeffs(pos: vec2<i32>) -> vec4<f32> {
  return textureLoad(blurredCoeffs, pos, 0) / max(textureLoad(countsTex, pos, 0).y, 1e-12);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(imageTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let guideDims = textureDimensions(blurredCoeffs);
  let guideW = f32(guideDims.x);
  let guideH = f32(guideDims.y);
  let sampleX = clamp((f32(id.x) + 0.5) * guideW / f32(dims.x) - 0.5, 0.0, guideW - 1.0);
  let sampleY = clamp((f32(id.y) + 0.5) * guideH / f32(dims.y) - 0.5, 0.0, guideH - 1.0);
  let x0 = i32(floor(sampleX));
  let y0 = i32(floor(sampleY));
  let x1 = min(x0 + 1, i32(guideDims.x) - 1);
  let y1 = min(y0 + 1, i32(guideDims.y) - 1);
  let wx = sampleX - f32(x0);
  let wy = sampleY - f32(y0);

  let top = mix(meanCoeffs(vec2<i32>(x0, y0)), meanCoeffs(vec2<i32>(x1, y0)), wx);
  let bottom = mix(meanCoeffs(vec2<i32>(x0, y1)), meanCoeffs(vec2<i32>(x1, y1)), wx);
  let coeffs = mix(top, bottom, wy);

  let lower = mix(
    mix(textureLoad(lowerLimit, vec2<i32>(x0, y0), 0).r, textureLoad(lowerLimit, vec2<i32>(x1, y0), 0).r, wx),
    mix(textureLoad(lowerLimit, vec2<i32>(x0, y1), 0).r, textureLoad(lowerLimit, vec2<i32>(x1, y1), 0).r, wx),
    wy
  );
  let upper = mix(
    mix(textureLoad(upperLimit, vec2<i32>(x0, y0), 0).r, textureLoad(upperLimit, vec2<i32>(x1, y0), 0).r, wx),
    mix(textureLoad(upperLimit, vec2<i32>(x0, y1), 0).r, textureLoad(upperLimit, vec2<i32>(x1, y1), 0).r, wx),
    wy
  );
  let pos = vec2<i32>(id.xy);
  let color = textureLoad(imageTex, pos, 0).rgb;
  let refined = clamp(dot(coeffs.rgb, color) + coeffs.a, lower, upper);
  textureStore(refinedMask, pos, vec4<f32>(clamp(refined, 0.0, 1.0), 0.0, 0.0, 1.0));
}
`,

  minimumMasks: /* wgsl */ `
@group(0) @binding(0) var firstTex: texture_2d<f32>;
@group(0) @binding(1) var secondTex: texture_2d<f32>;
@group(0) @binding(2) var outputTex: texture_storage_2d<r32float, write>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(outputTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let v = min(textureLoad(firstTex, pos, 0).r, textureLoad(secondTex, pos, 0).r);
  textureStore(outputTex, pos, vec4<f32>(v, 0.0, 0.0, 1.0));
}
`,

  blendMasks: /* wgsl */ `
struct BlendParams {
  fraction: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var lowerTex: texture_2d<f32>;
@group(0) @binding(1) var upperTex: texture_2d<f32>;
@group(0) @binding(2) var outputTex: texture_storage_2d<r32float, write>;
@group(0) @binding(3) var<uniform> params: BlendParams;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(outputTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let v = mix(textureLoad(lowerTex, pos, 0).r, textureLoad(upperTex, pos, 0).r, params.fraction);
  textureStore(outputTex, pos, vec4<f32>(v, 0.0, 0.0, 1.0));
}
`,

  temporalSmooth: /* wgsl */ `
struct TemporalParams {
  smoothing: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var previousTex: texture_2d<f32>;
@group(0) @binding(1) var currentTex: texture_2d<f32>;
@group(0) @binding(2) var outputTex: texture_storage_2d<r32float, write>;
@group(0) @binding(3) var<uniform> params: TemporalParams;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(outputTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let before = textureLoad(previousTex, pos, 0).r;
  let now = textureLoad(currentTex, pos, 0).r;
  let keep = params.smoothing * (1.0 - smoothstep(0.1, 0.3, abs(now - before)));
  textureStore(outputTex, pos, vec4<f32>(mix(now, before, keep), 0.0, 0.0, 1.0));
}
`,

  packInitial: /* wgsl */ `
struct ExponentParams {
  exponent: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var imageTex: texture_2d<f32>;
@group(0) @binding(1) var maskTex: texture_2d<f32>;
@group(0) @binding(2) var weightedFg: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var weightedBg: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var<uniform> params: ExponentParams;

fn colorAlpha(maskVal: f32, exponent: f32) -> f32 {
  let a = clamp(maskVal, 0.0, 1.0);
  if (exponent == 1.0) {
    return a;
  }
  return pow(a, exponent);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(imageTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let color = textureLoad(imageTex, pos, 0).rgb;
  let alpha = colorAlpha(textureLoad(maskTex, pos, 0).r, params.exponent);
  textureStore(weightedFg, pos, vec4<f32>(color * alpha, alpha));
  textureStore(weightedBg, pos, vec4<f32>(color * (1.0 - alpha), 1.0 - alpha));
}
`,

  fuseAndPack: /* wgsl */ `
const K_EPSILON: f32 = 1e-5;

struct ExponentParams {
  exponent: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var imageTex: texture_2d<f32>;
@group(0) @binding(1) var maskTex: texture_2d<f32>;
@group(0) @binding(2) var blurredFg: texture_2d<f32>;
@group(0) @binding(3) var blurredBg: texture_2d<f32>;
@group(0) @binding(4) var weightedFg: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var weightedBg: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var<uniform> params: ExponentParams;

fn colorAlpha(maskVal: f32, exponent: f32) -> f32 {
  let a = clamp(maskVal, 0.0, 1.0);
  if (exponent == 1.0) {
    return a;
  }
  return pow(a, exponent);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(imageTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let color = textureLoad(imageTex, pos, 0).rgb;
  let alpha = colorAlpha(textureLoad(maskTex, pos, 0).r, params.exponent);
  let bf = textureLoad(blurredFg, pos, 0);
  let bb = textureLoad(blurredBg, pos, 0);
  let meanFg = bf.rgb / (bf.a + K_EPSILON);
  let meanBg = bb.rgb / (bb.a + K_EPSILON);
  let residual = color - alpha * meanFg - (1.0 - alpha) * meanBg;
  let fg = clamp(meanFg + alpha * residual, vec3<f32>(0.0), vec3<f32>(1.0));
  textureStore(weightedFg, pos, vec4<f32>(fg * alpha, alpha));
  textureStore(weightedBg, pos, vec4<f32>(meanBg * (1.0 - alpha), 1.0 - alpha));
}
`,

  fuseAndComposite: /* wgsl */ `
const K_EPSILON: f32 = 1e-5;

struct ExponentParams {
  exponent: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var imageTex: texture_2d<f32>;
@group(0) @binding(1) var maskTex: texture_2d<f32>;
@group(0) @binding(2) var blurredFg: texture_2d<f32>;
@group(0) @binding(3) var blurredBg: texture_2d<f32>;
@group(0) @binding(4) var alphaMask: texture_2d<f32>;
@group(0) @binding(5) var outputTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var<uniform> params: ExponentParams;

fn colorAlpha(maskVal: f32, exponent: f32) -> f32 {
  let a = clamp(maskVal, 0.0, 1.0);
  if (exponent == 1.0) {
    return a;
  }
  return pow(a, exponent);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(imageTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let color = textureLoad(imageTex, pos, 0).rgb;
  let outAlpha = clamp(textureLoad(alphaMask, pos, 0).r, 0.0, 1.0);
  let cAlpha = colorAlpha(textureLoad(maskTex, pos, 0).r, params.exponent);
  let bf = textureLoad(blurredFg, pos, 0);
  let bb = textureLoad(blurredBg, pos, 0);
  let meanFg = bf.rgb / (bf.a + K_EPSILON);
  let meanBg = bb.rgb / (bb.a + K_EPSILON);
  let residual = color - cAlpha * meanFg - (1.0 - cAlpha) * meanBg;
  let fg = clamp(meanFg + cAlpha * residual, vec3<f32>(0.0), vec3<f32>(1.0));
  textureStore(outputTex, pos, vec4<f32>(fg * outAlpha, outAlpha));
}
`,

  fuseAndCompositeWithForeground: /* wgsl */ `
const K_EPSILON: f32 = 1e-5;

struct ExponentParams {
  exponent: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var imageTex: texture_2d<f32>;
@group(0) @binding(1) var maskTex: texture_2d<f32>;
@group(0) @binding(2) var blurredFg: texture_2d<f32>;
@group(0) @binding(3) var blurredBg: texture_2d<f32>;
@group(0) @binding(4) var alphaMask: texture_2d<f32>;
@group(0) @binding(5) var outputTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var foregroundTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var<uniform> params: ExponentParams;

fn colorAlpha(maskVal: f32, exponent: f32) -> f32 {
  let a = clamp(maskVal, 0.0, 1.0);
  if (exponent == 1.0) {
    return a;
  }
  return pow(a, exponent);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(imageTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let color = textureLoad(imageTex, pos, 0).rgb;
  let outAlpha = clamp(textureLoad(alphaMask, pos, 0).r, 0.0, 1.0);
  let cAlpha = colorAlpha(textureLoad(maskTex, pos, 0).r, params.exponent);
  let bf = textureLoad(blurredFg, pos, 0);
  let bb = textureLoad(blurredBg, pos, 0);
  let meanFg = bf.rgb / (bf.a + K_EPSILON);
  let meanBg = bb.rgb / (bb.a + K_EPSILON);
  let residual = color - cAlpha * meanFg - (1.0 - cAlpha) * meanBg;
  let fg = clamp(meanFg + cAlpha * residual, vec3<f32>(0.0), vec3<f32>(1.0));
  textureStore(outputTex, pos, vec4<f32>(fg * outAlpha, outAlpha));
  textureStore(foregroundTex, pos, vec4<f32>(fg, 1.0));
}
`,

  pullFromImage: /* wgsl */ `
${SHARED_PULL_PUSH_HELPERS}

@group(0) @binding(0) var imageTex: texture_2d<f32>;
@group(0) @binding(1) var minimumMask: texture_2d<f32>;
@group(0) @binding(2) var maximumMask: texture_2d<f32>;
@group(0) @binding(3) var coarseSubject: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var coarseBackground: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let coarseDims = textureDimensions(coarseSubject);
  if (id.x >= coarseDims.x || id.y >= coarseDims.y) {
    return;
  }
  let fineDims = textureDimensions(imageTex);
  var subject = vec4<f32>(0.0);
  var background = vec4<f32>(0.0);
  for (var dy: u32 = 0u; dy < 2u; dy = dy + 1u) {
    for (var dx: u32 = 0u; dx < 2u; dx = dx + 1u) {
      let fine = id.xy * 2u + vec2<u32>(dx, dy);
      if (fine.x < fineDims.x && fine.y < fineDims.y) {
        let seeds = seedsAt(imageTex, minimumMask, maximumMask, vec2<i32>(fine));
        subject = subject + seeds.subject;
        background = background + seeds.background;
      }
    }
  }
  let outPos = vec2<i32>(id.xy);
  textureStore(coarseSubject, outPos, pullSum(subject));
  textureStore(coarseBackground, outPos, pullSum(background));
}
`,

  pullDown: /* wgsl */ `
${SHARED_PULL_PUSH_HELPERS}

@group(0) @binding(0) var fineSubject: texture_2d<f32>;
@group(0) @binding(1) var fineBackground: texture_2d<f32>;
@group(0) @binding(2) var coarseSubject: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var coarseBackground: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let coarseDims = textureDimensions(coarseSubject);
  if (id.x >= coarseDims.x || id.y >= coarseDims.y) {
    return;
  }
  let fineDims = textureDimensions(fineSubject);
  var subject = vec4<f32>(0.0);
  var background = vec4<f32>(0.0);
  for (var dy: u32 = 0u; dy < 2u; dy = dy + 1u) {
    for (var dx: u32 = 0u; dx < 2u; dx = dx + 1u) {
      let fine = id.xy * 2u + vec2<u32>(dx, dy);
      if (fine.x < fineDims.x && fine.y < fineDims.y) {
        subject = subject + textureLoad(fineSubject, vec2<i32>(fine), 0);
        background = background + textureLoad(fineBackground, vec2<i32>(fine), 0);
      }
    }
  }
  let outPos = vec2<i32>(id.xy);
  textureStore(coarseSubject, outPos, pullSum(subject));
  textureStore(coarseBackground, outPos, pullSum(background));
}
`,

  pushUp: /* wgsl */ `
${SHARED_PULL_PUSH_HELPERS}

struct PushParams {
  isTop: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var seedSubject: texture_2d<f32>;
@group(0) @binding(1) var seedBackground: texture_2d<f32>;
@group(0) @binding(2) var coarseSubject: texture_2d<f32>;
@group(0) @binding(3) var coarseBackground: texture_2d<f32>;
@group(0) @binding(4) var filledSubject: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var filledBackground: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var<uniform> params: PushParams;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(filledSubject);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let subject = textureLoad(seedSubject, pos, 0);
  let background = textureLoad(seedBackground, pos, 0);
  if (params.isTop > 0.5) {
    textureStore(filledSubject, pos, vec4<f32>(subject.rgb / max(subject.a, K_EPSILON), select(0.0, 1.0, subject.a > 0.0)));
    textureStore(filledBackground, pos, vec4<f32>(background.rgb / max(background.a, K_EPSILON), select(0.0, 1.0, background.a > 0.0)));
    return;
  }
  textureStore(filledSubject, pos, fillWith(subject, coarseSample(coarseSubject, id.xy, dims)));
  textureStore(filledBackground, pos, fillWith(background, coarseSample(coarseBackground, id.xy, dims)));
}
`,

  consistentTrust: /* wgsl */ `
${SHARED_PULL_PUSH_HELPERS}

@group(0) @binding(0) var imageTex: texture_2d<f32>;
@group(0) @binding(1) var minimumMask: texture_2d<f32>;
@group(0) @binding(2) var maximumMask: texture_2d<f32>;
@group(0) @binding(3) var filledSubject: texture_2d<f32>;
@group(0) @binding(4) var filledBackground: texture_2d<f32>;
@group(0) @binding(5) var trustTex: texture_storage_2d<r32float, write>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(imageTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let seeds = seedsAt(imageTex, minimumMask, maximumMask, pos);
  let subject = fillWith(seeds.subject, coarseSample(filledSubject, id.xy, dims));
  let background = fillWith(seeds.background, coarseSample(filledBackground, id.xy, dims));
  let color = textureLoad(imageTex, pos, 0).rgb;
  let axis = subject.rgb - background.rgb;
  let axisLen = max(dot(axis, axis), 1e-8);
  let coverage = clamp(dot(color - background.rgb, axis) / axisLen, 0.0, 1.0);
  let offLine = color - (coverage * subject.rgb + (1.0 - coverage) * background.rgb);
  let fit = 1.0 - smoothstep(K_FIT_LOW, K_FIT_HIGH, dot(offLine, offLine) / axisLen);
  let trust = smoothstep(K_SEPARATION_LOW, K_SEPARATION_HIGH, dot(axis, axis)) * fit * subject.a * background.a;
  textureStore(trustTex, pos, vec4<f32>(trust, 0.0, 0.0, 1.0));
}
`,

  consistentComposite: /* wgsl */ `
${SHARED_PULL_PUSH_HELPERS}

struct ConsistentParams {
  protectsSubject: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var imageTex: texture_2d<f32>;
@group(0) @binding(1) var maskTex: texture_2d<f32>;
@group(0) @binding(2) var minimumMask: texture_2d<f32>;
@group(0) @binding(3) var maximumMask: texture_2d<f32>;
@group(0) @binding(4) var filledSubject: texture_2d<f32>;
@group(0) @binding(5) var filledBackground: texture_2d<f32>;
@group(0) @binding(6) var blurredTrust: texture_2d<f32>;
@group(0) @binding(7) var alphaMask: texture_2d<f32>;
@group(0) @binding(8) var outputTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(9) var<uniform> params: ConsistentParams;

fn computeConsistentColor(id: vec2<u32>, dims: vec2<u32>) -> vec3<f32> {
  let pos = vec2<i32>(id);
  let color = textureLoad(imageTex, pos, 0).rgb;
  if (textureLoad(minimumMask, pos, 0).r >= K_SURE_SUBJECT) {
    return color;
  }
  let maskVal = clamp(textureLoad(maskTex, pos, 0).r, 0.0, 1.0);
  let seeds = seedsAt(imageTex, minimumMask, maximumMask, pos);
  let subject = fillWith(seeds.subject, coarseSample(filledSubject, id, dims));
  let background = fillWith(seeds.background, coarseSample(filledBackground, id, dims));
  let axis = subject.rgb - background.rgb;
  let axisLen = max(dot(axis, axis), 1e-8);
  var coverage = clamp(dot(color - background.rgb, axis) / axisLen, 0.0, 1.0);
  if (params.protectsSubject > 0.5 && maskVal < K_SURE_SUBJECT) {
    coverage = max(coverage, maskVal);
  }
  let estimate = subject.rgb + coverage * (color - coverage * subject.rgb - (1.0 - coverage) * background.rgb);
  let step = estimate - color;
  var scale = 1.0;
  for (var ch = 0; ch < 3; ch = ch + 1) {
    let s = step[ch];
    let c = color[ch];
    if (s > 1e-6) {
      scale = min(scale, (max(c, 1.0) - c) / s);
    } else if (s < -1e-6) {
      scale = min(scale, (min(c, 0.0) - c) / s);
    }
  }
  scale = max(scale, 0.0);
  let trust = clamp(textureLoad(blurredTrust, pos, 0).r, 0.0, 1.0);
  return mix(color, color + step * scale, trust);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(imageTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let alpha = clamp(textureLoad(alphaMask, pos, 0).r, 0.0, 1.0);
  let result = computeConsistentColor(id.xy, dims);
  textureStore(outputTex, pos, vec4<f32>(result * alpha, alpha));
}
`,

  consistentCompositeWithForeground: /* wgsl */ `
${SHARED_PULL_PUSH_HELPERS}

struct ConsistentParams {
  protectsSubject: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var imageTex: texture_2d<f32>;
@group(0) @binding(1) var maskTex: texture_2d<f32>;
@group(0) @binding(2) var minimumMask: texture_2d<f32>;
@group(0) @binding(3) var maximumMask: texture_2d<f32>;
@group(0) @binding(4) var filledSubject: texture_2d<f32>;
@group(0) @binding(5) var filledBackground: texture_2d<f32>;
@group(0) @binding(6) var blurredTrust: texture_2d<f32>;
@group(0) @binding(7) var alphaMask: texture_2d<f32>;
@group(0) @binding(8) var outputTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(9) var foregroundTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(10) var<uniform> params: ConsistentParams;

fn computeConsistentColor(id: vec2<u32>, dims: vec2<u32>) -> vec3<f32> {
  let pos = vec2<i32>(id);
  let color = textureLoad(imageTex, pos, 0).rgb;
  if (textureLoad(minimumMask, pos, 0).r >= K_SURE_SUBJECT) {
    return color;
  }
  let maskVal = clamp(textureLoad(maskTex, pos, 0).r, 0.0, 1.0);
  let seeds = seedsAt(imageTex, minimumMask, maximumMask, pos);
  let subject = fillWith(seeds.subject, coarseSample(filledSubject, id, dims));
  let background = fillWith(seeds.background, coarseSample(filledBackground, id, dims));
  let axis = subject.rgb - background.rgb;
  let axisLen = max(dot(axis, axis), 1e-8);
  var coverage = clamp(dot(color - background.rgb, axis) / axisLen, 0.0, 1.0);
  if (params.protectsSubject > 0.5 && maskVal < K_SURE_SUBJECT) {
    coverage = max(coverage, maskVal);
  }
  let estimate = subject.rgb + coverage * (color - coverage * subject.rgb - (1.0 - coverage) * background.rgb);
  let step = estimate - color;
  var scale = 1.0;
  for (var ch = 0; ch < 3; ch = ch + 1) {
    let s = step[ch];
    let c = color[ch];
    if (s > 1e-6) {
      scale = min(scale, (max(c, 1.0) - c) / s);
    } else if (s < -1e-6) {
      scale = min(scale, (min(c, 0.0) - c) / s);
    }
  }
  scale = max(scale, 0.0);
  let trust = clamp(textureLoad(blurredTrust, pos, 0).r, 0.0, 1.0);
  return mix(color, color + step * scale, trust);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(imageTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let alpha = clamp(textureLoad(alphaMask, pos, 0).r, 0.0, 1.0);
  let result = computeConsistentColor(id.xy, dims);
  textureStore(outputTex, pos, vec4<f32>(result * alpha, alpha));
  textureStore(foregroundTex, pos, vec4<f32>(result, 1.0));
}
`,

  edgeTintSeeds: /* wgsl */ `
${SHARED_PULL_PUSH_HELPERS}

@group(0) @binding(0) var imageTex: texture_2d<f32>;
@group(0) @binding(1) var coreMask: texture_2d<f32>;
@group(0) @binding(2) var negativeLuminance: texture_storage_2d<r32float, write>;
@group(0) @binding(3) var coreTex: texture_storage_2d<r32float, write>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(imageTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let isCore = textureLoad(coreMask, pos, 0).r >= K_SURE_SUBJECT;
  let lum = dot(textureLoad(imageTex, pos, 0).rgb, K_LUMINANCE);
  textureStore(negativeLuminance, pos, vec4<f32>(select(K_NO_CORE, -lum, isCore), 0.0, 0.0, 1.0));
  textureStore(coreTex, pos, vec4<f32>(select(0.0, 1.0, isCore), 0.0, 0.0, 1.0));
}
`,

  edgeTintGate: /* wgsl */ `
${SHARED_PULL_PUSH_HELPERS}

@group(0) @binding(0) var imageTex: texture_2d<f32>;
@group(0) @binding(1) var coreMask: texture_2d<f32>;
@group(0) @binding(2) var clearMask: texture_2d<f32>;
@group(0) @binding(3) var filledCore: texture_2d<f32>;
@group(0) @binding(4) var filledClear: texture_2d<f32>;
@group(0) @binding(5) var gateTex: texture_storage_2d<r32float, write>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(imageTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let seeds = seedsAt(imageTex, coreMask, clearMask, pos);
  let core = fillWith(seeds.subject, coarseSample(filledCore, id.xy, dims));
  let clear = fillWith(seeds.background, coarseSample(filledClear, id.xy, dims));
  var value = 1.0;
  if (core.a > 0.0 && clear.a > 0.0) {
    let color = textureLoad(imageTex, pos, 0).rgb;
    let axis = core.rgb - clear.rgb;
    let axisLen = max(dot(axis, axis), 1e-8);
    let coverage = clamp(dot(color - clear.rgb, axis) / axisLen, 0.0, 1.0);
    let offLine = color - (coverage * core.rgb + (1.0 - coverage) * clear.rgb);
    let fit = 1.0 - smoothstep(K_FIT_LOW, K_FIT_HIGH, dot(offLine, offLine) / axisLen);
    value = 1.0 - smoothstep(K_SEPARATION_LOW, K_SEPARATION_HIGH, dot(axis, axis)) * (1.0 - fit);
  }
  textureStore(gateTex, pos, vec4<f32>(value, 0.0, 0.0, 1.0));
}
`,

  edgeTintComposite: /* wgsl */ `
${SHARED_PULL_PUSH_HELPERS}

struct TintParams {
  strength: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var imageTex: texture_2d<f32>;
@group(0) @binding(1) var alphaMask: texture_2d<f32>;
@group(0) @binding(2) var coreMask: texture_2d<f32>;
@group(0) @binding(3) var filledCore: texture_2d<f32>;
@group(0) @binding(4) var brightestCore: texture_2d<f32>;
@group(0) @binding(5) var blurredCore: texture_2d<f32>;
@group(0) @binding(6) var blurredGate: texture_2d<f32>;
@group(0) @binding(7) var colorsTex: texture_2d<f32>;
@group(0) @binding(8) var outputTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(9) var<uniform> params: TintParams;

fn computeTinted(id: vec2<u32>, dims: vec2<u32>) -> vec3<f32> {
  let pos = vec2<i32>(id);
  let color = textureLoad(colorsTex, pos, 0).rgb;
  let weight = params.strength
    * (1.0 - clamp(textureLoad(blurredCore, pos, 0).r, 0.0, 1.0))
    * clamp(textureLoad(blurredGate, pos, 0).r, 0.0, 1.0);
  if (weight <= 0.0) {
    return color;
  }
  let seedWeight = select(0.0, 1.0, textureLoad(coreMask, pos, 0).r >= K_SURE_SUBJECT);
  let core = fillWith(
    vec4<f32>(textureLoad(imageTex, pos, 0).rgb * seedWeight, seedWeight),
    coarseSample(filledCore, id, dims)
  );
  let coreLum = dot(core.rgb, K_LUMINANCE);
  if (core.a <= 0.0 || coreLum <= 1e-4) {
    return color;
  }
  var targetLuminance = max(dot(color, K_LUMINANCE), 0.0);
  let negBrightest = textureLoad(brightestCore, pos, 0).r;
  if (negBrightest < K_NO_CORE) {
    targetLuminance = min(targetLuminance, -negBrightest);
  }
  var tinted = core.rgb * (targetLuminance / coreLum);
  let peak = max(tinted.r, max(tinted.g, tinted.b));
  let limit = max(1.0, max(color.r, max(color.g, color.b)));
  if (peak > limit) {
    tinted = tinted * (limit / peak);
  }
  return mix(color, tinted, weight);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(imageTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let alpha = clamp(textureLoad(alphaMask, pos, 0).r, 0.0, 1.0);
  let result = computeTinted(id.xy, dims);
  textureStore(outputTex, pos, vec4<f32>(result * alpha, alpha));
}
`,

  edgeTintCompositeWithForeground: /* wgsl */ `
${SHARED_PULL_PUSH_HELPERS}

struct TintParams {
  strength: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var imageTex: texture_2d<f32>;
@group(0) @binding(1) var alphaMask: texture_2d<f32>;
@group(0) @binding(2) var coreMask: texture_2d<f32>;
@group(0) @binding(3) var filledCore: texture_2d<f32>;
@group(0) @binding(4) var brightestCore: texture_2d<f32>;
@group(0) @binding(5) var blurredCore: texture_2d<f32>;
@group(0) @binding(6) var blurredGate: texture_2d<f32>;
@group(0) @binding(7) var colorsTex: texture_2d<f32>;
@group(0) @binding(8) var outputTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(9) var foregroundTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(10) var<uniform> params: TintParams;

fn computeTinted(id: vec2<u32>, dims: vec2<u32>) -> vec3<f32> {
  let pos = vec2<i32>(id);
  let color = textureLoad(colorsTex, pos, 0).rgb;
  let weight = params.strength
    * (1.0 - clamp(textureLoad(blurredCore, pos, 0).r, 0.0, 1.0))
    * clamp(textureLoad(blurredGate, pos, 0).r, 0.0, 1.0);
  if (weight <= 0.0) {
    return color;
  }
  let seedWeight = select(0.0, 1.0, textureLoad(coreMask, pos, 0).r >= K_SURE_SUBJECT);
  let core = fillWith(
    vec4<f32>(textureLoad(imageTex, pos, 0).rgb * seedWeight, seedWeight),
    coarseSample(filledCore, id, dims)
  );
  let coreLum = dot(core.rgb, K_LUMINANCE);
  if (core.a <= 0.0 || coreLum <= 1e-4) {
    return color;
  }
  var targetLuminance = max(dot(color, K_LUMINANCE), 0.0);
  let negBrightest = textureLoad(brightestCore, pos, 0).r;
  if (negBrightest < K_NO_CORE) {
    targetLuminance = min(targetLuminance, -negBrightest);
  }
  var tinted = core.rgb * (targetLuminance / coreLum);
  let peak = max(tinted.r, max(tinted.g, tinted.b));
  let limit = max(1.0, max(color.r, max(color.g, color.b)));
  if (peak > limit) {
    tinted = tinted * (limit / peak);
  }
  return mix(color, tinted, weight);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(imageTex);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(id.xy);
  let alpha = clamp(textureLoad(alphaMask, pos, 0).r, 0.0, 1.0);
  let result = computeTinted(id.xy, dims);
  textureStore(outputTex, pos, vec4<f32>(result * alpha, alpha));
  textureStore(foregroundTex, pos, vec4<f32>(result, 1.0));
}
`,
};
