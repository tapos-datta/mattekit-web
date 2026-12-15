import { describe, expect, it } from 'vitest';
import manifest from '../package.json' with { type: 'json' };
import { MATTEKIT_VERSION, detectRuntimeCapabilities } from '../src/index.js';

describe('mattekit package smoke test', () => {
  it('exports the package version', () => {
    expect(MATTEKIT_VERSION).toBe(manifest.version);
  });

  it('detects runtime capabilities without throwing outside a browser', () => {
    const capabilities = detectRuntimeCapabilities();

    expect(capabilities.webAssembly).toBe(true);
    expect(typeof capabilities.webgpu).toBe('boolean');
    expect(typeof capabilities.canvas).toBe('boolean');
    expect(typeof capabilities.offscreenCanvas).toBe('boolean');
  });
});
