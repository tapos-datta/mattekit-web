/**
 * Installs the packed library in a project outside the workspace, as another application does. Checks its
 * files, its types, the code examples of its guide, a production build, and one refinement in Chromium.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));
const packageRoot = join(repositoryRoot, 'packages/mattekit');
const { version } = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'));
const archive = join(repositoryRoot, `release/mattekit-${version}.tgz`);
assert.ok(existsSync(archive), `Missing ${archive}. Run "pnpm package" first.`);

const project = realpathSync(mkdtempSync(join(tmpdir(), 'mattekit-consumer-')));
const installed = join(project, 'node_modules/mattekit');
const compiler = createRequire(import.meta.url).resolve('typescript/bin/tsc');

function writeProjectFile(path, content) {
  writeFileSync(join(project, path), content);
}

function compileErrors(...options) {
  try {
    execFileSync(process.execPath, [compiler, '-p', project, ...options], { encoding: 'utf8' });
    return '';
  } catch (error) {
    return error.stdout;
  }
}

function checkFiles() {
  for (const file of ['README.md', 'LICENSE', 'CHANGELOG.md', 'dist/index.js', 'dist/index.d.ts']) {
    assert.ok(existsSync(join(installed, file)), `The package does not contain ${file}.`);
  }
  const { sources } = JSON.parse(readFileSync(join(installed, 'dist/index.js.map'), 'utf8'));
  assert.ok(existsSync(join(installed, 'dist', sources[0])), 'The source maps point to no file.');
  const manifest = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'));
  assert.equal(manifest.dependencies, undefined, 'The library must not have dependencies.');
}

/** Each example must compile alone, so a reader can copy it. */
function writeGuideExamples() {
  const guide = readFileSync(join(installed, 'README.md'), 'utf8');
  const examples = [...guide.matchAll(/```ts\n([\s\S]*?)```/g)].map((match) => match[1]);
  assert.ok(examples.length > 0, 'The guide has no code examples.');
  mkdirSync(join(project, 'src/examples'));
  examples.forEach((example, index) => {
    writeProjectFile(
      `src/examples/example${index + 1}.ts`,
      `declare const photo: ImageBitmap;\ndeclare const mask: ImageBitmap;\n${example}\nexport {};\n`,
    );
  });
  return examples.length;
}

function checkTypes() {
  assert.equal(compileErrors(), '');
  assert.equal(compileErrors('--module', 'nodenext', '--moduleResolution', 'nodenext'), '');

  const types = realpathSync(join(packageRoot, 'node_modules/@webgpu/types'));
  cpSync(types, join(project, 'node_modules/@webgpu/types'), { recursive: true });
  assert.equal(compileErrors('--types', '@webgpu/types'), '');
  writeProjectFile(
    'src/wrongDevice.ts',
    "import { MatteProcessor } from 'mattekit';\nvoid MatteProcessor.create({ device: 42 });\n",
  );
  assert.match(compileErrors('--types', '@webgpu/types'), /'number' is not assignable/);
  rmSync(join(project, 'src/wrongDevice.ts'));
}

async function checkInBrowser() {
  const requireFromDemo = createRequire(join(repositoryRoot, 'apps/web/package.json'));
  const vitePath = join(requireFromDemo.resolve('vite/package.json'), '../dist/node/index.js');
  const { build, preview } = await import(pathToFileURL(vitePath).href);
  const options = { root: project, configFile: false, logLevel: 'warn' };
  await build(options);
  const server = await preview({ ...options, preview: { host: '127.0.0.1', port: 4176 } });
  const browserArguments = ['--enable-unsafe-webgpu'];
  if (process.platform === 'darwin') {
    browserArguments.push('--enable-gpu', '--use-angle=metal');
  }
  const browser = await chromium.launch({ args: browserArguments });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForFunction(() => window.report !== undefined, undefined, { timeout: 30_000 });
    const report = await page.evaluate(() => window.report);
    assert.deepEqual(errors, []);
    for (const place of ['page', 'worker']) {
      assert.deepEqual(report[place], {
        width: 64,
        height: 64,
        type: 'image/png',
        corner: 0,
        center: 255,
      });
    }
  } finally {
    await browser.close();
    await server.close();
  }
}

const REFINE_SOURCE = `import { MatteProcessor } from 'mattekit';

async function load(name: string): Promise<ImageBitmap> {
  const response = await fetch(new URL(name, self.location.origin));
  return createImageBitmap(await response.blob(), { premultiplyAlpha: 'none' });
}

export async function refineFixture(): Promise<unknown> {
  const processor = await MatteProcessor.create();
  const result = await processor.refine(await load('/photo.png'), await load('/mask.png'));
  const pixels = await result.toImageData();
  const png = await result.toPngBlob();
  const { width, height } = result;
  result.dispose();
  processor.dispose();
  return {
    width,
    height,
    type: png.type,
    corner: pixels.data[3],
    center: pixels.data[(32 * width + 32) * 4 + 3],
  };
}
`;

const PAGE_SOURCE = `import { refineFixture } from './refine.js';

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const fromWorker = new Promise((resolve, reject) => {
  worker.onmessage = (event) => resolve(event.data);
  worker.onerror = (event) => reject(new Error(event.message));
});

async function run(): Promise<void> {
  const page = await refineFixture();
  worker.postMessage('start');
  Object.assign(window, { report: { page, worker: await fromWorker } });
}

void run();
`;

const WORKER_SOURCE = `import { refineFixture } from './refine.js';

self.onmessage = () => {
  void refineFixture()
    .catch((error: unknown) => String(error))
    .then((report) => (self as unknown as Worker).postMessage(report));
};
`;

try {
  mkdirSync(join(project, 'src'));
  mkdirSync(join(project, 'public'));
  writeProjectFile('package.json', '{ "name": "consumer", "private": true, "type": "module" }');
  writeProjectFile(
    'tsconfig.json',
    JSON.stringify({
      compilerOptions: {
        noEmit: true,
        strict: true,
        skipLibCheck: false,
        target: 'es2022',
        module: 'esnext',
        moduleResolution: 'bundler',
        lib: ['es2022', 'dom', 'dom.iterable'],
        types: [],
      },
      include: ['src'],
    }),
  );
  writeProjectFile('index.html', '<script type="module" src="/src/main.ts"></script>');
  writeProjectFile('src/refine.ts', REFINE_SOURCE);
  writeProjectFile('src/worker.ts', WORKER_SOURCE);
  writeProjectFile('src/main.ts', PAGE_SOURCE);
  for (const [name, fixture] of [
    ['photo', 'scene-64x64'],
    ['mask', 'mask-64x64'],
  ]) {
    copyFileSync(
      join(packageRoot, `test/fixtures/${fixture}.png`),
      join(project, `public/${name}.png`),
    );
  }
  execFileSync('npm', ['install', '--offline', '--no-audit', '--no-fund', archive], {
    cwd: project,
    stdio: 'ignore',
  });
  assert.deepEqual(
    readdirSync(join(project, 'node_modules')).filter((name) => !name.startsWith('.')),
    ['mattekit'],
  );

  checkFiles();
  const exampleCount = writeGuideExamples();
  checkTypes();
  await checkInBrowser();
  console.log(
    `mattekit ${version}: files, types, ${exampleCount} guide examples, page, and worker pass.`,
  );
} finally {
  rmSync(project, { recursive: true, force: true });
}
