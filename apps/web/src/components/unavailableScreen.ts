import { detectRuntimeCapabilities } from 'mattekit';
import type { RuntimeCapabilities } from 'mattekit';
import { element } from '../element.js';

export interface CapabilityEntry {
  readonly label: string;
  readonly available: boolean;
}

export function getCapabilityEntries(
  capabilities: RuntimeCapabilities = detectRuntimeCapabilities(),
): CapabilityEntry[] {
  return [
    { label: 'WebGPU', available: capabilities.webgpu },
    { label: 'WebAssembly', available: capabilities.webAssembly },
    { label: 'Canvas 2D', available: capabilities.canvas },
    { label: 'OffscreenCanvas', available: capabilities.offscreenCanvas },
  ];
}

/** Replaces the editor when the browser cannot run the refinement. */
export function createUnavailableScreen(message: string): HTMLElement {
  return element(
    'main',
    { className: 'unavailable' },
    element('h2', {}, 'This browser cannot run MatteKit'),
    element('p', {}, message),
    element('p', {}, 'Use a current version of Chrome, Edge, or Safari with WebGPU turned on.'),
    element(
      'ul',
      { className: 'capabilities' },
      ...getCapabilityEntries().map(({ label, available }) =>
        element(
          'li',
          {},
          element('span', {}, label),
          element('strong', {}, available ? 'Available' : 'Not available'),
        ),
      ),
    ),
    element(
      'p',
      { className: 'unavailable-guide' },
      element('a', { href: '#overview' }, 'Read the library overview and API guide below'),
    ),
  );
}
