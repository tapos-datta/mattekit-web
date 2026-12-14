import { MATTEKIT_VERSION, detectRuntimeCapabilities, type RuntimeCapabilities } from 'mattekit';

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

export function mountApp(container: HTMLElement): void {
  const entries = getCapabilityEntries();
  const listItems = entries
    .map(
      (entry) =>
        `<li data-capability="${entry.label.toLowerCase().replace(/\s+/g, '-')}" data-available="${String(entry.available)}">
          <span>${entry.label}</span>
          <strong>${entry.available ? 'Available' : 'Unavailable'}</strong>
        </li>`,
    )
    .join('');

  container.innerHTML = `
    <main class="shell">
      <header class="header">
        <h1>MatteKit Web</h1>
        <p class="version" data-testid="mattekit-version">mattekit v${MATTEKIT_VERSION}</p>
      </header>
      <p class="summary">Local in-browser edge refinement and foreground color decontamination.</p>
      <section class="panel" aria-labelledby="capabilities-heading">
        <h2 id="capabilities-heading">Browser Runtime Capabilities</h2>
        <ul class="capabilities">${listItems}</ul>
      </section>
    </main>
  `;
}
