import { element } from '../element.js';

export interface DropZoneOptions {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly onFile: (file: File) => void;
}

/** A file picker that also accepts a dropped file. The native input gives it keyboard support. */
export function createDropZone(options: DropZoneOptions): HTMLElement {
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
    element('span', { className: 'drop-zone-label' }, options.label),
    detail,
  );

  const accept = (file: File | undefined): void => {
    if (file) {
      detail.textContent = file.name;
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
  return zone;
}
