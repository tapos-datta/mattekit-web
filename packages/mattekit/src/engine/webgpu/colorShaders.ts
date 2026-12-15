/**
 * Inline WGSL shaders for image ingest and result export.
 *
 * The pipeline works in linear Display P3 with the bottom row first, as Core Image gives it to the Swift
 * engine. The color thresholds and luminance weights are defined for these primaries, and the pull-push
 * pyramid groups pixels from the first row, so both choices change edge colors.
 */

export const INGEST_IMAGE_WGSL = /* wgsl */ `
struct IngestParams {
  // 0 = source is Display P3, 1 = source is sRGB
  sourceIsSrgb: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var sourceTexture: texture_2d<f32>;
@group(0) @binding(1) var destTexture: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var<uniform> params: IngestParams;

// Columns of the linear sRGB to linear Display P3 matrix.
const SRGB_TO_DISPLAY_P3 = mat3x3<f32>(
  vec3<f32>(0.8224620, 0.0331942, 0.0170826),
  vec3<f32>(0.1775380, 0.9668058, 0.0723974),
  vec3<f32>(0.0, 0.0, 0.9105199)
);

fn decodeChannel(c: f32) -> f32 {
  if (c <= 0.04045) {
    return c / 12.92;
  }
  return pow((c + 0.055) / 1.055, 2.4);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(destTexture);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let destination = vec2<u32>(id.x, dims.y - 1u - id.y);
  let pixel = textureLoad(sourceTexture, id.xy, 0);
  // Fully transparent pixels have no valid color and count as black.
  if (pixel.a <= 0.0) {
    textureStore(destTexture, destination, vec4<f32>(0.0, 0.0, 0.0, 1.0));
    return;
  }
  let decoded = vec3<f32>(decodeChannel(pixel.r), decodeChannel(pixel.g), decodeChannel(pixel.b));
  let linear = select(decoded, SRGB_TO_DISPLAY_P3 * decoded, params.sourceIsSrgb > 0.5);
  textureStore(destTexture, destination, vec4<f32>(linear, 1.0));
}
`;

export const EXPORT_IMAGE_WGSL = /* wgsl */ `
struct ExportParams {
  // 0 = straight output, 1 = premultiplied output
  outputPremultiplied: f32,
  // 0 = source is straight RGB, 1 = source is premultiplied RGB
  sourcePremultiplied: f32,
  // 0 = output is Display P3, 1 = output is sRGB
  outputIsSrgb: f32,
  _pad0: f32,
};

@group(0) @binding(0) var sourceTexture: texture_2d<f32>;
@group(0) @binding(1) var destTexture: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(2) var<uniform> params: ExportParams;

// Columns of the linear Display P3 to linear sRGB matrix.
const DISPLAY_P3_TO_SRGB = mat3x3<f32>(
  vec3<f32>(1.2249402, -0.0420570, -0.0196376),
  vec3<f32>(-0.2249402, 1.0420570, -0.0786361),
  vec3<f32>(0.0, 0.0, 1.0982736)
);

fn encodeChannel(c: f32) -> f32 {
  let clamped = clamp(c, 0.0, 1.0);
  if (clamped <= 0.0031308) {
    return 12.92 * clamped;
  }
  return 1.055 * pow(clamped, 1.0 / 2.4) - 0.055;
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(destTexture);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let raw = textureLoad(sourceTexture, vec2<u32>(id.x, dims.y - 1u - id.y), 0);
  let alpha = clamp(raw.a, 0.0, 1.0);
  var straight = raw.rgb;
  if (params.sourcePremultiplied > 0.5) {
    if (alpha > 1e-5) {
      straight = raw.rgb / alpha;
    } else {
      straight = vec3<f32>(0.0);
    }
  }
  let linear = select(straight, DISPLAY_P3_TO_SRGB * straight, params.outputIsSrgb > 0.5);
  let encoded = vec3<f32>(encodeChannel(linear.r), encodeChannel(linear.g), encodeChannel(linear.b));
  let outRgb = select(encoded, encoded * alpha, params.outputPremultiplied > 0.5);
  textureStore(destTexture, id.xy, vec4<f32>(outRgb, alpha));
}
`;

export const EXPORT_MASK_WGSL = /* wgsl */ `
@group(0) @binding(0) var sourceMask: texture_2d<f32>;
@group(0) @binding(1) var destTexture: texture_storage_2d<rgba8unorm, write>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(destTexture);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let value = clamp(textureLoad(sourceMask, vec2<u32>(id.x, dims.y - 1u - id.y), 0).r, 0.0, 1.0);
  textureStore(destTexture, id.xy, vec4<f32>(value, value, value, 1.0));
}
`;
