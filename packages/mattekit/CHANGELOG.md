# Changelog

## 0.1.0

First version, with the photo pipeline of MatteKit 0.4.0 for Swift.

- `MatteProcessor` with `refine`, and `cutout` with a `MaskProvider`.
- Color methods `consistent` (default) and `blurFusion`, and edge tint.
- Mask options: guided filter, edge shift, feather, inward feather, and channel selection.
- Output as `ImageData`, as a mask, as foreground colors, or as a PNG with straight alpha.
- Cancellation with `AbortSignal`, a GPU memory limit, and errors with a code.
