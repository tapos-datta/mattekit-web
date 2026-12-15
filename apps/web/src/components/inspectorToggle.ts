import { element } from '../element.js';
import { createIcon } from '../icons.js';

/** Opens and closes the inspector on narrow screens. The style sheet always shows it on wide screens. */
export function createInspectorToggle(inspector: HTMLElement): HTMLElement {
  const button = element(
    'button',
    { type: 'button', className: 'inspector-toggle icon-button' },
    createIcon('settings'),
  );
  button.setAttribute('aria-label', 'Images and settings');
  button.setAttribute('aria-controls', inspector.id);

  const setOpen = (isOpen: boolean): void => {
    inspector.classList.toggle('is-open', isOpen);
    button.setAttribute('aria-expanded', String(isOpen));
  };
  setOpen(false);
  button.addEventListener('click', () => setOpen(!inspector.classList.contains('is-open')));
  inspector.addEventListener('keydown', (event) => {
    // The first Escape closes an open help text only.
    const isOpen = inspector.classList.contains('is-open');
    if (event.key === 'Escape' && isOpen && !inspector.querySelector(':popover-open')) {
      setOpen(false);
      button.focus();
    }
  });
  return button;
}
