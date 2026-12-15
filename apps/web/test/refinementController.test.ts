import { MatteError } from 'mattekit';
import type { MatteConfiguration, MatteResult, RefineOptions } from 'mattekit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RefinementController } from '../src/refinementController.js';
import type { RefinementProcessor, RefinementState } from '../src/refinementController.js';

interface FakeBitmap {
  readonly width: number;
  readonly height: number;
  readonly close: ReturnType<typeof vi.fn>;
}

interface PendingRefinement {
  readonly configuration: MatteConfiguration;
  readonly signal: AbortSignal | undefined;
  readonly dispose: ReturnType<typeof vi.fn>;
  readonly finish: () => void;
  readonly fail: (error: unknown) => void;
}

/** A processor whose refinements finish only when the test says so. */
class FakeProcessor {
  readonly pending: PendingRefinement[] = [];
  readonly dispose = vi.fn();

  readonly refine = (
    _image: unknown,
    _mask: unknown,
    configuration: unknown,
    options?: RefineOptions,
  ): Promise<MatteResult> =>
    new Promise((resolve, reject) => {
      const dispose = vi.fn();
      const result = {
        dispose,
        toImageData: () => Promise.resolve({ width: 4, height: 2 }),
        toForegroundImageData: () =>
          Promise.resolve(
            (configuration as MatteConfiguration).outputsForeground
              ? { width: 4, height: 2 }
              : null,
          ),
        toPngBlob: () => Promise.resolve(new Blob(['png'])),
      };
      this.pending.push({
        configuration: configuration as MatteConfiguration,
        signal: options?.signal,
        dispose,
        finish: () => resolve(result as unknown as MatteResult),
        fail: reject,
      });
    });

  latest(): PendingRefinement {
    const refinement = this.pending.at(-1);
    if (!refinement) {
      throw new Error('No refinement was started.');
    }
    return refinement;
  }
}

const bitmaps: FakeBitmap[] = [];
const sampleFiles = (name: string) => () =>
  Promise.resolve({
    photo: new File([], `${name}.jpg`),
    mask: new File([], `${name}-mask.png`),
  });
const photoFile = new File(['photo'], 'portrait.jpg');
const maskFile = new File(['mask'], 'mask.png');

async function createLoadedController(): Promise<{
  controller: RefinementController;
  processors: FakeProcessor[];
  states: RefinementState[];
}> {
  const processors: FakeProcessor[] = [];
  const states: RefinementState[] = [];
  const controller = await RefinementController.create({
    onState: (state) => states.push(state),
    createProcessor: () => {
      const processor = new FakeProcessor();
      processors.push(processor);
      return Promise.resolve(processor as RefinementProcessor);
    },
  });
  await controller.setPhoto(photoFile);
  void controller.setMask(maskFile);
  await vi.waitFor(() => expect(processors[0]?.pending).toHaveLength(1));
  return { controller, processors, states };
}

beforeEach(() => {
  bitmaps.length = 0;
  vi.stubGlobal('createImageBitmap', (source: File | FakeBitmap, options: ImageBitmapOptions) => {
    if (source instanceof File && source.name.endsWith('.txt')) {
      return Promise.reject(new DOMException('Cannot decode', 'InvalidStateError'));
    }
    const bitmap: FakeBitmap = {
      width: options.resizeWidth ?? 400,
      height: options.resizeHeight ?? 200,
      close: vi.fn(),
    };
    bitmaps.push(bitmap);
    return Promise.resolve(bitmap);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RefinementController', () => {
  it('waits for both files before the first refinement', async () => {
    const { processors, states } = await createLoadedController();
    expect(states.map((state) => state.kind)).toEqual(['empty', 'working']);
    processors[0]?.latest().finish();
    await vi.waitFor(() => expect(states.at(-1)?.kind).toBe('ready'));
  });

  it('cancels an outdated refinement and runs only the latest settings', async () => {
    const { controller, processors, states } = await createLoadedController();
    const processor = processors[0] as FakeProcessor;
    const first = processor.latest();

    void controller.update({ edgeTint: 0.1 });
    void controller.update({ edgeTint: 0.2 });
    const settled = controller.update({ edgeTint: 0.3 });
    expect(first.signal?.aborted).toBe(true);
    expect(processor.pending).toHaveLength(1);

    first.finish();
    await vi.waitFor(() => expect(processor.pending).toHaveLength(2));
    expect(first.dispose).toHaveBeenCalledOnce();
    expect(processor.latest().configuration.edgeTint).toBe(0.3);
    processor.latest().finish();
    await settled;
    expect(states.filter((state) => state.kind === 'ready')).toHaveLength(1);
  });

  it('exports the cutout of the latest settings', async () => {
    const { controller, processors } = await createLoadedController();
    const processor = processors[0] as FakeProcessor;
    void controller.update({ edgeTint: 0.9 });
    const exported = controller.exportPng();
    processor.latest().finish();
    await vi.waitFor(() => expect(processor.pending).toHaveLength(2));
    processor.latest().finish();
    await expect(exported).resolves.toBeInstanceOf(Blob);
  });

  it('closes a replaced photo only after the refinement that may read it', async () => {
    const { controller, processors } = await createLoadedController();
    const processor = processors[0] as FakeProcessor;
    const oldPhoto = bitmaps[0] as FakeBitmap;
    void controller.setPhoto(photoFile);
    await vi.waitFor(() => expect(processor.latest().signal?.aborted).toBe(true));
    expect(oldPhoto.close).not.toHaveBeenCalled();

    processor.latest().finish();
    await vi.waitFor(() => expect(processor.pending).toHaveLength(2));
    processor.latest().finish();
    await vi.waitFor(() => expect(oldPhoto.close).toHaveBeenCalledOnce());
  });

  it('keeps the finished cutout when a new file cannot be decoded', async () => {
    const { controller, processors, states } = await createLoadedController();
    processors[0]?.latest().finish();
    await vi.waitFor(() => expect(states.at(-1)?.kind).toBe('ready'));

    await controller.setMask(new File(['text'], 'notes.txt'));
    expect(states.at(-1)).toMatchObject({
      kind: 'failed',
      failure: { recovery: { kind: 'none' } },
    });
    expect(controller.canExport).toBe(true);
  });

  it('offers a size that fits the memory limit and continues after the user accepts it', async () => {
    const { controller, processors, states } = await createLoadedController();
    processors[0]?.latest().fail(MatteError.insufficientMemory(4000, 1000));
    await vi.waitFor(() => expect(states.at(-1)?.kind).toBe('failed'));
    const state = states.at(-1);
    const recovery = state?.kind === 'failed' ? state.failure.recovery : null;
    expect(recovery).toEqual({ kind: 'reduceSize', scale: 0.49 });

    void controller.reducePhoto(0.49);
    await vi.waitFor(() => expect(processors[0]?.pending).toHaveLength(2));
    expect(bitmaps.at(-1)).toMatchObject({ width: 196, height: 98 });
  });

  it('replaces the processor after a lost device and keeps files and settings', async () => {
    const { controller, processors, states } = await createLoadedController();
    processors[0]?.latest().fail(MatteError.deviceLost('reset'));
    await vi.waitFor(() =>
      expect(states.at(-1)).toMatchObject({ failure: { recovery: { kind: 'restart' } } }),
    );

    void controller.restart();
    await vi.waitFor(() => expect(processors[1]?.pending).toHaveLength(1));
    expect(processors[0]?.dispose).toHaveBeenCalledOnce();
  });

  it('drops the sample mask when the user adds a photo', async () => {
    const processor = new FakeProcessor();
    const states: RefinementState[] = [];
    const controller = await RefinementController.create({
      onState: (state) => states.push(state),
      createProcessor: () => Promise.resolve(processor as RefinementProcessor),
    });
    void controller.showSample('first', sampleFiles('first'));
    await vi.waitFor(() => expect(processor.pending).toHaveLength(1));
    processor.latest().finish();
    await vi.waitFor(() => expect(states.at(-1)?.kind).toBe('ready'));

    await controller.setPhoto(photoFile);
    expect(states.at(-1)?.kind).toBe('empty');
    expect(controller.photoName).toBe('portrait.jpg');
    expect(controller.maskName).toBeNull();
    expect(controller.sampleId).toBeNull();
    expect(controller.canExport).toBe(false);
  });

  it('shows the newest sample when an older one loads later', async () => {
    const { controller, processors } = await createLoadedController();
    let finishSlowLoad = (): void => undefined;
    const slow = controller.showSample(
      'slow',
      () =>
        new Promise((resolve) => {
          finishSlowLoad = () => void sampleFiles('slow')().then(resolve);
        }),
    );
    void controller.showSample('fast', sampleFiles('fast'));
    await vi.waitFor(() => expect(controller.photoName).toBe('fast.jpg'));
    finishSlowLoad();
    await slow;
    expect(controller.photoName).toBe('fast.jpg');
    expect(controller.sampleId).toBe('fast');
    processors[0]?.latest().finish();
  });

  it('keeps a file that the user adds while a sample loads', async () => {
    const { controller, processors } = await createLoadedController();
    processors[0]?.latest().finish();
    let finishLoad = (): void => undefined;
    const loading = controller.showSample(
      'slow',
      () =>
        new Promise((resolve) => {
          finishLoad = () => void sampleFiles('slow')().then(resolve);
        }),
    );
    void controller.setPhoto(new File([], 'newer.jpg'));
    await vi.waitFor(() => expect(controller.photoName).toBe('newer.jpg'));
    finishLoad();
    await loading;
    expect(controller.photoName).toBe('newer.jpg');
    expect(controller.sampleId).toBeNull();
  });

  it('keeps the shown images when a sample cannot be loaded', async () => {
    const { controller, processors, states } = await createLoadedController();
    processors[0]?.latest().finish();
    await vi.waitFor(() => expect(states.at(-1)?.kind).toBe('ready'));
    await controller.showSample('missing', () => Promise.reject(new Error('offline')));
    expect(states.at(-1)?.kind).toBe('failed');
    expect(controller.photoName).toBe('portrait.jpg');
    expect(controller.sampleId).toBeNull();
    expect(controller.canExport).toBe(true);
  });

  it('creates one processor when restart is requested twice, and applies later settings', async () => {
    const { controller, processors, states } = await createLoadedController();
    const first = processors[0] as FakeProcessor;
    first.latest().fail(MatteError.deviceLost('reset'));
    await vi.waitFor(() => expect(states.at(-1)?.kind).toBe('failed'));

    void controller.restart();
    void controller.restart();
    void controller.update({ edgeTint: 0.9 });
    await vi.waitFor(() => expect(processors[1]?.pending).toHaveLength(1));
    expect(processors).toHaveLength(2);
    expect(first.pending).toHaveLength(1);
    expect(processors[1]?.latest().configuration.edgeTint).toBe(0.9);
  });

  it('lets a running refinement end before a restart disposes the processor', async () => {
    const { controller, processors } = await createLoadedController();
    const first = processors[0] as FakeProcessor;
    void controller.restart();
    await Promise.resolve();
    expect(first.dispose).not.toHaveBeenCalled();
    first.latest().finish();
    await vi.waitFor(() => expect(processors[1]?.pending).toHaveLength(1));
    expect(first.dispose).toHaveBeenCalledOnce();
  });

  it('refines the foreground colors only while they are needed', async () => {
    const { controller, processors, states } = await createLoadedController();
    const processor = processors[0] as FakeProcessor;
    processor.latest().finish();
    await vi.waitFor(() => expect(states.at(-1)?.kind).toBe('ready'));

    void controller.setForegroundNeeded(true);
    expect(processor.latest().configuration.outputsForeground).toBe(true);
    processor.latest().finish();
    await vi.waitFor(() => expect(states.at(-1)?.kind).toBe('ready'));

    await controller.setForegroundNeeded(false);
    await controller.setForegroundNeeded(true);
    await controller.setForegroundNeeded(false);
    expect(processor.pending).toHaveLength(2);
    void controller.update({ edgeTint: 0.9 });
    expect(processor.latest().configuration.outputsForeground).toBe(false);
  });

  it('releases the result, the processor, and the files', async () => {
    const { controller, processors, states } = await createLoadedController();
    const refinement = processors[0]?.latest();
    refinement?.finish();
    await vi.waitFor(() => expect(states.at(-1)?.kind).toBe('ready'));
    controller.dispose();
    expect(refinement?.dispose).toHaveBeenCalledOnce();
    expect(processors[0]?.dispose).toHaveBeenCalledOnce();
    expect(bitmaps.every((bitmap) => bitmap.close.mock.calls.length === 1)).toBe(true);
  });
});
