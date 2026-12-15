import { element } from '../element.js';

export interface Choice<Value extends string> {
  readonly value: Value;
  readonly label: string;
  /** CSS background of a round color sample, which replaces the visible text. */
  readonly swatch?: string;
}

/** A row of buttons with one active choice. Native radio buttons give it keyboard support. */
export function createChoiceGroup<Value extends string>(options: {
  readonly name: string;
  readonly label: string;
  readonly choices: ReadonlyArray<Choice<Value>>;
  readonly selected: Value;
  readonly onSelect: (value: Value) => void;
}): HTMLElement {
  const root = element('div', { className: 'choice-group' });
  root.setAttribute('role', 'radiogroup');
  root.setAttribute('aria-label', options.label);
  for (const choice of options.choices) {
    const input = element('input', {
      type: 'radio',
      name: options.name,
      value: choice.value,
      checked: choice.value === options.selected,
    });
    input.addEventListener('change', () => options.onSelect(choice.value));
    const label = element('label', { className: 'choice' }, input);
    if (choice.swatch === undefined) {
      label.append(choice.label);
    } else {
      input.setAttribute('aria-label', choice.label);
      label.classList.add('is-swatch');
      label.title = choice.label;
      label.style.background = choice.swatch;
    }
    root.append(label);
  }
  options.onSelect(options.selected);
  return root;
}
