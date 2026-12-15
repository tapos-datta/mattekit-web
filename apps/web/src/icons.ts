const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** Outlines on a 24 × 24 grid. */
const ICON_PATHS = {
  upload: 'M12 16V4M7 9l5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  lock: 'M7 11h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2zM8 11V8a4 4 0 0 1 8 0v3',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4',
  help: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 11v5M12 8v.01',
  minus: 'M6 12h12',
  plus: 'M6 12h12M12 6v12',
  split: 'M9 7l-5 5 5 5M15 7l5 5-5 5',
} as const;

/** A decorative shape. Screen readers skip it, so the element around it needs a name. */
export function createVector(
  className: string,
  viewBox: string,
  outlines: readonly string[],
): SVGElement {
  const vector = document.createElementNS(SVG_NAMESPACE, 'svg');
  vector.setAttribute('viewBox', viewBox);
  vector.setAttribute('class', className);
  vector.setAttribute('aria-hidden', 'true');
  for (const outline of outlines) {
    const path = document.createElementNS(SVG_NAMESPACE, 'path');
    path.setAttribute('d', outline);
    vector.append(path);
  }
  return vector;
}

export function createIcon(name: keyof typeof ICON_PATHS): SVGElement {
  return createVector('icon', '0 0 24 24', [ICON_PATHS[name]]);
}
