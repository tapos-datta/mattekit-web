import { element } from '../element.js';

export interface DropZoneOptions {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly onFile: (file: File) => void;
}

export interface DropZone {
  readonly root: HTMLElement;
  /** Shows the name of the loaded file, or the hint when there is none. */
  readonly showFileName: (name: string | null) => void;
}

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** An arrow that points up, out of a tray. */
function createUploadIcon(): SVGElement {
  const icon = document.createElementNS(SVG_NAMESPACE, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('class', 'drop-zone-icon');
  icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NAMESPACE, 'path');
  path.setAttribute('d', 'M12 16V4M7 9l5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4');
  icon.append(path);
  return icon;
}

/** A file picker that also accepts a dropped file. The native input gives it keyboard support. */
export function createDropZone(options: DropZoneOptions): DropZone {
  const input = element('input', {
    type: 'file',
    id: options.id,
    accept: 'image/*',
    className: 'visually-hidden',
  });
  const detail = element('span', { className: 'drop-zone-detail' }, options.hint);
  const zone = element(
    'label',
    { className: 'drop-zone', htmlFor: options.id },
    input,
    createUploadIcon(),
    element('span', { className: 'drop-zone-label' }, options.label),
    detail,
  );

  const accept = (file: File | undefined): void => {
    if (file) {
      options.onFile(file);
    }
  };

  input.addEventListener('change', () => {
    accept(input.files?.[0]);
    // Allows the same file to be chosen again after it was changed on disk.
    input.value = '';
  });
  zone.addEventListener('dragover', (event) => {
    event.preventDefault();
    zone.classList.add('is-target');
  });
  zone.addEventListener('dragleave', () => {
    zone.classList.remove('is-target');
  });
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    zone.classList.remove('is-target');
    accept(event.dataTransfer?.files[0]);
  });
  return {
    root: zone,
    showFileName: (name) => {
      detail.textContent = name ?? options.hint;
    },
  };
}
