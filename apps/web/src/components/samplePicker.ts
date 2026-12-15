import { element } from '../element.js';
import type { Sample } from '../samples.js';

export interface SamplePicker {
  readonly root: HTMLElement;
  /** Marks the sample with this id, or no sample when the user works with other files. */
  readonly showSelection: (id: string | null) => void;
}

/** A row of thumbnails. Native radio buttons give it keyboard support. */
export function createSamplePicker(
  samples: readonly Sample[],
  onSelect: (sample: Sample) => void,
): SamplePicker {
  const lesson = element('p', { className: 'sample-lesson' });
  const credit = element('a', { target: '_blank', rel: 'noreferrer' });
  const creditLine = element('p', { className: 'sample-credit' }, 'Photo: ', credit);
  const inputs = new Map<string, HTMLInputElement>();

  const options = samples.map((sample) => {
    const input = element('input', {
      type: 'radio',
      name: 'sample',
      value: sample.id,
      className: 'visually-hidden',
    });
    input.addEventListener('change', () => {
      showSelection(sample.id);
      onSelect(sample);
    });
    inputs.set(sample.id, input);
    return element(
      'label',
      { className: 'sample', title: sample.title },
      input,
      element('img', { src: sample.thumbnailUrl.href, alt: sample.title, width: 80, height: 80 }),
    );
  });

  const showSelection = (id: string | null): void => {
    for (const [sampleId, input] of inputs) {
      input.checked = sampleId === id;
    }
    const sample = samples.find((candidate) => candidate.id === id);
    lesson.hidden = !sample;
    creditLine.hidden = !sample;
    if (sample) {
      lesson.textContent = sample.lesson;
      credit.textContent = `${sample.credit.author}, ${sample.credit.license}`;
      credit.href = sample.credit.source;
    }
  };
  showSelection(null);

  const root = element(
    'fieldset',
    { className: 'sample-picker' },
    element('legend', { className: 'visually-hidden' }, 'Samples'),
    element('div', { className: 'sample-row' }, ...options),
    lesson,
    creditLine,
  );
  return { root, showSelection };
}
