import type { MatteConfiguration } from 'mattekit';

interface ControlBase {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly isAdvanced?: boolean;
  readonly isVisible?: (configuration: MatteConfiguration) => boolean;
}

export interface SliderControl extends ControlBase {
  readonly kind: 'slider';
  readonly minimum: number;
  readonly maximum: number;
  readonly step: number;
  readonly unit: string;
  readonly read: (configuration: MatteConfiguration) => number;
  readonly write: (configuration: MatteConfiguration, value: number) => MatteConfiguration;
}

export interface SelectControl extends ControlBase {
  readonly kind: 'select';
  readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  readonly read: (configuration: MatteConfiguration) => string;
  readonly write: (configuration: MatteConfiguration, value: string) => MatteConfiguration;
}

export interface SwitchControl extends ControlBase {
  readonly kind: 'switch';
  readonly read: (configuration: MatteConfiguration) => boolean;
  readonly write: (configuration: MatteConfiguration, value: boolean) => MatteConfiguration;
}

export type Control = SliderControl | SelectControl | SwitchControl;

const DEFAULT_INWARD_FEATHER_PIXELS = 4;
const DEFAULT_LARGE_BLUR_PIXELS = 131;

const usesBlurFusion = (configuration: MatteConfiguration): boolean =>
  configuration.colorEstimation.kind === 'blurFusion';

function withEdge(
  configuration: MatteConfiguration,
  edge: Partial<MatteConfiguration['edge']>,
): MatteConfiguration {
  return { ...configuration, edge: { ...configuration.edge, ...edge } };
}

/** All settings of the control panel, in display order. */
export const CONTROLS: readonly Control[] = [
  {
    kind: 'select',
    id: 'color-method',
    label: 'Color method',
    hint: 'How background color is removed from the edge.',
    options: [
      { value: 'consistent', label: 'Consistent' },
      { value: 'blurFusion', label: 'Blur-Fusion' },
    ],
    read: (configuration) => configuration.colorEstimation.kind,
    write: (configuration, value) => ({
      ...configuration,
      colorEstimation:
        value === 'blurFusion'
          ? { kind: 'blurFusion' }
          : { kind: 'consistent', protectsSubject: true },
    }),
  },
  {
    kind: 'switch',
    id: 'protects-subject',
    label: 'Protect subject',
    hint: 'Never change a color more than the mask allows.',
    isVisible: (configuration) => configuration.colorEstimation.kind === 'consistent',
    read: (configuration) =>
      configuration.colorEstimation.kind === 'consistent' &&
      configuration.colorEstimation.protectsSubject,
    write: (configuration, value) => ({
      ...configuration,
      colorEstimation: { kind: 'consistent', protectsSubject: value },
    }),
  },
  {
    kind: 'slider',
    id: 'edge-tint',
    label: 'Edge tint',
    hint: 'Gives the edge the hue of the nearby subject.',
    minimum: 0,
    maximum: 1,
    step: 0.05,
    unit: '',
    read: (configuration) => configuration.edgeTint,
    write: (configuration, value) => ({ ...configuration, edgeTint: value }),
  },
  {
    kind: 'slider',
    id: 'edge-shift',
    label: 'Edge shift',
    hint: 'Negative values shrink the cutout.',
    minimum: -16,
    maximum: 16,
    step: 0.5,
    unit: 'px',
    read: (configuration) => configuration.edge.shift,
    write: (configuration, value) => withEdge(configuration, { shift: value }),
  },
  {
    kind: 'slider',
    id: 'edge-feather',
    label: 'Feather',
    hint: 'Softens the edge of the cutout.',
    minimum: 0,
    maximum: 32,
    step: 0.5,
    unit: 'px',
    read: (configuration) => configuration.edge.feather,
    write: (configuration, value) => withEdge(configuration, { feather: value }),
  },
  {
    kind: 'select',
    id: 'inward-feather',
    label: 'Inward feather',
    hint: 'Cleans colors further inside the edge. The transparency does not change.',
    isAdvanced: true,
    options: [
      { value: 'off', label: 'Off' },
      { value: 'automatic', label: 'Automatic' },
      { value: 'pixels', label: 'Custom' },
    ],
    read: (configuration) => configuration.edge.inwardFeather?.kind ?? 'off',
    write: (configuration, value) => {
      switch (value) {
        case 'automatic':
          return withEdge(configuration, { inwardFeather: { kind: 'automatic' } });
        case 'pixels':
          return withEdge(configuration, {
            inwardFeather: { kind: 'pixels', pixels: DEFAULT_INWARD_FEATHER_PIXELS },
          });
        default:
          return withEdge(configuration, { inwardFeather: null });
      }
    },
  },
  {
    kind: 'slider',
    id: 'inward-feather-width',
    label: 'Inward feather width',
    hint: 'Distance from the edge.',
    isAdvanced: true,
    minimum: 1,
    maximum: 32,
    step: 0.5,
    unit: 'px',
    isVisible: (configuration) => configuration.edge.inwardFeather?.kind === 'pixels',
    read: (configuration) =>
      configuration.edge.inwardFeather?.kind === 'pixels'
        ? configuration.edge.inwardFeather.pixels
        : DEFAULT_INWARD_FEATHER_PIXELS,
    write: (configuration, value) =>
      withEdge(configuration, { inwardFeather: { kind: 'pixels', pixels: value } }),
  },
  {
    kind: 'switch',
    id: 'guided-filter',
    label: 'Snap mask to photo edges',
    hint: 'Improves a coarse mask with a guided filter.',
    isAdvanced: true,
    read: (configuration) => configuration.maskRefinement !== null,
    write: (configuration, value) => ({
      ...configuration,
      maskRefinement: value ? { kind: 'guidedFilter', radius: null, epsilon: 0.0001 } : null,
    }),
  },
  {
    kind: 'select',
    id: 'mask-channel',
    label: 'Mask channel',
    hint: 'Automatic uses alpha when the mask has transparency.',
    isAdvanced: true,
    options: [
      { value: 'automatic', label: 'Automatic' },
      { value: 'red', label: 'Red' },
      { value: 'alpha', label: 'Alpha' },
    ],
    read: (configuration) => configuration.maskChannel,
    write: (configuration, value) => ({
      ...configuration,
      maskChannel: value === 'red' || value === 'alpha' ? value : 'automatic',
    }),
  },
  {
    kind: 'slider',
    id: 'color-mask-exponent',
    label: 'Color mask exponent',
    hint: 'Higher values remove more halo.',
    minimum: 1,
    maximum: 4,
    step: 0.1,
    unit: '',
    isAdvanced: true,
    isVisible: usesBlurFusion,
    read: (configuration) => configuration.colorMaskExponent,
    write: (configuration, value) => ({ ...configuration, colorMaskExponent: value }),
  },
  {
    kind: 'select',
    id: 'large-blur',
    label: 'Large blur',
    hint: 'Automatic scales with the photo size.',
    isAdvanced: true,
    isVisible: usesBlurFusion,
    options: [
      { value: 'automatic', label: 'Automatic' },
      { value: 'pixels', label: 'Custom' },
    ],
    read: (configuration) => configuration.largeBlurSize.kind,
    write: (configuration, value) => ({
      ...configuration,
      largeBlurSize:
        value === 'pixels'
          ? { kind: 'pixels', pixels: DEFAULT_LARGE_BLUR_PIXELS }
          : { kind: 'automatic' },
    }),
  },
  {
    kind: 'slider',
    id: 'large-blur-size',
    label: 'Large blur size',
    hint: 'Kernel of the first pass.',
    minimum: 9,
    maximum: 401,
    step: 2,
    unit: 'px',
    isAdvanced: true,
    isVisible: (configuration) =>
      usesBlurFusion(configuration) && configuration.largeBlurSize.kind === 'pixels',
    read: (configuration) =>
      configuration.largeBlurSize.kind === 'pixels'
        ? configuration.largeBlurSize.pixels
        : DEFAULT_LARGE_BLUR_PIXELS,
    write: (configuration, value) => ({
      ...configuration,
      largeBlurSize: { kind: 'pixels', pixels: value },
    }),
  },
  {
    kind: 'slider',
    id: 'large-pass-scale',
    label: 'Large blur resolution',
    hint: 'Lower values are faster.',
    minimum: 0.25,
    maximum: 1,
    step: 0.05,
    unit: '×',
    isAdvanced: true,
    isVisible: usesBlurFusion,
    read: (configuration) => configuration.largePassScale,
    write: (configuration, value) => ({ ...configuration, largePassScale: value }),
  },
  {
    kind: 'slider',
    id: 'small-blur-size',
    label: 'Small blur size',
    hint: 'Kernel of the second pass.',
    minimum: 3,
    maximum: 31,
    step: 2,
    unit: 'px',
    isAdvanced: true,
    isVisible: usesBlurFusion,
    read: (configuration) => configuration.smallBlurSize,
    write: (configuration, value) => ({ ...configuration, smallBlurSize: value }),
  },
];
