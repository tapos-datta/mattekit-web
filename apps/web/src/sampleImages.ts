const SAMPLE_PHOTO_URL = new URL('./assets/sample-photo.jpg', import.meta.url);
const SAMPLE_MASK_URL = new URL('./assets/sample-mask.png', import.meta.url);

async function fetchFile(url: URL, name: string): Promise<File> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`The server answered with status ${response.status} for ${name}.`);
  }
  return new File([await response.blob()], name);
}

/** Loads the photo and mask that the editor shows before the user adds files. */
export async function loadSampleFiles(): Promise<{ photo: File; mask: File }> {
  const [photo, mask] = await Promise.all([
    fetchFile(SAMPLE_PHOTO_URL, 'sample-photo.jpg'),
    fetchFile(SAMPLE_MASK_URL, 'sample-mask.png'),
  ]);
  return { photo, mask };
}
