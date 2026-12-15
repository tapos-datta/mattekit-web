import { MATTEKIT_VERSION } from 'mattekit';
import { createControlPanel } from './components/controlPanel.js';
import { createDropZone } from './components/dropZone.js';
import type { DropZone } from './components/dropZone.js';
import { PreviewCanvas } from './components/previewCanvas.js';
import type { PreviewLayer, PreviewReference } from './components/previewCanvas.js';
import { createSamplePicker } from './components/samplePicker.js';
import type { SamplePicker } from './components/samplePicker.js';
import { createUnavailableScreen } from './components/unavailableScreen.js';
import { element } from './element.js';
import { describeFailure } from './failure.js';
import type { Failure } from './failure.js';
import { RefinementController } from './refinementController.js';
import type { RefinementState } from './refinementController.js';
import { SAMPLES, loadSampleFiles } from './samples.js';
import type { Sample } from './samples.js';

const DOWNLOAD_URL_LIFETIME_MILLISECONDS = 60_000;

const SWIFT_PACKAGE_URL = 'https://github.com/tapos-datta/MatteKit';

function createHeader(): HTMLElement {
  return element(
    'header',
    { className: 'header' },
    element('h1', {}, 'MatteKit Web'),
    element('p', { className: 'summary' }, 'Your images stay in this browser.'),
    element('p', { className: 'version' }, `mattekit v${MATTEKIT_VERSION}`),
    element(
      'a',
      {
        className: 'package-link',
        href: SWIFT_PACKAGE_URL,
        target: '_blank',
        rel: 'noreferrer',
      },
      'iOS and macOS SDK ↗',
    ),
  );
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  element('a', { href: url, download: fileName }).click();
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MILLISECONDS);
}

function cutoutFileName(photoName: string | null): string {
  const baseName = (photoName ?? 'photo').replace(/\.[^.]+$/, '');
  return `${baseName}-cutout.png`;
}

/** A file dropped beside a drop zone would otherwise replace the page and lose the work. */
function preventFileNavigation(): void {
  for (const type of ['dragover', 'drop'] as const) {
    window.addEventListener(type, (event) => event.preventDefault());
  }
}

function createEditor(): { root: HTMLElement; start: () => Promise<void> } {
  let controller: RefinementController | null = null;
  let samplePicker: SamplePicker | null = null;
  let dropZones: { photo: DropZone; mask: DropZone } | null = null;
  const status = element('p', { className: 'status' });
  status.setAttribute('role', 'status');
  const recoveryButton = element('button', { type: 'button', hidden: true });
  const downloadButton = element(
    'button',
    { type: 'button', className: 'primary', disabled: true },
    'Download PNG',
  );

  const splitSlider = element('input', {
    type: 'range',
    id: 'split',
    min: '0',
    max: '1',
    step: '0.01',
    value: '0.5',
  });
  const preview = new PreviewCanvas((split) => {
    splitSlider.value = String(split);
  });
  splitSlider.addEventListener('input', () => preview.setSplit(splitSlider.valueAsNumber));

  const showFailure = (failure: Failure): void => {
    status.textContent = failure.message;
    status.dataset['tone'] = 'error';
    const { recovery } = failure;
    recoveryButton.hidden = recovery.kind === 'none';
    if (recovery.kind === 'restart') {
      recoveryButton.textContent = 'Restart';
      recoveryButton.onclick = () => void controller?.restart();
    } else if (recovery.kind === 'reduceSize') {
      recoveryButton.textContent = `Continue at ${Math.round(recovery.scale * 100)}% size`;
      recoveryButton.onclick = () => void controller?.reducePhoto(recovery.scale);
    }
  };

  let isRefining = false;
  let isExporting = false;
  const updateDownloadButton = (): void => {
    downloadButton.disabled = isRefining || isExporting || !controller?.canExport;
  };

  const showState = (state: RefinementState): void => {
    recoveryButton.hidden = true;
    isRefining = state.kind === 'working';
    updateDownloadButton();
    preview.root.dataset['state'] = state.kind;
    delete status.dataset['tone'];
    const photoName = controller?.photoName ?? null;
    const maskName = controller?.maskName ?? null;
    samplePicker?.showSelection(controller?.sampleId ?? null);
    dropZones?.photo.showFileName(photoName);
    dropZones?.mask.showFileName(maskName);
    switch (state.kind) {
      case 'empty':
        preview.clear();
        status.textContent = photoName
          ? 'Add the mask of this photo.'
          : maskName
            ? 'Add the photo of this mask.'
            : 'Add a photo and its mask to start.';
        break;
      case 'working':
        status.textContent = 'Refining…';
        break;
      case 'ready': {
        const { cutout, milliseconds } = state.refinement;
        preview.show(state.refinement);
        status.textContent = `${cutout.width} × ${cutout.height} px, refined in ${Math.round(milliseconds)} ms.`;
        if (state.warning) {
          status.textContent += ` ${state.warning}`;
          status.dataset['tone'] = 'warning';
        }
        break;
      }
      case 'failed':
        showFailure(state.failure);
        break;
    }
  };

  downloadButton.addEventListener('click', () => {
    const active = controller;
    if (!active) {
      return;
    }
    isExporting = true;
    updateDownloadButton();
    active
      .exportPng()
      .then((blob) => downloadBlob(blob, cutoutFileName(active.photoName)))
      .catch((error: unknown) => showFailure(describeFailure(error, null)))
      .finally(() => {
        isExporting = false;
        updateDownloadButton();
      });
  });

  const layerSelect = element(
    'select',
    { id: 'layer' },
    element('option', { value: 'cutout' }, 'MatteKit'),
    element('option', { value: 'mask' }, 'Mask'),
    element('option', { value: 'foreground' }, 'Foreground colors'),
  );
  layerSelect.addEventListener('change', () => {
    const layer = layerSelect.value as PreviewLayer;
    preview.setLayer(layer);
    void controller?.setForegroundNeeded(layer === 'foreground');
  });

  const referenceSelect = element(
    'select',
    { id: 'reference' },
    element('option', { value: 'photo' }, 'Photo'),
    element('option', { value: 'maskOnly' }, 'Mask only'),
  );
  referenceSelect.addEventListener('change', () => {
    preview.setReference(referenceSelect.value as PreviewReference);
  });

  const backgroundColor = element('input', { type: 'color', id: 'color', value: '#2e7d32' });
  backgroundColor.setAttribute('aria-label', 'Background color');
  backgroundColor.hidden = true;
  const backgroundSelect = element(
    'select',
    { id: 'background' },
    element('option', { value: 'checkerboard' }, 'Checkerboard'),
    element('option', { value: 'color' }, 'Solid color'),
  );
  const applyBackground = (): void => {
    const usesColor = backgroundSelect.value === 'color';
    backgroundColor.hidden = !usesColor;
    preview.setBackground(
      usesColor ? { kind: 'color', color: backgroundColor.value } : { kind: 'checkerboard' },
    );
  };
  backgroundSelect.addEventListener('change', applyBackground);
  backgroundColor.addEventListener('input', applyBackground);

  const zoomButton = (text: string, label: string, action: () => void): HTMLButtonElement => {
    const button = element('button', { type: 'button' }, text);
    button.setAttribute('aria-label', label);
    button.addEventListener('click', action);
    return button;
  };
  const toolbar = element(
    'div',
    { className: 'toolbar' },
    element('label', { htmlFor: 'reference' }, 'Compare'),
    referenceSelect,
    element('label', { htmlFor: 'layer' }, 'with'),
    layerSelect,
    element('label', { htmlFor: 'background' }, 'Background'),
    backgroundSelect,
    backgroundColor,
    element('label', { htmlFor: 'split' }, 'Split'),
    splitSlider,
    element(
      'div',
      { className: 'zoom-buttons' },
      zoomButton('−', 'Zoom out', () => preview.zoomOut()),
      zoomButton('Fit', 'Fit to window', () => preview.fit()),
      zoomButton('+', 'Zoom in', () => preview.zoomIn()),
    ),
  );

  const sidebar = element('aside', { className: 'sidebar' });
  const root = element(
    'main',
    { className: 'editor' },
    sidebar,
    element(
      'section',
      { className: 'preview' },
      toolbar,
      preview.root,
      element('footer', { className: 'footer' }, status, recoveryButton, downloadButton),
    ),
  );

  return {
    root,
    start: async () => {
      const started = await RefinementController.create({ onState: showState });
      controller = started;
      const panel = createControlPanel(started.configuration, (configuration) => {
        // The foreground output belongs to the view selection, not to the settings.
        const { outputsForeground } = started.configuration;
        void started.update({ ...configuration, outputsForeground });
      });
      dropZones = {
        photo: createDropZone({
          id: 'photo',
          label: 'Photo',
          hint: 'Drop an image or click to choose',
          onFile: (file) => void started.setPhoto(file),
        }),
        mask: createDropZone({
          id: 'mask',
          label: 'Mask',
          hint: 'White or opaque marks the subject',
          onFile: (file) => void started.setMask(file),
        }),
      };
      const showSample = (sample: Sample): void => {
        void started.showSample(sample.id, () => loadSampleFiles(sample));
      };
      samplePicker = createSamplePicker(SAMPLES, showSample);
      sidebar.append(samplePicker.root);
      sidebar.append(dropZones.photo.root, dropZones.mask.root, panel);
      showState({ kind: 'empty' });
      const [firstSample] = SAMPLES;
      if (firstSample) {
        showSample(firstSample);
      }
    },
  };
}

export async function mountApp(container: HTMLElement): Promise<void> {
  preventFileNavigation();
  const editor = createEditor();
  try {
    await editor.start();
    container.replaceChildren(createHeader(), editor.root);
  } catch (error) {
    const { message } = describeFailure(error, null);
    container.replaceChildren(createHeader(), createUnavailableScreen(message));
  }
}
