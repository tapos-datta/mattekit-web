import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));
const packageRoot = `${repositoryRoot}packages/mattekit`;
const releaseFolder = `${repositoryRoot}release`;

// The compiler never deletes old output, so files of removed modules would stay in the package.
rmSync(`${packageRoot}/dist`, { recursive: true, force: true });
mkdirSync(releaseFolder, { recursive: true });
for (const command of [['build'], ['pack', '--pack-destination', releaseFolder]]) {
  execFileSync('pnpm', command, { cwd: packageRoot, stdio: 'inherit' });
}
