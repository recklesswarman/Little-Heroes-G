// Checks that PR previews are opt-in (the "preview" label) and that a
// pull request's preview channel is deleted when it closes or loses the label.
// Firebase allows only 50 preview channels per site; previewing every pull
// request used them all up and every new preview failed.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wf = readFileSync(path.join(root, '.github/workflows/pr-preview.yml'), 'utf8').replace(/\r\n/g, '\n');

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); if (!ok) failed++; };

const jobBlock = (name) => {
  const m = wf.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z][\\w-]*:\\n|$)`));
  return m ? m[1] : '';
};
const ifOf = (block) => {
  const m = block.match(/\n?    if: >-\n((?: {6}.*\n?)+)/);
  return m ? m[1].replace(/\s+/g, ' ').trim() : '';
};

const triggers = (wf.match(/types:\s*\[([^\]]*)\]/) || [])[1] || '';
for (const t of ['opened', 'synchronize', 'reopened', 'labeled', 'unlabeled', 'closed']) {
  check(`workflow listens for pull_request "${t}"`, triggers.split(',').map((s) => s.trim()).includes(t));
}

const preview = jobBlock('preview');
const previewIf = ifOf(preview);
check('preview job exists', preview.length > 0);
check('preview only runs with the "preview" label', previewIf.includes("contains(github.event.pull_request.labels.*.name, 'preview')"));
check('preview skips closed pull requests', previewIf.includes("github.event.action != 'closed'"));
check('preview skips label removals', previewIf.includes("github.event.action != 'unlabeled'"));
check('adding some other label does not redeploy', previewIf.includes("(github.event.action != 'labeled' || github.event.label.name == 'preview')"));
check('preview still limited to same-repo pull requests', previewIf.includes('github.event.pull_request.head.repo.full_name == github.repository'));
check('preview skips Dependabot pull requests', previewIf.includes("github.actor != 'dependabot[bot]'"));
check('preview channels expire after 3 days', /expires:\s*3d\b/.test(preview));

const cleanup = jobBlock('cleanup');
const cleanupIf = ifOf(cleanup);
check('cleanup job exists', cleanup.length > 0);
check('cleanup still limited to same-repo pull requests', cleanupIf.includes('github.event.pull_request.head.repo.full_name == github.repository'));
check('cleanup skips Dependabot pull requests', cleanupIf.includes("github.actor != 'dependabot[bot]'"));
check('cleanup runs when the pull request closes', cleanupIf.includes("github.event.action == 'closed'"));
check('cleanup only runs on close when the pull request has the "preview" label',
  cleanupIf.includes("github.event.action == 'closed' && contains(github.event.pull_request.labels.*.name, 'preview')"));
check('cleanup runs when the "preview" label is removed', cleanupIf.includes("github.event.action == 'unlabeled' && github.event.label.name == 'preview'"));
check('cleanup uses the per-PR concurrency group without cancelling in-progress runs',
  /concurrency:\n {6}group: "pr-preview-\$\{\{ github\.event\.pull_request\.number \}\}"\n {6}cancel-in-progress: false\n/.test(cleanup));
check('cleanup matches this pull request only (trailing dash)', cleanup.includes('"pr${PR_NUMBER}-"'));
check('cleanup tolerates a missing channel', /nothing to delete[\s\S]*exit 0/.test(cleanup));
check('cleanup job token is read-only', /permissions:\n {6}contents: read\n/.test(cleanup) && !/pull-requests: write|checks: write/.test(cleanup));

// Concurrency belongs on the jobs: at workflow level, an unrelated label
// change would cancel a preview deploy that is still running.
const head = wf.slice(0, wf.indexOf('\njobs:'));
check('no workflow-level concurrency', !/^concurrency:/m.test(head));
check('workflow default token is read-only', /^permissions:\n  contents: read\n/m.test(head));

// No ${{ }} expressions inside run: scripts (pass them through env instead).
const runBlocks = [...wf.matchAll(/\n(\s+)run: \|\n((?:\1  .*\n?|\s*\n)+)/g)].map((m) => m[2]);
const inlineRuns = [...wf.matchAll(/\n\s+run: (?!\|)(.*)/g)].map((m) => m[1]);
check('no ${{ }} inside run: steps', [...runBlocks, ...inlineRuns].every((r) => !r.includes('${{')));

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log('\nAll PR preview opt-in checks passed.');
