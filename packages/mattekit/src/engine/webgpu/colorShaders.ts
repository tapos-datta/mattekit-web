/** Inline WGSL shaders for sRGB/linear color ingest, stored-value mask scaling, and output readback. */

export const INGEST_IMAGE_SRGB_TO_LINEAR_WGSL = /* wgsl */ `
@group(0) @binding(0) var sourceTexture: texture_2d<f32>;
@group(0) @binding(1) var destTexture: texture_storage_2d<rgba16float, write>;

fn srgbToLinearChannel(c: f32) -> f32 {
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
  let pixel = textureLoad(sourceTexture, vec2<i32>(id.xy), 0);
  // Fully transparent pixels have no valid color and count as black.
  if (pixel.a <= 0.0) {
    textureStore(destTexture, vec2<i32>(id.xy), vec4<f32>(0.0, 0.0, 0.0, 1.0));
    return;
  }
  let linear = vec3<f32>(
    srgbToLinearChannel(clamp(pixel.r, 0.0, 1.0)),
    srgbToLinearChannel(clamp(pixel.g, 0.0, 1.0)),
    srgbToLinearChannel(clamp(pixel.b, 0.0, 1.0))
  );
  textureStore(destTexture, vec2<i32>(id.xy), vec4<f32>(linear, 1.0));
}
`;

export const EXPORT_LINEAR_TO_SRGB_WGSL = /* wgsl */ `
struct ExportParams {
  // 0 = straight output, 1 = premultiplied output
  outputPremultiplied: f32,
  // 0 = source is straight RGB, 1 = source is premultiplied RGB
  sourcePremultiplied: f32,
  _pad0: f32,
  _pad1: f32,
};

@group(0) @binding(0) var sourceTexture: texture_2d<f32>;
@group(0) @binding(1) var destTexture: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(2) var<uniform> params: ExportParams;

fn linearToSrgbChannel(c: f32) -> f32 {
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
  let raw = textureLoad(sourceTexture, vec2<i32>(id.xy), 0);
  let alpha = clamp(raw.a, 0.0, 1.0);
  var straightLinear = raw.rgb;
  if (params.sourcePremultiplied > 0.5) {
    if (alpha > 1e-5) {
      straightLinear = raw.rgb / alpha;
    } else {
      straightLinear = vec3<f32>(0.0);
    }
  }
  let srgb = vec3<f32>(
    linearToSrgbChannel(straightLinear.r),
    linearToSrgbChannel(straightLinear.g),
    linearToSrgbChannel(straightLinear.b)
  );
  let outRgb = select(srgb, srgb * alpha, params.outputPremultiplied > 0.5);
  textureStore(destTexture, vec2<i32>(id.xy), vec4<f32>(outRgb, alpha));
}
`;

export const EXPORT_MASK_TO_GRAY_RGBA_WGSL = /* wgsl */ `
@group(0) @binding(0) var sourceMask: texture_2d<f32>;
@group(0) @binding(1) var destTexture: texture_storage_2d<rgba8unorm, write>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(destTexture);
  if (id.x >= dims.x || id.y >= dims.y) {
    return;
  }
  let value = clamp(textureLoad(sourceMask, vec2<i32>(id.xy), 0).r, 0.0, 1.0);
  textureStore(destTexture, vec2<i32>(id.xy), vec4<f32>(value, value, value, 1.0));
}
`;
