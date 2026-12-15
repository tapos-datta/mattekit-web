import { MATTE_CONFIGURATION_PHOTO } from 'mattekit';
import type { MatteConfiguration } from 'mattekit';
import { CONTROLS } from '../controls.js';
import type { Control, SelectControl, SliderControl, SwitchControl } from '../controls.js';
import { element } from '../element.js';
import { createHelpTip } from './helpTip.js';

interface ControlRow {
  readonly root: HTMLElement;
  readonly sync: (configuration: MatteConfiguration) => void;
}

type ConfigurationEdit = (configuration: MatteConfiguration) => MatteConfiguration;

interface ControlInput {
  readonly input: HTMLElement;
  readonly value: HTMLElement | null;
  /** Writes the default of this control and keeps all other settings. */
  readonly reset: ConfigurationEdit;
  readonly sync: (configuration: MatteConfiguration) => void;
}

function formatValue(control: SliderControl, value: number): string {
  const decimals = Number.isInteger(control.step) ? 0 : control.step < 0.1 ? 2 : 1;
  return `${value.toFixed(decimals)}${control.unit ? ` ${control.unit}` : ''}`;
}

function createSlider(
  control: SliderControl,
  onInput: (edit: ConfigurationEdit) => void,
): ControlInput {
  const input = element('input', {
    type: 'range',
    id: control.id,
    min: String(control.minimum),
    max: String(control.maximum),
    step: String(control.step),
  });
  // The slider already announces its value, so this copy is hidden from screen readers.
  const value = element('span', { className: 'control-value', ariaHidden: 'true' });
  input.addEventListener('input', () => {
    onInput((configuration) => control.write(configuration, input.valueAsNumber));
  });
  return {
    input,
    value,
    reset: (configuration) => control.write(configuration, control.read(MATTE_CONFIGURATION_PHOTO)),
    sync: (configuration) => {
      input.value = String(control.read(configuration));
      const origin = Math.max(control.minimum, 0);
      const fraction = (position: number): string =>
        String((position - control.minimum) / (control.maximum - control.minimum));
      input.style.setProperty('--fill-start', fraction(Math.min(origin, input.valueAsNumber)));
      input.style.setProperty('--fill-end', fraction(Math.max(origin, input.valueAsNumber)));
      value.textContent = formatValue(control, control.read(configuration));
    },
  };
}

function createSelect(
  control: SelectControl,
  onInput: (edit: ConfigurationEdit) => void,
): ControlInput {
  const input = element(
    'select',
    { id: control.id },
    ...control.options.map(({ value, label }) => element('option', { value }, label)),
  );
  input.addEventListener('change', () => {
    onInput((configuration) => control.write(configuration, input.value));
  });
  return {
    input,
    value: null,
    reset: (configuration) => control.write(configuration, control.read(MATTE_CONFIGURATION_PHOTO)),
    sync: (configuration) => {
      input.value = control.read(configuration);
    },
  };
}

function createSwitch(
  control: SwitchControl,
  onInput: (edit: ConfigurationEdit) => void,
): ControlInput {
  const input = element('input', { type: 'checkbox', id: control.id, className: 'switch' });
  input.setAttribute('role', 'switch');
  input.addEventListener('change', () => {
    onInput((configuration) => control.write(configuration, input.checked));
  });
  return {
    input,
    value: null,
    reset: (configuration) => control.write(configuration, control.read(MATTE_CONFIGURATION_PHOTO)),
    sync: (configuration) => {
      input.checked = control.read(configuration);
    },
  };
}

function createRow(control: Control, onInput: (edit: ConfigurationEdit) => void): ControlRow {
  let parts: ControlInput;
  switch (control.kind) {
    case 'slider':
      parts = createSlider(control, onInput);
      break;
    case 'select':
      parts = createSelect(control, onInput);
      break;
    case 'switch':
      parts = createSwitch(control, onInput);
      break;
  }
  const help = createHelpTip(`${control.id}-hint`, control.label, control.hint);
  parts.input.setAttribute('aria-describedby', help.tip.id);

  const reset = element('button', { type: 'button', className: 'control-reset' }, 'Reset');
  reset.setAttribute('aria-label', `Reset ${control.label}`);
  reset.addEventListener('click', () => {
    onInput(parts.reset);
    parts.input.focus();
  });

  const header = element(
    'div',
    { className: 'control-header' },
    element('label', { htmlFor: control.id }, control.label),
    help.button,
    help.tip,
    reset,
  );
  if (parts.value) {
    header.append(parts.value);
  }
  const root = element(
    'div',
    { className: `control control-${control.kind}` },
    header,
    parts.input,
  );
  return {
    root,
    sync: (configuration) => {
      root.hidden = control.isVisible ? !control.isVisible(configuration) : false;
      reset.hidden = control.read(configuration) === control.read(MATTE_CONFIGURATION_PHOTO);
      parts.sync(configuration);
    },
  };
}

/** Settings of the refinement. `onChange` receives the complete configuration after each edit. */
export function createControlPanel(
  initialConfiguration: MatteConfiguration,
  onChange: (configuration: MatteConfiguration) => void,
): HTMLElement {
  let configuration = initialConfiguration;
  const rows: ControlRow[] = [];
  const main = element('div', { className: 'controls' });
  const advanced = element('div', { className: 'controls' });

  const resetAll = element('button', { type: 'button', className: 'control-reset' }, 'Reset all');
  const sync = (): void => {
    for (const row of rows) {
      row.sync(configuration);
    }
    resetAll.hidden = CONTROLS.every(
      (control) => control.read(configuration) === control.read(MATTE_CONFIGURATION_PHOTO),
    );
  };
  const apply = (edit: ConfigurationEdit): void => {
    configuration = edit(configuration);
    sync();
    onChange(configuration);
  };
  resetAll.addEventListener('click', () => {
    apply(() => MATTE_CONFIGURATION_PHOTO);
    main.querySelector<HTMLElement>('select, input')?.focus();
  });
  for (const control of CONTROLS) {
    const row = createRow(control, apply);
    rows.push(row);
    (control.isAdvanced ? advanced : main).append(row.root);
  }
  sync();

  const root = element(
    'section',
    { className: 'control-panel' },
    element(
      'div',
      { className: 'panel-section' },
      element('div', { className: 'panel-title' }, element('h2', {}, 'Edge refinement'), resetAll),
      main,
    ),
    element(
      'details',
      { className: 'panel-section' },
      element('summary', {}, element('h2', {}, 'Advanced refinement')),
      advanced,
    ),
  );
  root.setAttribute('aria-label', 'Refinement settings');
  return root;
}
