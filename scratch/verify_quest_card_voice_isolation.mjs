import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import { renderDashboardView, attachDashboardListeners } from '../src/views/DashboardView.js';
import { chorePhotoProofModal } from '../src/components/ChorePhotoProofModal.js';

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    console.log(`  ✅ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${msg}`);
    failed++;
  }
}

console.log('\n--- 1. Easy Mode Banner, Speaker Badges, Speaking Pill, and Accessible Labels ---');

const hero = store.getState().selectedHero;
const origAge = hero.age;
const origEasyMode = store.isEasyMode.bind(store);
store.completeOnboarding({ save: false });
store.isEasyMode = () => true;
hero.age = 4;

// Seed an AI Spark Quest so all 3 quest zones render
store.setAiQuests([
  {
    id: 'ai_spark_test_1',
    title: 'Put Away Hero Shoes',
    description: 'Line up your shoes by the front door!',
    icon: 'hiking',
    coinReward: 20,
    pointReward: 10,
    timeWindow: 'Daily',
    petCheer: 'You got this!'
  }
], hero.id);

const easyHtml = renderDashboardView();
document.body.setMockHtml(easyHtml);
attachDashboardListeners();

assert(
  easyHtml.includes('Tap any card to hear Rex. Tap the green Done check or Battle to finish!'),
  'Easy Mode banner subtitle states tapping a card hears Rex and tapping Done or Battle finishes'
);

const habitCards = document.querySelectorAll('.habit-card-item');
const taskCards = document.querySelectorAll('.task-card-item');
const aiCards = document.querySelectorAll('.ai-quest-card-item');

assert(habitCards.length > 0, `Rendered ${habitCards.length} Habit Island cards`);
assert(taskCards.length > 0, `Rendered ${taskCards.length} Task Forest cards`);
assert(aiCards.length === 1, 'Rendered 1 AI Spark Quest card');

const speakerBadges = document.querySelectorAll('.quest-speaker-badge');
const speakingPills = document.querySelectorAll('.quest-speaking-pill');
const totalQuestCards = habitCards.length + taskCards.length + aiCards.length;
assert(
  speakerBadges.length === totalQuestCards,
  `Every quest card across all 3 zones has a speaker badge (${speakerBadges.length}/${totalQuestCards})`
);
assert(
  speakingPills.length === totalQuestCards,
  `Every quest card across all 3 zones has a speaking pill (${speakingPills.length}/${totalQuestCards})`
);

const habitCheckBtns = document.querySelectorAll('.habit-check-btn');
const taskCheckBtns = document.querySelectorAll('.task-check-btn');
const aiCheckBtns = document.querySelectorAll('.ai-quest-check-btn');
const habitArBtns = document.querySelectorAll('.habit-ar-launch-btn');
const taskArBtns = document.querySelectorAll('.task-ar-launch-btn');

assert(
  habitCheckBtns.every((b) => (b.getAttribute('aria-label') || '').includes('Done') && (b.className || '').includes('min-w-[56px]') && (b.className || '').includes('min-h-[56px]')),
  'Habit check buttons have Done aria-label and >= 56x56 touch target classes'
);
assert(
  taskCheckBtns.every((b) => (b.getAttribute('aria-label') || '').includes('Done') && (b.className || '').includes('min-w-[56px]') && (b.className || '').includes('min-h-[56px]')),
  'Task check buttons have Done aria-label and >= 56x56 touch target classes'
);
assert(
  aiCheckBtns.every((b) => (b.getAttribute('aria-label') || '').includes('Done') && (b.className || '').includes('min-w-[56px]') && (b.className || '').includes('min-h-[56px]')),
  'AI Spark Quest check buttons have Done aria-label and >= 56x56 touch target classes'
);
assert(
  habitArBtns.every((b) => (b.getAttribute('aria-label') || '').includes('Battle') && (b.className || '').includes('min-h-[56px]')),
  'Habit AR buttons have Battle aria-label and >= 56px touch target'
);
assert(
  taskArBtns.every((b) => (b.getAttribute('aria-label') || '').includes('Battle') && (b.className || '').includes('min-h-[56px]')),
  'Task AR buttons have Battle aria-label and >= 56px touch target'
);

console.log('\n--- 2. Card Body Tap Isolation (Zero Mutations / Zero AR Launch) ---');

let habitToggleCalls = 0;
let taskToggleCalls = 0;
let aiCompleteCalls = 0;
let navigateCalls = [];
let photoModalCalls = 0;

const origToggleHabit = store.toggleHabitIsland.bind(store);
const origToggleTask = store.toggleTaskForest.bind(store);
const origCompleteAi = store.completeAiQuest.bind(store);
const origNavigate = store.navigate.bind(store);
const origPhotoOpen = chorePhotoProofModal.open.bind(chorePhotoProofModal);

store.toggleHabitIsland = (...args) => {
  habitToggleCalls++;
  return origToggleHabit(...args);
};
store.toggleTaskForest = (...args) => {
  taskToggleCalls++;
  return origToggleTask(...args);
};
store.completeAiQuest = (...args) => {
  aiCompleteCalls++;
  return origCompleteAi(...args);
};
store.navigate = (view, ...rest) => {
  navigateCalls.push(view);
  return origNavigate(view, ...rest);
};
chorePhotoProofModal.open = () => {
  photoModalCalls++;
};

const coinsBefore = store.getState().selectedHero.coins;
const pointsBefore = store.getState().selectedHero.points;
const pendingBefore = store.getState().pendingApprovals.length;

// Tap every Habit card body via its stretched primary button
const habitPrimaryBtns = document.querySelectorAll('.habit-card-primary-btn');
const taskPrimaryBtns = document.querySelectorAll('.task-card-primary-btn');
const aiPrimaryBtns = document.querySelectorAll('.ai-quest-card-primary-btn');

const firstHabitCard = habitCards[0];
const secondHabitCard = habitCards[1];
habitPrimaryBtns[0].click();
assert(habitToggleCalls === 0, 'Tapping Habit Island card body does NOT call toggleHabitIsland');
assert(navigateCalls.length === 0, 'Tapping Habit Island card body does NOT navigate');
assert(firstHabitCard.classList.contains('quest-card-speaking') && firstHabitCard.getAttribute('data-speaking') === 'true', 'Tapped Habit card shows speaking highlight');

if (secondHabitCard && habitPrimaryBtns[1]) {
  habitPrimaryBtns[1].click();
  assert(
    !firstHabitCard.classList.contains('quest-card-speaking') && secondHabitCard.classList.contains('quest-card-speaking'),
    'Tapping a second quest card transfers the speaking highlight cleanly'
  );
}

// Tap every Task Forest card body (including AR morning_brush)
taskPrimaryBtns.forEach((b) => b.click());
assert(taskToggleCalls === 0, 'Tapping any Task Forest card body does NOT call toggleTaskForest');
assert(navigateCalls.length === 0, 'Tapping any Task Forest card body (including AR) does NOT launch ar_battle');
assert(taskCards[taskCards.length - 1].classList.contains('quest-card-speaking'), 'Tapped Task Forest card shows speaking highlight');

// Tap AI Spark Quest card body
aiPrimaryBtns[0].click();
assert(aiCompleteCalls === 0, 'Tapping AI Spark Quest card body does NOT call completeAiQuest');
assert(aiCards[0].classList.contains('quest-card-speaking'), 'Tapped AI Spark Quest card shows speaking highlight');

assert(
  store.getState().selectedHero.coins === coinsBefore &&
  store.getState().selectedHero.points === pointsBefore &&
  store.getState().pendingApprovals.length === pendingBefore,
  'Zero coin, point, or pending approval mutations occurred from card body taps'
);

console.log('\n--- 3. Photo Proof Button Isolation ---');

const habitProofBtn = document.querySelector('.habit-proof-btn');
const taskProofBtn = document.querySelector('.task-proof-btn');
if (habitProofBtn) habitProofBtn.click();
if (taskProofBtn) taskProofBtn.click();
await new Promise((resolve) => setTimeout(resolve, 0));
assert(photoModalCalls >= 1, 'Tapping Photo +5 buttons opens chorePhotoProofModal');
assert(habitToggleCalls === 0 && taskToggleCalls === 0, 'Photo proof buttons do not trigger instant chore completion');

console.log('\n--- 4. Dedicated Right-Hand Completion & AR Battle Buttons ---');

if (habitCheckBtns[0]) {
  habitCheckBtns[0].click();
  assert(habitToggleCalls === 1, 'Clicking .habit-check-btn completes the habit on first tap');
}
if (taskCheckBtns[0]) {
  taskCheckBtns[0].click();
  assert(taskToggleCalls === 1, 'Clicking .task-check-btn completes the task on first tap');
}
// A double tap on an AI Spark Quest's Done button while verification is still
// pending must complete the quest (and pay its coins) exactly once.
{
  const { cloudFunctionsService } = await import('../src/services/cloudFunctionsService.js');
  const origVerify = cloudFunctionsService.verifyChoreSubmission;
  let verifyCalls = 0;
  cloudFunctionsService.verifyChoreSubmission = async () => {
    verifyCalls++;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return { coinsEarned: 1, pointsEarned: 1, xpEarned: 1, feedbackForKid: '' };
  };
  const aiCheckBtn = document.querySelector('.ai-quest-check-btn');
  aiCompleteCalls = 0;
  aiCheckBtn.click();
  aiCheckBtn.click();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert(verifyCalls === 1 && aiCompleteCalls === 1, `Double-tapping an AI Spark Quest Done button completes it once (verify=${verifyCalls}, complete=${aiCompleteCalls})`);
  cloudFunctionsService.verifyChoreSubmission = origVerify;
}

// Guidance lives on the card: the Done buttons don't speak it (the reward's own Rex line would cut it off).
{
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/views/DashboardView.js', import.meta.url), 'utf8');
  const doneHandlers = ['.habit-check-btn', '.task-check-btn'].map((sel) => {
    const start = src.indexOf(`document.querySelectorAll('${sel}')`);
    const end = src.indexOf('document.querySelectorAll(', start + 1);
    return start >= 0 && end > start ? src.slice(start, end) : '';
  });
  assert(doneHandlers.every((h) => h && !h.includes('triggerQuestVoice')), 'Habit/Task Done buttons complete without speaking quest guidance');
  assert(!/quest-speaking-pill[^>]*aria-live/.test(src), 'Speaking pill is not a live region (the shared announcer is the only one)');
}

if (habitArBtns[0]) {
  habitArBtns[0].click();
  assert(navigateCalls.includes('ar_battle'), 'Clicking .habit-ar-launch-btn navigates to ar_battle');
}
navigateCalls = [];
if (taskArBtns[0]) {
  taskArBtns[0].click();
  assert(navigateCalls.includes('ar_battle'), 'Clicking .task-ar-launch-btn navigates to ar_battle');
}

console.log('\n--- 5. Standard Mode Contract Parity ---');

store.isEasyMode = () => false;
hero.age = 8;
const stdHtml = renderDashboardView();
document.body.setMockHtml(stdHtml);
attachDashboardListeners();

habitToggleCalls = 0;
taskToggleCalls = 0;
navigateCalls = [];

const stdHabitPrimaryBtn = document.querySelector('.habit-card-primary-btn');
const stdTaskCard = document.querySelector('.task-card-item');
const stdTaskPrimaryBtn = document.querySelector('.task-card-primary-btn');
stdHabitPrimaryBtn.click();
stdTaskPrimaryBtn.click();
assert(habitToggleCalls === 0 && taskToggleCalls === 0 && navigateCalls.length === 0, 'Standard Mode card body taps only play voice guidance without mutating or navigating');
assert(stdTaskCard.classList.contains('quest-card-speaking'), 'Standard Mode card body tap shows speaking highlight');

// Restore mocks
store.toggleHabitIsland = origToggleHabit;
store.toggleTaskForest = origToggleTask;
store.completeAiQuest = origCompleteAi;
store.navigate = origNavigate;
store.isEasyMode = origEasyMode;
chorePhotoProofModal.open = origPhotoOpen;
hero.age = origAge;

console.log(`\n=============================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);

if (failed > 0) {
  process.exit(1);
}
process.exit(0);
