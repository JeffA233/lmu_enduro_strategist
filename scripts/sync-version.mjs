import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const packagePath = path.join(rootDir, 'package.json');
const versionPath = path.join(rootDir, 'docs', 'js', 'version.js');

const packageJson = JSON.parse(await readFile(packagePath, 'utf8'));
if (typeof packageJson.version !== 'string' || !packageJson.version.trim()) {
  throw new Error('package.json must contain a non-empty version string');
}

await writeFile(
  versionPath,
  `export const APP_VERSION = ${JSON.stringify(packageJson.version)};\n`,
  'utf8',
);
