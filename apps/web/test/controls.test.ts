import { MATTE_CONFIGURATION_PHOTO } from 'mattekit';
import { describe, expect, it } from 'vitest';
import { CONTROLS } from '../src/controls.js';

describe('CONTROLS', () => {
  it('writes the value that it reads, for every slider and option', () => {
    for (const control of CONTROLS) {
      if (control.kind === 'slider') {
        for (const value of [control.minimum, control.maximum]) {
          expect(control.read(control.write(MATTE_CONFIGURATION_PHOTO, value))).toBe(value);
        }
      } else if (control.kind === 'select') {
        for (const { value } of control.options) {
          expect(control.read(control.write(MATTE_CONFIGURATION_PHOTO, value))).toBe(value);
        }
      } else {
        for (const value of [true, false]) {
          expect(control.read(control.write(MATTE_CONFIGURATION_PHOTO, value))).toBe(value);
        }
      }
    }
  });

  it('keeps the other edge settings when one changes', () => {
    const shift = CONTROLS.find((control) => control.id === 'edge-shift');
    const feather = CONTROLS.find((control) => control.id === 'edge-feather');
    if (shift?.kind !== 'slider' || feather?.kind !== 'slider') {
      throw new Error('Missing edge controls.');
    }
    const configuration = feather.write(shift.write(MATTE_CONFIGURATION_PHOTO, -2), 3);
    expect(configuration.edge).toEqual({ shift: -2, feather: 3, inwardFeather: null });
  });

  it('shows the Blur-Fusion settings only for that method', () => {
    const exponent = CONTROLS.find((control) => control.id === 'color-mask-exponent');
    expect(exponent?.isVisible?.(MATTE_CONFIGURATION_PHOTO)).toBe(false);
    expect(
      exponent?.isVisible?.({
        ...MATTE_CONFIGURATION_PHOTO,
        colorEstimation: { kind: 'blurFusion' },
      }),
    ).toBe(true);
  });
});
