import { describe, expect, it } from 'vitest';
import { MATTEKIT_VERSION } from 'mattekit';
import { getCapabilityEntries } from '../src/components/unavailableScreen.js';

describe('@mattekit/web smoke test', () => {
  it('resolves the workspace mattekit package', () => {
    expect(MATTEKIT_VERSION).toBe('0.1.0');
  });

  it('maps runtime capabilities into display entries', () => {
    const entries = getCapabilityEntries({
      webgpu: true,
      webAssembly: true,
      canvas: true,
      offscreenCanvas: false,
    });

    expect(entries).toEqual([
      { label: 'WebGPU', available: true },
      { label: 'WebAssembly', available: true },
      { label: 'Canvas 2D', available: true },
      { label: 'OffscreenCanvas', available: false },
    ]);
  });
});
