// Regression and unit tests for accessible file-upload triggers (WCAG 2.2 SC 2.1.1, 4.1.2, 2.4.7)
// and the static lint guard scripts/check_file_inputs.mjs.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  renderFileUploadTrigger,
  bindFileUploadTriggers
} from '../src/utils/formFieldHelpers.js';
import { scanFileInputs, scanFileInputsSource } from '../scripts/check_file_inputs.mjs';
import { store } from '../src/state/store.js';
import { renderProfileView, attachProfileListeners, resetProfileViewState } from '../src/views/ProfileView.js';
import { renderParentStudioView, attachParentStudioListeners } from '../src/views/ParentStudioView.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
    failed += 1;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
    failed += 1;
  }
}

console.log('🧪 Running accessible file-upload helper and lint guard tests...\n');

// 1. Unit tests for renderFileUploadTrigger
test('renderFileUploadTrigger renders a native <button type="button"> with data-file-trigger-for', () => {
  const html = renderFileUploadTrigger({
    inputId: 'avatar-upload',
    label: 'Upload Photo',
    className: 'btn-primary'
  });
  assert.equal(
    html,
    '<button type="button" data-file-trigger-for="avatar-upload" class="btn-primary">Upload Photo</button>'
  );
});

test('renderFileUploadTrigger emits paired hidden <input type="file"> when includeInput is true', () => {
  const html = renderFileUploadTrigger({
    inputId: 'audio-upload',
    id: 'audio-upload-btn',
    ariaLabel: 'Upload audio clip',
    title: 'Choose an audio file',
    contentHtml: '<span aria-hidden="true">🎤</span><span>Upload</span>',
    includeInput: true,
    accept: 'audio/*',
    capture: true,
    multiple: true
  });
  assert.ok(html.includes('<button type="button" id="audio-upload-btn" data-file-trigger-for="audio-upload" aria-label="Upload audio clip" title="Choose an audio file">'));
  assert.ok(html.includes('<input type="file" id="audio-upload" accept="audio/*" capture multiple class="hidden" tabindex="-1" aria-hidden="true" />'));
});

test('renderFileUploadTrigger escapes XSS payloads in inputId, label, ariaLabel, title, className, and accept', () => {
  const html = renderFileUploadTrigger({
    inputId: 'id"><script>x()</script>',
    label: '<img src=x onerror=alert(1)>',
    ariaLabel: '" onclick="evil()',
    title: '<b>tip</b>',
    className: 'a" onmouseover="bad()',
    includeInput: true,
    accept: 'image/*"'
  });
  assert.ok(!html.includes('<script>'), 'inputId must be escaped');
  assert.ok(!html.includes('<img src=x'), 'label must be escaped');
  assert.ok(!html.includes('onclick="evil()"'), 'ariaLabel must be escaped');
  assert.ok(!html.includes('onmouseover="bad()"'), 'className must be escaped');
});

test('renderFileUploadTrigger validates required inputId and accessible label/content', () => {
  assert.throws(() => renderFileUploadTrigger(), /non-empty inputId/);
  assert.throws(() => renderFileUploadTrigger({ inputId: '   ', label: 'Upload' }), /non-empty inputId/);
  assert.throws(() => renderFileUploadTrigger({ inputId: 'file-x' }), /requires label, contentHtml, or ariaLabel/);
});

// 2. Unit tests for bindFileUploadTriggers
test('bindFileUploadTriggers synchronously triggers input.click() and prevents duplicate listeners', () => {
  const container = document.createElement('div');
  container.setMockHtml(
    renderFileUploadTrigger({
      inputId: 'test-sync-file-input',
      id: 'test-sync-trigger-btn',
      label: 'Choose File',
      includeInput: true,
      accept: 'image/*'
    })
  );

  const btn = document.getElementById('test-sync-trigger-btn');
  const input = document.getElementById('test-sync-file-input');
  assert.ok(btn && input, 'button and input mounted');

  let clickCount = 0;
  input.click = () => { clickCount += 1; };

  const firstBound = bindFileUploadTriggers(container);
  assert.ok(firstBound >= 1, 'at least one trigger bound');
  btn.click();
  assert.equal(clickCount, 1, 'click synchronously invokes input.click()');

  // Re-binding the same DOM should not duplicate listeners
  const secondBound = bindFileUploadTriggers(container);
  assert.equal(secondBound, 0, 'already-bound trigger is skipped');
  btn.click();
  assert.equal(clickCount, 2, 'click still fires input.click() exactly once');

  // Disabled input should not be clicked
  input.disabled = true;
  btn.click();
  assert.equal(clickCount, 2, 'disabled input is not clicked');
});

// 3. View integration tests
await testAsync('ProfileView renders all three triggers as native <button type="button"> without <label aria-label>', async () => {
  resetProfileViewState();
  const root = document.createElement('div');
  const html = renderProfileView();
  root.setMockHtml(html);
  attachProfileListeners();

  assert.ok(!/<label\b[^>]*aria-label=/i.test(html), 'ProfileView must not set aria-label on <label>');
  assert.ok(!/<label\b[^>]*for="profile-avatar-file-input"/i.test(html), 'ProfileView must not use <label for="profile-avatar-file-input">');

  const cameraBtn = document.getElementById('profile-avatar-camera-btn');
  const uploadBtn = document.getElementById('profile-upload-photo-btn');
  const fileInput = document.getElementById('profile-avatar-file-input');
  assert.equal(cameraBtn?.tagName, 'BUTTON', 'camera trigger is a native <button>');
  assert.equal(cameraBtn?.getAttribute('aria-label'), 'Upload custom photo', 'camera button has accessible name');
  assert.equal(uploadBtn?.tagName, 'BUTTON', 'Upload Photo trigger is a native <button>');
  assert.equal(fileInput?.getAttribute('aria-hidden'), 'true', 'hidden input is aria-hidden');
  assert.equal(fileInput?.getAttribute('tabindex'), '-1', 'hidden input is removed from tab order');

  let inputClicks = 0;
  fileInput.click = () => { inputClicks += 1; };
  cameraBtn.click();
  uploadBtn.click();
  assert.equal(inputClicks, 2, 'both camera and Upload Photo buttons trigger #profile-avatar-file-input.click()');

  // Trigger an upload error so the error-banner Try Again button renders
  fileInput.dispatchEvent({ type: 'change', target: { files: [{ type: 'application/pdf', size: 100 }] } });
  await new Promise((r) => setTimeout(r, 20));
  const errHtml = renderProfileView();
  root.setMockHtml(errHtml);
  attachProfileListeners();

  const retryBtn = document.getElementById('profile-upload-retry-btn');
  const fileInputAfterErr = document.getElementById('profile-avatar-file-input');
  assert.equal(retryBtn?.tagName, 'BUTTON', 'Try Again trigger is a native <button>');
  assert.equal(retryBtn?.getAttribute('data-file-trigger-for'), 'profile-avatar-file-input');
  let retryClicks = 0;
  fileInputAfterErr.click = () => { retryClicks += 1; };
  retryBtn.click();
  assert.equal(retryClicks, 1, 'Try Again button triggers #profile-avatar-file-input.click()');
  resetProfileViewState();
});

test('ParentStudioView renders accessible button trigger with explicit aria-label for #studio-photo-upload', () => {
  const root = document.createElement('div');
  const html = renderParentStudioView();
  root.setMockHtml(html);
  attachParentStudioListeners();

  const triggerBtn = root.querySelector('[data-file-trigger-for="studio-photo-upload"]');
  const fileInput = document.getElementById('studio-photo-upload');
  assert.equal(triggerBtn?.tagName, 'BUTTON', 'Parent Studio photo trigger is a native <button>');
  assert.equal(triggerBtn?.getAttribute('aria-label'), 'Upload photo or drawing', 'Parent Studio button exposes explicit aria-label for narrow viewports');
  assert.ok(fileInput, '#studio-photo-upload exists');

  let clicks = 0;
  fileInput.click = () => { clicks += 1; };
  triggerBtn.click();
  assert.equal(clicks, 1, 'Parent Studio button triggers #studio-photo-upload.click()');
});

test('ParentPortalView and voice-lab.html use native button triggers with wired click handlers', () => {
  const portalSrc = fs.readFileSync('src/views/ParentPortalView.js', 'utf8');
  assert.ok(portalSrc.includes("inputId: 'new-kid-photo-input'"), 'ParentPortalView Add Kid uses renderFileUploadTrigger');
  assert.ok(portalSrc.includes("inputId: 'edit-kid-photo-input'"), 'ParentPortalView Edit Kid uses renderFileUploadTrigger');
  assert.ok(portalSrc.includes('bindFileUploadTriggers()'), 'ParentPortalView calls bindFileUploadTriggers()');

  const voiceLabHtml = fs.readFileSync('voice-lab.html', 'utf8');
  assert.ok(voiceLabHtml.includes('<button type="button" id="file-upload-btn"'), 'voice-lab.html uses native <button type="button" id="file-upload-btn">');
  assert.ok(voiceLabHtml.includes('id="file-input"') && voiceLabHtml.includes('aria-hidden="true"') && voiceLabHtml.includes('tabindex="-1"'), 'voice-lab.html hides #file-input from tab order and AT');
  assert.ok(voiceLabHtml.includes(':focus-visible'), 'voice-lab.html defines a :focus-visible outline rule');

  const voiceLabJs = fs.readFileSync('src/voiceLab/main.js', 'utf8');
  assert.ok(voiceLabJs.includes("$('file-upload-btn')?.addEventListener('click'"), 'src/voiceLab/main.js binds click handler on #file-upload-btn');
});

// 4. Static lint guard tests (scripts/check_file_inputs.mjs)
test('scripts/check_file_inputs.mjs reports zero violations on the repository', () => {
  const violations = scanFileInputs();
  assert.deepEqual(violations, [], `Expected zero repo violations, got: ${JSON.stringify(violations)}`);
});

test('scripts/check_file_inputs.mjs flags hidden file inputs without data-file-trigger-for and <label aria-label>', () => {
  const hiddenClassViolations = scanFileInputsSource(
    'const html = `<label for="f1">Upload</label><input type="file" id="f1" class="hidden" />`;',
    'src/views/FakeView.js'
  );
  assert.equal(hiddenClassViolations.length, 1);
  assert.equal(hiddenClassViolations[0].rule, 'hidden-file-input-without-trigger');

  const hiddenAttrViolations = scanFileInputsSource(
    '<label>Upload <input type="file" id="f2" hidden /></label>',
    'fake.html'
  );
  assert.equal(hiddenAttrViolations.length, 1);
  assert.equal(hiddenAttrViolations[0].rule, 'hidden-file-input-without-trigger');

  const styleNoneViolations = scanFileInputsSource(
    '<input type="file" id="f3" style="display: none" />',
    'fake.html'
  );
  assert.equal(styleNoneViolations.length, 1);
  assert.equal(styleNoneViolations[0].rule, 'hidden-file-input-without-trigger');

  const labelAriaViolations = scanFileInputsSource(
    'const html = `<label\n  for="f1"\n  aria-label="Upload photo"\n>Icon</label>`;',
    'src/views/FakeView.js'
  );
  assert.equal(labelAriaViolations.length, 1);
  assert.equal(labelAriaViolations[0].rule, 'label-aria-label');
});

test('scripts/check_file_inputs.mjs permits sr-only file inputs and wired data-file-trigger-for triggers', () => {
  const srOnlyOk = scanFileInputsSource(
    'const html = `<label><input type="file" id="f4" class="sr-only" />Upload</label>`;',
    'src/components/OkModal.js'
  );
  assert.deepEqual(srOnlyOk, []);

  const wiredBtnOk = scanFileInputsSource(
    '<button type="button" data-file-trigger-for="f5">Upload</button><input type="file" id="f5" hidden aria-hidden="true" tabindex="-1" />',
    'ok.html'
  );
  assert.deepEqual(wiredBtnOk, []);
});

console.log(`\n📊 Results: ${passed} passed, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
