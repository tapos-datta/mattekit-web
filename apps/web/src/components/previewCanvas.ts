import { element } from '../element.js';
import { createIcon } from '../icons.js';
import type { Refinement } from '../refinementController.js';

export type PreviewLayer = 'cutout' | 'mask' | 'foreground';
/** What the left side of the split shows. */
export type PreviewReference = 'photo' | 'maskOnly';
export type PreviewBackground =
  { readonly kind: 'checkerboard' } | { readonly kind: 'color'; readonly color: string };

const MAXIMUM_ZOOM = 16;
const WHEEL_ZOOM_SPEED = 0.002;
const BUTTON_ZOOM_FACTOR = 1.5;
const CHECKER_SIZE = 8;
const SPLIT_GRAB_DISTANCE = 16;
const MAXIMUM_STAGE_MARGIN = 24;
const STAGE_MARGIN_RATIO = 0.03;
const CAPTION_INSET = 10;
const PAN_STEP = 40;

interface Placement {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** CSS pixels per photo pixel. */
  readonly scale: number;
}

function canvasFromPixels(pixels: ImageData): OffscreenCanvas {
  const canvas = new OffscreenCanvas(pixels.width, pixels.height);
  canvas.getContext('2d')?.putImageData(pixels, 0, 0);
  return canvas;
}

/** The alpha of the cutout is the final mask, so the mask view needs no GPU work. */
function maskFromCutout(cutout: ImageData): OffscreenCanvas {
  const mask = new ImageData(cutout.width, cutout.height);
  for (let index = 0; index < cutout.data.length; index += 4) {
    const alpha = cutout.data[index + 3] ?? 0;
    mask.data[index] = alpha;
    mask.data[index + 1] = alpha;
    mask.data[index + 2] = alpha;
    mask.data[index + 3] = 255;
  }
  return canvasFromPixels(mask);
}

/** The photo with the final mask as alpha and its original edge colors: a cutout without MatteKit. */
function maskedPhoto(refinement: Refinement): OffscreenCanvas {
  const canvas = canvasFromPixels(refinement.cutout);
  const context = canvas.getContext('2d');
  if (context) {
    context.globalCompositeOperation = 'source-in';
    context.drawImage(refinement.photo, 0, 0, canvas.width, canvas.height);
  }
  return canvas;
}

const REFERENCE_CAPTIONS: Record<PreviewReference, string> = {
  photo: 'Photo',
  maskOnly: 'Mask only',
};

const LAYER_CAPTIONS: Record<PreviewLayer, string> = {
  cutout: 'MatteKit',
  mask: 'Mask',
  foreground: 'Foreground colors',
};

/** Draws the reference on the left of the split and the selected result on the right, with zoom and pan. */
export class PreviewCanvas {
  readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private refinement: Refinement | null = null;
  private layerCanvases = new Map<PreviewLayer, OffscreenCanvas>();
  private maskOnlyCanvas: OffscreenCanvas | null = null;
  private reference: PreviewReference = 'photo';
  private layer: PreviewLayer = 'cutout';
  private background: PreviewBackground = { kind: 'checkerboard' };
  private split = 0.5;
  private zoom = 1;
  private offsetX = 0;
  private offsetY = 0;
  private checkerboard: OffscreenCanvas | null = null;
  private isDrawRequested = false;
  private readonly onScaleChange: (scale: number | null) => void;
  private readonly splitHandle = element(
    'div',
    { className: 'split-handle', hidden: true, ariaHidden: 'true' },
    createIcon('split'),
  );
  /** The handle only shows the position. This native slider gives it keyboard and screen reader support. */
  private readonly splitInput = element('input', {
    type: 'range',
    id: 'split',
    className: 'split-input visually-hidden',
    min: '0',
    max: '1',
    step: '0.01',
    value: '0.5',
  });
  private readonly referenceCaption = element('span', { className: 'preview-caption' });
  private readonly layerCaption = element('span', { className: 'preview-caption is-result' });

  /** `onScaleChange` receives the CSS pixels per photo pixel, or `null` without a photo. */
  constructor(onScaleChange: (scale: number | null) => void) {
    this.onScaleChange = onScaleChange;
    this.splitInput.setAttribute('aria-label', 'Split position');
    this.splitInput.addEventListener('input', () => this.setSplit(this.splitInput.valueAsNumber));
    this.canvas = element('canvas', { className: 'preview-canvas', tabIndex: 0 });
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute(
      'aria-label',
      'Preview with the original on the left and the result on the right. Use the arrow keys to move, and plus and minus to zoom.',
    );
    this.root = element(
      'div',
      { className: 'preview-stage' },
      this.canvas,
      this.splitInput,
      this.splitHandle,
      this.referenceCaption,
      this.layerCaption,
    );
    this.updateCaptions();
    new ResizeObserver(() => this.requestDraw()).observe(this.root);
    this.canvas.addEventListener('wheel', (event) => this.handleWheel(event), { passive: false });
    this.canvas.addEventListener('pointerdown', (event) => this.handlePointerDown(event));
    this.canvas.addEventListener('pointermove', (event) => {
      this.canvas.classList.toggle('is-on-split', this.isOnSplit(event));
    });
    this.canvas.addEventListener('keydown', (event) => this.handleKey(event));
  }

  show(refinement: Refinement): void {
    const previous = this.refinement;
    this.refinement = refinement;
    this.layerCanvases.clear();
    this.maskOnlyCanvas = null;
    if (
      previous?.cutout.width !== refinement.cutout.width ||
      previous.cutout.height !== refinement.cutout.height
    ) {
      this.fit();
    }
    this.requestDraw();
  }

  clear(): void {
    this.refinement = null;
    this.layerCanvases.clear();
    this.maskOnlyCanvas = null;
    this.requestDraw();
  }

  setReference(reference: PreviewReference): void {
    this.reference = reference;
    this.updateCaptions();
    this.requestDraw();
  }

  setLayer(layer: PreviewLayer): void {
    this.layer = layer;
    this.updateCaptions();
    this.requestDraw();
  }

  setBackground(background: PreviewBackground): void {
    this.background = background;
    this.requestDraw();
  }

  setSplit(split: number): void {
    this.split = Math.min(Math.max(split, 0), 1);
    this.splitInput.value = String(this.split);
    this.requestDraw();
  }

  private updateCaptions(): void {
    this.referenceCaption.textContent = REFERENCE_CAPTIONS[this.reference];
    this.layerCaption.textContent = LAYER_CAPTIONS[this.layer];
  }

  fit(): void {
    this.zoom = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.requestDraw();
  }

  /** Shows one photo pixel as one CSS pixel. */
  showActualSize(): void {
    this.zoomAt(1 / this.placement().scale, this.root.clientWidth / 2, this.root.clientHeight / 2);
  }

  zoomIn(): void {
    this.zoomAt(BUTTON_ZOOM_FACTOR, this.root.clientWidth / 2, this.root.clientHeight / 2);
  }

  zoomOut(): void {
    this.zoomAt(1 / BUTTON_ZOOM_FACTOR, this.root.clientWidth / 2, this.root.clientHeight / 2);
  }

  private zoomAt(factor: number, x: number, y: number): void {
    // The actual size can be outside the usual range: below it for a small photo, above it for a large one.
    const actualSize = this.zoom / this.placement().scale;
    const minimum = Math.min(1, actualSize);
    const maximum = Math.max(MAXIMUM_ZOOM, actualSize);
    const zoom = Math.min(Math.max(this.zoom * factor, minimum), maximum);
    const applied = zoom / this.zoom;
    const centerX = this.root.clientWidth / 2;
    const centerY = this.root.clientHeight / 2;
    this.offsetX = (this.offsetX + centerX - x) * applied + x - centerX;
    this.offsetY = (this.offsetY + centerY - y) * applied + y - centerY;
    this.zoom = zoom;
    this.limitOffset();
    this.requestDraw();
  }

  private pan(deltaX: number, deltaY: number): void {
    this.offsetX += deltaX;
    this.offsetY += deltaY;
    this.limitOffset();
    this.requestDraw();
  }

  /** Keeps the image inside the stage, or centered while it is smaller than the stage. */
  private limitOffset(): void {
    const { width, height } = this.placement();
    const limitX = Math.max(0, (width - this.root.clientWidth) / 2);
    const limitY = Math.max(0, (height - this.root.clientHeight) / 2);
    this.offsetX = Math.min(Math.max(this.offsetX, -limitX), limitX);
    this.offsetY = Math.min(Math.max(this.offsetY, -limitY), limitY);
  }

  /** Position of the image in CSS pixels. */
  private placement(): Placement {
    const stageWidth = this.root.clientWidth;
    const stageHeight = this.root.clientHeight;
    const imageWidth = this.refinement?.cutout.width ?? 1;
    const imageHeight = this.refinement?.cutout.height ?? 1;
    const margin = Math.min(MAXIMUM_STAGE_MARGIN, stageWidth * STAGE_MARGIN_RATIO);
    const fitScale = Math.min(
      (stageWidth - 2 * margin) / imageWidth,
      (stageHeight - 2 * margin) / imageHeight,
    );
    // The stage has no size while its layout is hidden.
    const scale = Math.max(fitScale, Number.EPSILON) * this.zoom;
    const width = imageWidth * scale;
    const height = imageHeight * scale;
    return {
      x: (stageWidth - width) / 2 + this.offsetX,
      y: (stageHeight - height) / 2 + this.offsetY,
      width,
      height,
      scale,
    };
  }

  private handleWheel(event: WheelEvent): void {
    event.preventDefault();
    this.zoomAt(Math.exp(-event.deltaY * WHEEL_ZOOM_SPEED), event.offsetX, event.offsetY);
  }

  private isOnSplit(event: PointerEvent): boolean {
    const { x, width } = this.placement();
    return Math.abs(event.offsetX - (x + width * this.split)) <= SPLIT_GRAB_DISTANCE;
  }

  private handlePointerDown(event: PointerEvent): void {
    if (event.button !== 0 || !this.refinement) {
      return;
    }
    const isSplitDrag = this.isOnSplit(event);
    this.canvas.setPointerCapture(event.pointerId);
    const move = (moved: PointerEvent): void => {
      if (isSplitDrag) {
        const placement = this.placement();
        this.setSplit((moved.offsetX - placement.x) / placement.width);
      } else {
        this.pan(moved.movementX, moved.movementY);
      }
    };
    const stop = (): void => {
      this.canvas.removeEventListener('pointermove', move);
      this.canvas.removeEventListener('pointerup', stop);
      this.canvas.removeEventListener('pointercancel', stop);
    };
    this.canvas.addEventListener('pointermove', move);
    this.canvas.addEventListener('pointerup', stop);
    this.canvas.addEventListener('pointercancel', stop);
  }

  private handleKey(event: KeyboardEvent): void {
    const actions: Record<string, () => void> = {
      ArrowLeft: () => this.pan(PAN_STEP, 0),
      ArrowRight: () => this.pan(-PAN_STEP, 0),
      ArrowUp: () => this.pan(0, PAN_STEP),
      ArrowDown: () => this.pan(0, -PAN_STEP),
      '+': () => this.zoomIn(),
      '=': () => this.zoomIn(),
      '-': () => this.zoomOut(),
      '0': () => this.fit(),
    };
    const action = actions[event.key];
    if (action && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      action();
    }
  }

  private requestDraw(): void {
    if (this.isDrawRequested) {
      return;
    }
    this.isDrawRequested = true;
    requestAnimationFrame(() => {
      this.isDrawRequested = false;
      this.draw();
    });
  }

  private layerCanvas(refinement: Refinement): OffscreenCanvas | null {
    const existing = this.layerCanvases.get(this.layer);
    if (existing) {
      return existing;
    }
    let canvas: OffscreenCanvas;
    if (this.layer === 'mask') {
      canvas = maskFromCutout(refinement.cutout);
    } else {
      const pixels = this.layer === 'foreground' ? refinement.foreground : refinement.cutout;
      if (!pixels) {
        return null;
      }
      canvas = canvasFromPixels(pixels);
    }
    this.layerCanvases.set(this.layer, canvas);
    return canvas;
  }

  private checkerboardTile(): OffscreenCanvas {
    if (!this.checkerboard) {
      const tile = new OffscreenCanvas(CHECKER_SIZE * 2, CHECKER_SIZE * 2);
      const context = tile.getContext('2d');
      if (context) {
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, tile.width, tile.height);
        context.fillStyle = '#d0d0d0';
        context.fillRect(0, 0, CHECKER_SIZE, CHECKER_SIZE);
        context.fillRect(CHECKER_SIZE, CHECKER_SIZE, CHECKER_SIZE, CHECKER_SIZE);
      }
      this.checkerboard = tile;
    }
    return this.checkerboard;
  }

  private fillBackground(context: CanvasRenderingContext2D, area: Omit<Placement, 'scale'>): void {
    context.fillStyle =
      this.background.kind === 'color'
        ? this.background.color
        : (context.createPattern(this.checkerboardTile(), 'repeat') ?? '#ffffff');
    context.fillRect(area.x, area.y, area.width, area.height);
  }

  private draw(): void {
    const pixelRatio = window.devicePixelRatio;
    this.canvas.width = Math.round(this.root.clientWidth * pixelRatio);
    this.canvas.height = Math.round(this.root.clientHeight * pixelRatio);
    const context = this.canvas.getContext('2d');
    const refinement = this.refinement;
    for (const overlay of [this.splitHandle, this.referenceCaption, this.layerCaption]) {
      overlay.hidden = !refinement;
    }
    if (!context || !refinement) {
      this.onScaleChange(null);
      return;
    }
    context.scale(pixelRatio, pixelRatio);
    context.imageSmoothingQuality = 'high';
    const { x, y, width, height, scale } = this.placement();
    const splitX = x + width * this.split;
    this.onScaleChange(scale);
    this.splitHandle.style.left = `${splitX}px`;
    // The captions stay in the corners of the photo, or of the stage when the photo is larger.
    const captionTop = `${Math.max(y, 0) + CAPTION_INSET}px`;
    this.referenceCaption.style.top = captionTop;
    this.referenceCaption.style.left = `${Math.max(x, 0) + CAPTION_INSET}px`;
    this.layerCaption.style.top = captionTop;
    this.layerCaption.style.right = `${Math.max(this.root.clientWidth - x - width, 0) + CAPTION_INSET}px`;

    context.save();
    context.beginPath();
    context.rect(splitX, y, x + width - splitX, height);
    context.clip();
    if (this.layer === 'cutout') {
      this.fillBackground(context, { x, y, width, height });
    }
    const layer = this.layerCanvas(refinement);
    if (layer) {
      context.drawImage(layer, x, y, width, height);
    }
    context.restore();

    context.save();
    context.beginPath();
    context.rect(x, y, splitX - x, height);
    context.clip();
    if (this.reference === 'maskOnly') {
      this.fillBackground(context, { x, y, width, height });
      this.maskOnlyCanvas ??= maskedPhoto(refinement);
      context.drawImage(this.maskOnlyCanvas, x, y, width, height);
    } else {
      context.drawImage(refinement.photo, x, y, width, height);
    }
    context.restore();

    if (this.split > 0 && this.split < 1) {
      context.fillStyle = 'rgb(0 0 0 / 50%)';
      context.fillRect(splitX - 1.5, y, 3, height);
      context.fillStyle = '#ffffff';
      context.fillRect(splitX - 0.5, y, 1, height);
    }
  }
}
