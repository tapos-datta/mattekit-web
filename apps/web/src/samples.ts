import type { SampleFiles } from './refinementController.js';

export interface Sample {
  readonly id: string;
  readonly title: string;
  /** What to look for when the mask alone is compared with MatteKit. */
  readonly lesson: string;
  readonly photoUrl: URL;
  readonly maskUrl: URL;
  readonly thumbnailUrl: URL;
  readonly credit: { readonly author: string; readonly source: string; readonly license: string };
}

/** A sample file could not be fetched. */
export class SampleLoadError extends Error {
  constructor(cause: unknown) {
    super('A sample file could not be loaded.', { cause });
    this.name = 'SampleLoadError';
  }
}

/** The editor opens with the first sample. Add an image here and its credit also in `assets/samples/CREDITS.md`. */
export const SAMPLES: readonly Sample[] = [
  {
    id: 'curls-light-wall',
    title: 'Curls on a light wall',
    lesson: 'The bright wall leaves a pale rim around the curls.',
    photoUrl: new URL('./assets/samples/curls-light-wall.jpg', import.meta.url),
    maskUrl: new URL('./assets/samples/curls-light-wall-mask.png', import.meta.url),
    thumbnailUrl: new URL('./assets/samples/curls-light-wall-thumbnail.jpg', import.meta.url),
    credit: {
      author: 'Tanja Heffner',
      source: 'https://commons.wikimedia.org/wiki/File:Confident_Eye_Contact_(Unsplash).jpg',
      license: 'CC0',
    },
  },
  {
    id: 'flying-red-hair',
    title: 'Flying red hair',
    lesson: 'A limit: in strong motion blur, part of the edge can turn gray.',
    photoUrl: new URL('./assets/samples/flying-red-hair.jpg', import.meta.url),
    maskUrl: new URL('./assets/samples/flying-red-hair-mask.png', import.meta.url),
    thumbnailUrl: new URL('./assets/samples/flying-red-hair-thumbnail.jpg', import.meta.url),
    credit: {
      author: 'Hannah Morgan',
      source: 'https://commons.wikimedia.org/wiki/File:Hair_Freedom_(Unsplash).jpg',
      license: 'CC0',
    },
  },
  {
    id: 'sunlit-curls',
    title: 'Sunlit curls',
    lesson: 'Yellow and green light mixes into the loose curls.',
    photoUrl: new URL('./assets/samples/sunlit-curls.jpg', import.meta.url),
    maskUrl: new URL('./assets/samples/sunlit-curls-mask.png', import.meta.url),
    thumbnailUrl: new URL('./assets/samples/sunlit-curls-thumbnail.jpg', import.meta.url),
    credit: {
      author: 'William Stitt',
      source:
        'https://commons.wikimedia.org/wiki/File:William_Stitt_2017-03-19_(Unsplash_vfc01uHpOyQ).jpg',
      license: 'CC0',
    },
  },
  {
    id: 'hair-flip',
    title: 'Hair flip in a forest',
    lesson:
      'Thin strands lie over a detailed background. Some twigs stay, because they are in the mask.',
    photoUrl: new URL('./assets/samples/hair-flip.jpg', import.meta.url),
    maskUrl: new URL('./assets/samples/hair-flip-mask.png', import.meta.url),
    thumbnailUrl: new URL('./assets/samples/hair-flip-thumbnail.jpg', import.meta.url),
    credit: {
      author: 'Marta Boixo',
      source: 'https://commons.wikimedia.org/wiki/File:Woman%27s_tousled_hair_(Unsplash).jpg',
      license: 'CC0',
    },
  },
  {
    id: 'black-hair-wind',
    title: 'Black hair in the wind',
    lesson: 'Pale background shines through dark strands.',
    photoUrl: new URL('./assets/samples/black-hair-wind.jpg', import.meta.url),
    maskUrl: new URL('./assets/samples/black-hair-wind-mask.png', import.meta.url),
    thumbnailUrl: new URL('./assets/samples/black-hair-wind-thumbnail.jpg', import.meta.url),
    credit: {
      author: 'himanshugunarathna',
      source: 'https://commons.wikimedia.org/wiki/File:Portrait_with_black_hair,_3080644.jpg',
      license: 'CC0',
    },
  },
  {
    id: 'dog-on-grass',
    title: 'Dog on grass',
    lesson:
      'The grass at the paws loses its green color. Its shape stays, because it is in the mask.',
    photoUrl: new URL('./assets/samples/dog-on-grass.jpg', import.meta.url),
    maskUrl: new URL('./assets/samples/dog-on-grass-mask.png', import.meta.url),
    thumbnailUrl: new URL('./assets/samples/dog-on-grass-thumbnail.jpg', import.meta.url),
    credit: {
      author: 'Joselodos',
      source: 'https://commons.wikimedia.org/wiki/File:Dog_resting_on_the_grass.jpg',
      license: 'CC0',
    },
  },
];

async function fetchFile(url: URL, name: string): Promise<File> {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`The server answered with status ${response.status}.`);
    }
    return new File([await response.blob()], name);
  } catch (error) {
    throw new SampleLoadError(error);
  }
}

export async function loadSampleFiles(sample: Sample): Promise<SampleFiles> {
  const [photo, mask] = await Promise.all([
    fetchFile(sample.photoUrl, `${sample.id}.jpg`),
    fetchFile(sample.maskUrl, `${sample.id}-mask.png`),
  ]);
  return { photo, mask };
}
