// Puts the signed build and its latest.json into a folder, ready to upload:
//   node scripts/android/prepare-release.mjs <android's release output folder> <new folder>
// WHATS_NEW holds the lines for parents, with | between them. Without it the app leaves that part out.
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readNews, readRelease, releaseFileName } from '../../shared/androidRelease.js';

const [from, to] = process.argv.slice(2);
if (!from || !to) throw new Error('Name the folder with the build and the folder to fill.');

const whatsNew = (process.env.WHATS_NEW || '').split('|').map((line) => line.trim()).filter(Boolean);
if (readNews(whatsNew).length !== whatsNew.length) throw new Error('Too much under "What\'s new": at most 6 lines of 120 characters.');

// Gradle's own account of what it built.
const built = JSON.parse(readFileSync(path.join(from, 'output-metadata.json'), 'utf8')).elements;
if (built?.length !== 1) throw new Error('Expected exactly one build.');
const { versionCode, versionName, outputFile } = built[0];
if (path.basename(outputFile) !== outputFile || /unsigned/.test(outputFile)) throw new Error(`${outputFile} is not a signed build.`);

const apk = readFileSync(path.join(from, outputFile));
const release = readRelease({
  file: releaseFileName(versionCode), versionCode, versionName, sizeBytes: apk.length,
  sha256: createHash('sha256').update(apk).digest('hex'), builtAt: new Date().toISOString(), whatsNew
});
if (!release) throw new Error('The download page could not offer this build.');

mkdirSync(to, { recursive: true });
copyFileSync(path.join(from, outputFile), path.join(to, release.file));
writeFileSync(path.join(to, 'latest.json'), `${JSON.stringify(release, null, 2)}\n`);
console.log(`Version ${release.versionName} (${release.versionCode}), ${release.sizeBytes} bytes, sha256 ${release.sha256}`);
