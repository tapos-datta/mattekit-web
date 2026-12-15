import { element } from '../element.js';
import { createIcon } from '../icons.js';

const SCREEN_MARGIN = 8;

export interface HelpTip {
  readonly button: HTMLElement;
  /** The explanation. Its id can describe a control, also while it is closed. */
  readonly tip: HTMLElement;
}

/** An information button whose text opens with hover, focus, or tap. The popover closes with Escape. */
export function createHelpTip(id: string, subject: string, text: string): HelpTip {
  const button = element(
    'button',
    { type: 'button', className: 'help-button' },
    createIcon('help'),
  );
  button.setAttribute('aria-label', `About ${subject}`);
  button.setAttribute('aria-describedby', id);
  const tip = element('div', { id, className: 'help-tip', popover: 'auto' }, text);
  tip.setAttribute('role', 'tooltip');

  const open = (): void => {
    if (tip.matches(':popover-open')) {
      return;
    }
    tip.showPopover();
    const anchor = button.getBoundingClientRect();
    const { width, height } = tip.getBoundingClientRect();
    const left = Math.min(anchor.left, window.innerWidth - width - SCREEN_MARGIN);
    const fitsBelow = anchor.bottom + height + SCREEN_MARGIN <= window.innerHeight;
    tip.style.left = `${Math.max(left, SCREEN_MARGIN)}px`;
    tip.style.top = `${fitsBelow ? anchor.bottom : anchor.top - height}px`;
  };
  const close = (): void => {
    if (tip.matches(':popover-open')) {
      tip.hidePopover();
    }
  };
  const leave = (event: PointerEvent): void => {
    const target = event.relatedTarget;
    const isInside = target instanceof Node && (button.contains(target) || tip.contains(target));
    if (event.pointerType === 'mouse' && !isInside) {
      close();
    }
  };
  button.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'mouse') {
      open();
    }
  });
  button.addEventListener('pointerleave', leave);
  tip.addEventListener('pointerleave', leave);
  button.addEventListener('focus', () => {
    if (button.matches(':focus-visible')) {
      open();
    }
  });
  button.addEventListener('blur', close);
  button.addEventListener('click', open);
  return { button, tip };
}
