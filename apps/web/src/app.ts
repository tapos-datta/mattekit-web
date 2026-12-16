import { MATTEKIT_VERSION } from 'mattekit';
import { createChoiceGroup } from './components/choiceGroup.js';
import { createControlPanel } from './components/controlPanel.js';
import { createDropZone } from './components/dropZone.js';
import type { DropZone } from './components/dropZone.js';
import { PreviewCanvas } from './components/previewCanvas.js';
import { createInspectorToggle } from './components/inspectorToggle.js';
import { createSamplePicker } from './components/samplePicker.js';
import type { SamplePicker } from './components/samplePicker.js';
import { createUnavailableScreen } from './components/unavailableScreen.js';
import { createWordmark } from './components/wordmark.js';
import { element } from './element.js';
import { describeFailure } from './failure.js';
import type { Failure } from './failure.js';
import { createIcon } from './icons.js';
import { RefinementController } from './refinementController.js';
import type { RefinementState } from './refinementController.js';
import { SAMPLES, loadSampleFiles } from './samples.js';
import type { Sample } from './samples.js';

const DOWNLOAD_URL_LIFETIME_MILLISECONDS = 60_000;

const REPOSITORY_URL = 'https://github.com/tapos-datta/mattekit-web';
const SWIFT_PACKAGE_URL = 'https://github.com/tapos-datta/MatteKit';

const CHECKERBOARD_SWATCH = 'repeating-conic-gradient(#c8c8c8 0 25%, #ffffff 0 50%) 0 / 10px 10px';
const COLOR_WHEEL_SWATCH = 'conic-gradient(#e66, #dd6, #6c6, #6cc, #66d, #d6c, #e66)';
const DARK_BACKGROUND = '#20242b';
const LIGHT_BACKGROUND = '#ffffff';

function externalLink(text: string, href: string): HTMLElement {
  return element('a', { href, target: '_blank', rel: 'noreferrer' }, text);
}

function createHeader(actions?: { leading: HTMLElement; trailing: HTMLElement }): HTMLElement {
  const links = element(
    'nav',
    { className: 'header-links' },
    element('span', { title: 'Version of the library' }, `v${MATTEKIT_VERSION}`),
    element('a', { href: '#overview' }, 'About'),
    externalLink('GitHub', REPOSITORY_URL),
    externalLink('iOS and macOS SDK', SWIFT_PACKAGE_URL),
  );
  links.setAttribute('aria-label', 'Project links');
  const header = element(
    'header',
    { className: 'header' },
    createWordmark(),
    element('p', { className: 'privacy' }, createIcon('lock'), 'Your images stay in this browser'),
    links,
  );
  if (actions) {
    header.prepend(actions.leading);
    header.append(actions.trailing);
  }
  return header;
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

function createEditor(): { header: HTMLElement; root: HTMLElement; start: () => Promise<void> } {
  let controller: RefinementController | null = null;
  let samplePicker: SamplePicker | null = null;
  let dropZones: { photo: DropZone; mask: DropZone } | null = null;
  const status = element('p', { className: 'status' });
  status.setAttribute('role', 'status');
  const recoveryButton = element('button', { type: 'button', hidden: true });
  const downloadButton = element(
    'button',
    {
      type: 'button',
      className: 'primary',
      disabled: true,
      title: 'Full size, with transparency',
    },
    createIcon('download'),
    'Download PNG',
  );

  const zoomLevel = element('span', { className: 'zoom-level' });
  const preview = new PreviewCanvas((scale) => {
    zoomLevel.textContent = scale === null ? '–' : `${Math.round(scale * 100)}%`;
  });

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
    status.dataset['state'] = state.kind;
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
        const facts = [
          'Ready',
          `${cutout.width} × ${cutout.height} px`,
          `refined in ${Math.round(milliseconds)} ms`,
        ];
        status.textContent = facts.join(' · ');
        if (state.warning) {
          status.textContent += ` · ${state.warning}`;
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

  const referenceChoice = createChoiceGroup({
    name: 'reference',
    label: 'Left side',
    choices: [
      { value: 'photo', label: 'Photo' },
      { value: 'maskOnly', label: 'Mask only' },
    ],
    // Shows the effect of the library at once: the same cutout without and with clean edge colors.
    selected: 'maskOnly',
    onSelect: (reference) => preview.setReference(reference),
  });
  const layerChoice = createChoiceGroup({
    name: 'layer',
    label: 'Right side',
    choices: [
      { value: 'cutout', label: 'MatteKit' },
      { value: 'mask', label: 'Mask' },
      { value: 'foreground', label: 'Colors' },
    ],
    selected: 'cutout',
    onSelect: (layer) => {
      preview.setLayer(layer);
      void controller?.setForegroundNeeded(layer === 'foreground');
    },
  });

  const customColor = element('input', { type: 'color', value: '#2e7d32', hidden: true });
  customColor.setAttribute('aria-label', 'Background color');
  const showCustomColor = (): void => {
    preview.setBackground({ kind: 'color', color: customColor.value });
  };
  customColor.addEventListener('input', showCustomColor);
  const backgroundChoice = createChoiceGroup({
    name: 'background',
    label: 'Background',
    choices: [
      { value: 'checkerboard', label: 'Checkerboard', swatch: CHECKERBOARD_SWATCH },
      { value: 'dark', label: 'Dark', swatch: DARK_BACKGROUND },
      { value: 'light', label: 'White', swatch: LIGHT_BACKGROUND },
      { value: 'custom', label: 'Custom color', swatch: COLOR_WHEEL_SWATCH },
    ],
    selected: 'dark',
    onSelect: (background) => {
      customColor.hidden = background !== 'custom';
      switch (background) {
        case 'checkerboard':
          preview.setBackground({ kind: 'checkerboard' });
          break;
        case 'dark':
          preview.setBackground({ kind: 'color', color: DARK_BACKGROUND });
          break;
        case 'light':
          preview.setBackground({ kind: 'color', color: LIGHT_BACKGROUND });
          break;
        case 'custom':
          showCustomColor();
          break;
      }
    },
  });

  const zoomButton = (
    content: Node | string,
    label: string,
    action: () => void,
  ): HTMLButtonElement => {
    const button = element('button', { type: 'button', title: label }, content);
    button.setAttribute('aria-label', label);
    button.classList.toggle('icon-button', typeof content !== 'string');
    button.addEventListener('click', action);
    return button;
  };
  const toolbar = element(
    'div',
    { className: 'toolbar' },
    element('span', { className: 'toolbar-label' }, 'Compare'),
    referenceChoice,
    element('span', {}, 'with'),
    layerChoice,
    element('span', { className: 'toolbar-label is-separate' }, 'Background'),
    backgroundChoice,
    customColor,
    element(
      'div',
      { className: 'zoom-buttons' },
      zoomButton(createIcon('minus'), 'Zoom out', () => preview.zoomOut()),
      zoomLevel,
      zoomButton(createIcon('plus'), 'Zoom in', () => preview.zoomIn()),
      zoomButton('Fit', 'Fit to window', () => preview.fit()),
      zoomButton('1:1', 'Actual size', () => preview.showActualSize()),
    ),
  );

  const inspector = element('aside', { id: 'inspector', className: 'inspector' });
  inspector.setAttribute('aria-label', 'Images and settings');
  const root = element(
    'main',
    { className: 'editor' },
    inspector,
    element('section', { className: 'preview' }, toolbar, preview.root),
    element(
      'footer',
      { className: 'status-bar' },
      status,
      recoveryButton,
      element('span', { className: 'status-place' }, 'Processed on this device'),
    ),
  );
  const header = createHeader({
    leading: createInspectorToggle(inspector),
    trailing: downloadButton,
  });

  return {
    header,
    root,
    start: async () => {
      status.textContent = 'Starting WebGPU…';
      status.dataset['state'] = 'working';
      // The first sample downloads while WebGPU compiles its shaders, so the two waits overlap.
      const [firstSample] = SAMPLES;
      const firstSampleFiles = firstSample ? loadSampleFiles(firstSample) : null;
      // Without a handler, a failed WebGPU start would also report this download as unhandled.
      firstSampleFiles?.catch(() => undefined);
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
          hint: 'Drop or choose a file',
          onFile: (file) => void started.setPhoto(file),
        }),
        mask: createDropZone({
          id: 'mask',
          label: 'Mask',
          hint: 'White marks the subject',
          onFile: (file) => void started.setMask(file),
        }),
      };
      const showSample = (sample: Sample): void => {
        void started.showSample(sample.id, () => loadSampleFiles(sample));
      };
      samplePicker = createSamplePicker(SAMPLES, showSample);
      inspector.append(
        element(
          'section',
          { className: 'panel-section' },
          element('div', { className: 'panel-title' }, element('h2', {}, 'Assets')),
          samplePicker.root,
          element('div', { className: 'file-row' }, dropZones.photo.root, dropZones.mask.root),
        ),
        panel,
      );
      showState({ kind: 'empty' });
      if (firstSample && firstSampleFiles) {
        void started.showSample(firstSample.id, () => firstSampleFiles);
      }
    },
  };
}

export async function mountApp(container: HTMLElement): Promise<void> {
  preventFileNavigation();
  const editor = createEditor();
  // The workspace shows at once. Shader compilation in WebGPU can take seconds on a first visit.
  container.replaceChildren(editor.header, editor.root);
  try {
    await editor.start();
  } catch (error) {
    const { message } = describeFailure(error, null);
    container.replaceChildren(createHeader(), createUnavailableScreen(message));
  }
}
