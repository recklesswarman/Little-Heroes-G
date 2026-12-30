/**
 * verify_parent_analytics_and_assistant.mjs
 * End-to-end verification suite for Parent & Developmental Analytics Dashboard,
 * Apache ECharts visualization options, and embedded AI Data Assistant.
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('🚀 Running Parent Analytics & AI Assistant Verification Suite...\n');

let passed = 0;
let failed = 0;

function test(description, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${description}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${description}`);
    console.error(`     Error: ${err.message}`);
    failed++;
  }
}

async function testAsync(description, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${description}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${description}`);
    console.error(`     Error: ${err.message}`);
    failed++;
  }
}

async function runAsyncTests() {
  // Test 1: Package.json and ECharts dependency
  test('ECharts dependency is installed in package.json', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
    assert(pkg.dependencies.echarts, 'echarts must be in package.json dependencies');
  });

  // Test 2: PWA Service Worker (vite-plugin-pwa) and Build Version configuration
  test('vite.config.js configures vite-plugin-pwa and index.html stamps APP_BUILD_VERSION', () => {
    const viteConfig = fs.readFileSync(path.join(rootDir, 'vite.config.js'), 'utf8');
    const indexContent = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

    assert(viteConfig.includes('VitePWA('), 'vite.config.js must configure VitePWA');
    assert(indexContent.includes('APP_BUILD_VERSION'), 'APP_BUILD_VERSION must be present in index.html');
  });

  // Test 3: ParentAnalyticsCharts modular imports & options
  const {
    aggregateMetrics,
    getRoutineConsistencyOption,
    getScreenTimeBalanceOption,
    loadEcharts,
    renderAnalyticsChartsSection
  } = await import('../src/components/ParentAnalyticsCharts.js');

  const { store } = await import('../src/state/store.js');

  test('loadEcharts registers AriaComponent without static ECharts imports', () => {
    const src = fs.readFileSync(path.join(rootDir, 'src/components/ParentAnalyticsCharts.js'), 'utf8');
    const setupSrc = fs.readFileSync(path.join(rootDir, 'src/components/echartsSetup.js'), 'utf8');
    assert(!/^import [^;]*from 'echarts/m.test(src), 'ParentAnalyticsCharts.js must not statically import echarts');
    assert(src.includes("import('./echartsSetup.js')"), 'ParentAnalyticsCharts.js must dynamically import ./echartsSetup.js');
    assert(setupSrc.includes('AriaComponent'), 'echartsSetup.js must register AriaComponent');
    assert.strictEqual(typeof loadEcharts, 'function', 'loadEcharts must be exported');
  });

  test('renderAnalyticsChartsSection returns structured DOM with kid pills, timeframe toggle, and chart containers', () => {
    const html = renderAnalyticsChartsSection('all', '7d');
    assert(html.includes('id="chart-routine-consistency"'), 'Must contain routine consistency chart container');
    assert(html.includes('id="chart-screentime-balance"'), 'Must contain screen time balance chart container');
    assert(html.includes('id="insights-shared-filter-bar"'), 'Must contain shared insights filter bar container');
    assert(html.includes('id="analytics-kid-pill-bar" role="group" aria-label="Filter insights by child"'), 'Kid pill bar must expose role="group" and aria-label');
    assert(html.includes('id="analytics-timeframe-bar" role="group" aria-label="Filter insights by timeframe"'), 'Timeframe bar must expose role="group" and aria-label');
    assert(html.includes('data-analytics-kid="all" aria-pressed="true"'), 'All Children button must expose aria-pressed="true" when selected');
    assert(html.includes('All Children ('), 'All Children button must use the shared All Children label');
    assert(html.includes('data-analytics-timeframe="7d" aria-pressed="true"'), '7d timeframe button must expose aria-pressed="true" when selected');
    assert(html.includes('data-analytics-timeframe="30d" aria-pressed="false"'), '30d timeframe button must expose aria-pressed="false" when unselected');
    assert(html.includes('Last 7 Days'), '7d timeframe button must use the shared Last 7 Days label');
    assert(html.includes('Last 30 Days'), '30d timeframe button must use the shared Last 30 Days label');
  });

  test('renderAnalyticsChartsSection outputs ARIA region landmarks, img roles, and 7-day/30-day daily data tables', () => {
    const html7d = renderAnalyticsChartsSection('all', '7d');
    assert(html7d.includes('role="region" aria-labelledby="analytics-routine-heading"'), 'Routine card must be a labeled region');
    assert(html7d.includes('role="region" aria-labelledby="analytics-screentime-heading"'), 'Screen time card must be a labeled region');
    assert(html7d.includes('id="analytics-routine-heading"'), 'Routine heading must have matching id');
    assert(html7d.includes('id="analytics-screentime-heading"'), 'Screen time heading must have matching id');
    assert(html7d.includes('id="chart-routine-consistency" class="w-full h-72 sm:h-84" role="img"'), 'Routine chart container must have role="img"');
    assert(html7d.includes('aria-describedby="routine-data-table-summary"'), 'Routine chart must reference its data table summary');
    assert(html7d.includes('id="chart-screentime-balance" class="w-full h-72 sm:h-84" role="img"'), 'Screen time chart container must have role="img"');
    assert(html7d.includes('aria-describedby="screentime-data-table-summary"'), 'Screen time chart must reference its data table summary');
    assert(html7d.includes('<details class="group" data-analytics-table="routine">'), 'Routine card must include native <details> disclosure');
    assert(html7d.includes('<details class="group" data-analytics-table="screentime">'), 'Screen time card must include native <details> disclosure');
    assert(html7d.includes('View daily data table'), 'Disclosure summary must label the daily data table');
    assert(html7d.includes('<caption class="sr-only">'), 'Tables must include accessible captions');
    assert(html7d.includes('<th scope="col"'), 'Tables must include scope="col" column headers');

    const routineRows7d = html7d.match(/id="routine-daily-data-table"[\s\S]*?<tbody[^>]*>([\s\S]*?)<\/tbody>/)?.[1]?.match(/<tr\b/g) || [];
    const screenRows7d = html7d.match(/id="screentime-daily-data-table"[\s\S]*?<tbody[^>]*>([\s\S]*?)<\/tbody>/)?.[1]?.match(/<tr\b/g) || [];
    assert.strictEqual(routineRows7d.length, 7, `7-day routine table must render 7 rows (got ${routineRows7d.length})`);
    assert.strictEqual(screenRows7d.length, 7, `7-day screen time table must render 7 rows (got ${screenRows7d.length})`);

    const html30d = renderAnalyticsChartsSection('all', '30d');
    const routineRows30d = html30d.match(/id="routine-daily-data-table"[\s\S]*?<tbody[^>]*>([\s\S]*?)<\/tbody>/)?.[1]?.match(/<tr\b/g) || [];
    const screenRows30d = html30d.match(/id="screentime-daily-data-table"[\s\S]*?<tbody[^>]*>([\s\S]*?)<\/tbody>/)?.[1]?.match(/<tr\b/g) || [];
    assert.strictEqual(routineRows30d.length, 30, `30-day routine table must render 30 rows (got ${routineRows30d.length})`);
    assert.strictEqual(screenRows30d.length, 30, `30-day screen time table must render 30 rows (got ${screenRows30d.length})`);
  });

  test('both chart options enable ECharts ARIA with dynamic data-driven descriptions', () => {
    const metrics7d = aggregateMetrics('all', '7d');
    const routine7d = getRoutineConsistencyOption(metrics7d.routine);
    assert.strictEqual(routine7d.aria?.enabled, true, 'Routine option must set aria.enabled = true');
    assert.strictEqual(routine7d.aria?.label?.enabled, true, 'Routine option must set aria.label.enabled = true');
    assert(typeof routine7d.aria?.label?.description === 'string' && routine7d.aria.label.description.includes('7-day'), 'Routine ARIA description must include 7-day timeframe');
    assert(routine7d.aria.label.description.includes('Average daily completion rate:'), 'Routine ARIA description must include average completion rate');
    assert(routine7d.aria.label.description.includes('Active streak:'), 'Routine ARIA description must include active streak');
    assert(routine7d.aria.label.description.includes('Milestones reached:'), 'Routine ARIA description must include milestones');

    const screen7d = getScreenTimeBalanceOption(metrics7d.screenTime);
    assert.strictEqual(screen7d.aria?.enabled, true, 'Screen time option must set aria.enabled = true');
    assert.strictEqual(screen7d.aria?.label?.enabled, true, 'Screen time option must set aria.label.enabled = true');
    assert(typeof screen7d.aria?.label?.description === 'string' && screen7d.aria.label.description.includes('7-day'), 'Screen time ARIA description must include 7-day timeframe');
    assert(screen7d.aria.label.description.includes(`Daily cap: ${metrics7d.screenTime.dailyCap}m`), 'Screen time ARIA description must include daily cap');

    const capWarningOpt = getScreenTimeBalanceOption({
      dates: ['Mon 1/1', 'Tue 1/2'],
      earnedMinutes: [40, 50],
      redeemedMinutes: [60, 20],
      netBalance: [-20, 30],
      dailyCap: 60,
      is30d: false
    });
    assert(capWarningOpt.aria.label.description.includes('Daily cap warning: 1 day reached or exceeded the 60m cap (Mon 1/1)'), 'Screen time ARIA description must report daily cap warnings');

    const metrics30d = aggregateMetrics('all', '30d');
    const routine30d = getRoutineConsistencyOption(metrics30d.routine);
    const screen30d = getScreenTimeBalanceOption(metrics30d.screenTime);
    assert(routine30d.aria.label.description.includes('30-day'), '30-day routine ARIA description must reflect 30-day timeframe');
    assert(screen30d.aria.label.description.includes('30-day'), '30-day screen time ARIA description must reflect 30-day timeframe');
  });

  test('aggregateMetrics generates correct 7-day metrics for household aggregate', () => {
    const metrics = aggregateMetrics('all', '7d');
    assert(metrics.routine, 'Must return routine metrics');
    assert(metrics.screenTime, 'Must return screenTime metrics');
    assert.strictEqual(metrics.routine.dates.length, 7, '7-day timeframe must yield exactly 7 dates');
    assert.strictEqual(metrics.routine.completionRates.length, 7, 'Must have 7 completion rate data points');
    assert.strictEqual(metrics.routine.streaks.length, 7, 'Must have 7 streak data points');
    assert.strictEqual(metrics.screenTime.earnedMinutes.length, 7, 'Must have 7 earned minutes data points');
    assert.strictEqual(metrics.screenTime.redeemedMinutes.length, 7, 'Must have 7 redeemed minutes data points');
    assert.strictEqual(metrics.screenTime.netBalance.length, 7, 'Must have 7 net balance data points');
    assert(typeof metrics.screenTime.dailyCap === 'number', 'Daily cap must be a number');
  });

  test('aggregateMetrics shows only what is recorded', () => {
    const { heroes, taskCompletionLogs } = store.state;
    const daysAgo = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return d.toISOString(); };
    try {
      store.state.heroes = [{ id: 'h1', name: 'Juniper', streak: 2, screenTimeRate: 2, screenTimeUsedToday: 0 }];
      store.state.taskCompletionLogs = [
        { heroId: 'h1', status: 'approved', pointsAwarded: 20, completedAt: daysAgo(0) },
        { heroId: 'h1', status: 'approved', pointsAwarded: 10, completedAt: daysAgo(3) }
      ];
      const { routine, screenTime } = aggregateMetrics('h1', '7d');
      assert.deepStrictEqual(routine.completionRates, [null, null, null, 25, 0, 0, 25], 'Empty before the first record, 0% on a recorded day without tasks');
      assert.deepStrictEqual(routine.streaks, [null, null, null, null, null, 1, 2]);
      assert.deepStrictEqual(screenTime.earnedMinutes, [null, null, null, 20, 0, 0, 40]);
      assert.deepStrictEqual(screenTime.redeemedMinutes, [null, null, null, null, null, null, 0], 'No used minutes are made up, also not for today');
      const html = renderAnalyticsChartsSection('h1', '7d');
      assert(html.includes('Not recorded') && !html.includes('null') && !html.includes('NaN'));
    } finally {
      Object.assign(store.state, { heroes, taskCompletionLogs });
    }
  });

  test('aggregateMetrics generates correct 30-day metrics with dataZoom enabled', () => {
    const metrics = aggregateMetrics('all', '30d');
    assert.strictEqual(metrics.routine.dates.length, 30, '30-day timeframe must yield exactly 30 dates');
    assert.strictEqual(metrics.routine.is30d, true, 'is30d flag must be true');

    const routineOption = getRoutineConsistencyOption(metrics.routine);
    assert(Array.isArray(routineOption.dataZoom), '30-day routine option must include dataZoom components');

    const screenTimeOption = getScreenTimeBalanceOption(metrics.screenTime);
    assert(Array.isArray(screenTimeOption.dataZoom), '30-day screen time option must include dataZoom components');
  });

  test('getRoutineConsistencyOption configures dual Y-axis, milestone pins, and high-contrast dark theme', () => {
    const metrics = aggregateMetrics('all', '7d');
    const option = getRoutineConsistencyOption(metrics.routine);

    assert.strictEqual(option.yAxis.length, 2, 'Must have dual Y-axis');
    assert.strictEqual(option.yAxis[0].max, 100, 'Left Y-axis max must be 100%');
    assert.strictEqual(option.series.length, 2, 'Must have 2 series (Bar completion + Line streak)');
    assert.strictEqual(option.series[0].type, 'bar', 'Series 0 must be bar chart');
    assert.strictEqual(option.series[1].type, 'line', 'Series 1 must be line chart');
    assert(option.series[1].markPoint, 'Streak series must include markPoint for milestones');
    assert(typeof option.tooltip.formatter === 'function', 'Tooltip must define custom formatter function');
  });

  test('getScreenTimeBalanceOption configures grouped bars, net balance curve, and daily cap markLine', () => {
    const metrics = aggregateMetrics('all', '7d');
    const option = getScreenTimeBalanceOption(metrics.screenTime);

    assert.strictEqual(option.series.length, 3, 'Must have 3 series (Earned, Redeemed, Net Curve)');
    assert.strictEqual(option.series[0].name, 'Earned Responsibility (min)');
    assert.strictEqual(option.series[1].name, 'Screen Time Redeemed (min)');
    assert.strictEqual(option.series[2].name, 'Net Balance (min)');
    assert(option.series[0].markLine, 'Earned bar must have markLine for daily screen limit cap');
  });

  // Test 4: AI Data Assistant grounded context & streaming
  const {
    buildGroundedHouseholdContext,
    parseHabitDeepLinks,
    streamChatWithData
  } = await import('../src/services/aiDataAssistantService.js');

  test('buildGroundedHouseholdContext extracts grounded metrics, streaks, and isolated kid profiles', () => {
    const context = buildGroundedHouseholdContext('all');
    assert(context.selectedScope, 'Must contain selectedScope');
    assert(Array.isArray(context.heroes), 'heroes must be an array');
    assert(context.heroes.length > 0, 'Must have at least one hero profile');
    assert(typeof context.metrics.approvalRatePercentage === 'number', 'Must compute approvalRatePercentage');
    assert(Array.isArray(context.recentLogs), 'recentLogs must be an array');
    assert(Array.isArray(context.pendingApprovals), 'pendingApprovals must be an array');

    // Test specific kid isolation
    const firstHeroId = context.heroes[0].id;
    const singleKidContext = buildGroundedHouseholdContext(firstHeroId);
    assert.strictEqual(singleKidContext.heroes.length, 1, 'Single kid scope must isolate to exactly one hero');
    assert.strictEqual(singleKidContext.heroes[0].id, firstHeroId, 'Hero ID must match');
  });

  test('parseHabitDeepLinks converts [Label](type:id) tokens into interactive button elements', () => {
    const input = 'Great work on [Morning Toothbrush](habit:brush_teeth_am) and [Toy Cleanup](log:compl_123)! Check [Pending Chore](approval:app_456) or go to [Screen Bank](nav:screentime).';
    const parsed = parseHabitDeepLinks(input);

    assert(parsed.includes('class="habit-deep-link-btn'), 'Must generate habit-deep-link-btn class');
    assert(parsed.includes('data-deep-link-type="habit"'), 'Must encode habit deep-link type');
    assert(parsed.includes('data-deep-link-id="brush_teeth_am"'), 'Must encode habit ID');
    assert(parsed.includes('data-deep-link-type="log"'), 'Must encode log deep-link type');
    assert(parsed.includes('data-deep-link-id="compl_123"'), 'Must encode log ID');
    assert(parsed.includes('data-deep-link-type="approval"'), 'Must encode approval deep-link type');
    assert(parsed.includes('data-deep-link-id="app_456"'), 'Must encode approval ID');
    assert(parsed.includes('data-deep-link-type="nav"'), 'Must encode nav deep-link type');
    assert(parsed.includes('data-deep-link-id="screentime"'), 'Must encode nav target');
  });

  await testAsync('streamChatWithData produces streaming chunks grounded in household state', async () => {
    let chunkCount = 0;
    let accumulated = '';
    let completedText = '';

    await streamChatWithData({
      userQuery: 'How is the routine streak and screen time balance looking?',
      selectedKidId: 'all',
      onChunk: (acc, chunk) => {
        chunkCount++;
        accumulated = acc;
      },
      onComplete: (fullText) => {
        completedText = fullText;
      }
    });

    assert(chunkCount > 1, `Must stream multiple progressive chunks (got ${chunkCount})`);
    assert(completedText.length > 20, 'Completed response must be substantive');
    assert.strictEqual(accumulated, completedText, 'Final accumulated text must match completedText');
    assert(completedText.includes('streak') || completedText.includes('Screen') || completedText.includes('habit'),
      'Response must be grounded in habits/streaks/screen time');
  });

  test('buildGroundedHouseholdContext returns sanitized hero personalization fields, legacy defaults, and household avoidTopics', () => {
    const origGetState = store.getState;
    const origGetStoryControls = store.getStoryControls;
    const origGetCompanionRules = store.getCompanionRules;
    try {
      store.getState = () => ({
        heroes: [
          {
            id: 'hero_personalized',
            name: 'Maya',
            role: 'Explorer',
            streak: 4,
            points: 30,
            coins: 20,
            readingLevel: 'independent',
            gameDifficulty: 'hard',
            interests: ['Dinosaurs', 'Space<script>alert(1)</script>', '  Robots  '],
            focusHabits: ['brushing_teeth', 'INVALID SLUG!!', 'bedtime_rest'],
            activePetId: 'pet_ember_dragon'
          },
          {
            id: 'hero_legacy',
            name: 'Sam',
            role: 'Helper',
            streak: 2
          }
        ],
        parentSettings: { focusAreas: [] },
        taskCompletionLogs: [],
        pendingApprovals: [],
        taskLedgerLogs: []
      });
      store.getStoryControls = () => ({ avoidTopics: ['Spiders', '  scary clowns\n'] });
      store.getCompanionRules = () => ({ restrictedTopics: ['spiders', 'Thunderstorms'] });

      const ctx = buildGroundedHouseholdContext('all');
      assert.strictEqual(ctx.heroes.length, 2, 'Should include both heroes');
      assert.deepStrictEqual(ctx.avoidTopics, ['spiders', 'scary clowns', 'thunderstorms'],
        'avoidTopics must merge, clean, and dedupe Story Controls and Rex restricted topics');

      const maya = ctx.heroes.find(h => h.id === 'hero_personalized');
      assert.strictEqual(maya.readingLevel, 'independent', 'Should preserve valid readingLevel');
      assert.strictEqual(maya.gameDifficulty, 'hard', 'Should preserve valid gameDifficulty');
      assert.deepStrictEqual(maya.interests, ['Dinosaurs', 'Spacescriptalert1script', 'Robots'],
        'Should sanitize interest tags and strip injection characters');
      assert.deepStrictEqual(maya.focusHabits, ['brushing_teeth', 'bedtime_rest'],
        'Should drop malformed focus habit slugs');
      assert.strictEqual(maya.activePetId, 'pet_ember_dragon', 'Should preserve valid activePetId');

      const sam = ctx.heroes.find(h => h.id === 'hero_legacy');
      assert.strictEqual(sam.readingLevel, 'early', 'Legacy hero should default readingLevel to early');
      assert.strictEqual(sam.gameDifficulty, 'medium', 'Legacy hero should default gameDifficulty to medium');
      assert.deepStrictEqual(sam.interests, [], 'Legacy hero should default interests to []');
      assert.deepStrictEqual(sam.focusHabits, [], 'Legacy hero should default focusHabits to []');
      assert.strictEqual(sam.activePetId, null, 'Legacy hero should default activePetId to null');
    } finally {
      store.getState = origGetState;
      store.getStoryControls = origGetStoryControls;
      store.getCompanionRules = origGetCompanionRules;
    }
  });

  await testAsync('streamChatWithData Tier 2 payload includes hero personalization, avoidTopics, and safety instructions', async () => {
    const origGetState = store.getState;
    const origGetStoryControls = store.getStoryControls;
    const origGetCompanionRules = store.getCompanionRules;
    const origFetch = globalThis.fetch;
    let capturedUrl = null;
    let capturedBody = null;
    let completedText = '';

    try {
      store.getState = () => ({
        heroes: [
          {
            id: 'hero_tier2',
            name: 'Leo',
            role: 'Builder',
            streak: 5,
            points: 50,
            coins: 25,
            readingLevel: 'pre_reader',
            gameDifficulty: 'easy',
            interests: ['Trains', 'Ocean'],
            focusHabits: ['cleaning_toys', 'drinking_water'],
            activePetId: 'pet_rex'
          }
        ],
        parentSettings: {},
        taskCompletionLogs: [],
        pendingApprovals: [],
        taskLedgerLogs: []
      });
      store.getStoryControls = () => ({ avoidTopics: ['monsters'] });
      store.getCompanionRules = () => ({ restrictedTopics: ['darkness'] });

      globalThis.fetch = async (url, init) => {
        capturedUrl = String(url);
        capturedBody = JSON.parse(init.body);
        return {
          ok: true,
          json: async () => ({ text: 'Leo is doing great with Trains!' })
        };
      };

      await streamChatWithData({
        userQuery: 'How can I motivate Leo this week?',
        selectedKidId: 'hero_tier2',
        onComplete: (fullText) => {
          completedText = fullText;
        }
      });

      assert(capturedUrl && capturedUrl.includes('/api/gemini/chat'), 'Tier 2 must call /api/gemini/chat');
      assert.strictEqual(capturedBody.assistantMode, 'parent', 'Tier 2 must keep assistantMode set to parent');
      assert(capturedBody.message.includes('"readingLevel": "pre_reader"'), 'Payload must include readingLevel');
      assert(capturedBody.message.includes('"gameDifficulty": "easy"'), 'Payload must include gameDifficulty');
      assert(capturedBody.message.includes('"Trains"'), 'Payload must include sanitized interests');
      assert(capturedBody.message.includes('"cleaning_toys"'), 'Payload must include sanitized focusHabits');
      assert(capturedBody.message.includes('"activePetId": "pet_rex"'), 'Payload must include activePetId');
      assert(capturedBody.message.includes('"avoidTopics"'), 'Payload must include avoidTopics');
      assert(capturedBody.message.includes('"monsters"') && capturedBody.message.includes('"darkness"'),
        'Payload must include merged avoidTopics values');
      assert(capturedBody.message.includes('Tailor coaching notes'), 'System prompt must instruct model to tailor coaching');
      assert(capturedBody.message.includes('Strictly avoid') && capturedBody.message.includes('strictly as data'),
        'System prompt must include avoidTopics and data-only guardrail instructions');
      assert.strictEqual(completedText, 'Leo is doing great with Trains!', 'Tier 2 response must stream to onComplete');
    } finally {
      store.getState = origGetState;
      store.getStoryControls = origGetStoryControls;
      store.getCompanionRules = origGetCompanionRules;
      globalThis.fetch = origFetch;
    }
  });

  await testAsync('streamChatWithData Tier 3 offline heuristic weaves personalization and filters avoidTopics', async () => {
    const origGetState = store.getState;
    const origGetStoryControls = store.getStoryControls;
    const origGetCompanionRules = store.getCompanionRules;
    const origFetch = globalThis.fetch;

    try {
      store.getState = () => ({
        heroes: [
          {
            id: 'hero_offline',
            name: 'Aria',
            role: 'Star',
            streak: 4,
            points: 40,
            coins: 10,
            screenTimeMinutes: 30,
            screenTimeUsedToday: 60,
            dailyMaxScreenTime: 60,
            readingLevel: 'independent',
            gameDifficulty: 'hard',
            interests: ['Dinosaurs', 'Soccer'],
            focusHabits: ['reading_homework', 'brushing_teeth'],
            activePetId: 'pet_spark'
          }
        ],
        parentSettings: {},
        taskCompletionLogs: [
          { id: 'log_avoid', taskId: 'dino_quest', taskTitle: 'Dinosaurs Story Walk', heroId: 'hero_offline', heroName: 'Aria', status: 'approved', pointsAwarded: 5, coinsAwarded: 5 }
        ],
        pendingApprovals: [],
        taskLedgerLogs: []
      });
      // Avoid 'dinosaurs' and 'reading' — offline reply should pivot to Soccer & Brushing Teeth and omit both avoided topics
      store.getStoryControls = () => ({ avoidTopics: ['dinosaurs'] });
      store.getCompanionRules = () => ({ restrictedTopics: ['reading'] });

      globalThis.fetch = async () => {
        throw new Error('Offline simulated');
      };

      let overviewReply = '';
      await streamChatWithData({
        userQuery: 'Give me coaching tips for Aria',
        selectedKidId: 'hero_offline',
        onComplete: (fullText) => {
          overviewReply = fullText;
        }
      });

      assert(overviewReply.includes('Brushing Teeth'), 'Offline reply should weave safe focusHabits');
      assert(overviewReply.includes('Soccer'), 'Offline reply should weave safe interests');
      assert(!overviewReply.toLowerCase().includes('dinosaur'), 'Offline reply must filter avoided interest and log title');
      assert(!overviewReply.toLowerCase().includes('reading'), 'Offline reply must filter avoided reading habit and phrasing');

      // Screen-limit branch should also avoid 'dinosaurs' and 'reading' and suggest safe interest
      let screenReply = '';
      await streamChatWithData({
        userQuery: 'Check screen time balance',
        selectedKidId: 'hero_offline',
        onComplete: (fullText) => {
          screenReply = fullText;
        }
      });
      assert(screenReply.includes('Soccer'), 'Screen-limit fallback should suggest safe interest activity');
      assert(!screenReply.toLowerCase().includes('dinosaur'), 'Screen-limit fallback must not mention avoided interest');
      assert(!screenReply.toLowerCase().includes('reading'), 'Screen-limit fallback must not suggest avoided reading activity');

      // When reading is NOT avoided, readingLevel should appear in personalized coaching
      store.getStoryControls = () => ({ avoidTopics: [] });
      store.getCompanionRules = () => ({ restrictedTopics: [] });
      let fullReply = '';
      await streamChatWithData({
        userQuery: 'How is the routine streak looking?',
        selectedKidId: 'hero_offline',
        onComplete: (fullText) => {
          fullReply = fullText;
        }
      });
      assert(fullReply.includes('Independent'), 'Offline streak reply should include formatted readingLevel when safe');
      assert(fullReply.includes('Reading Time'), 'Offline streak reply should include formatted focusHabits when safe');
      assert(fullReply.includes('Dinosaurs'), 'Offline streak reply should include interests when safe');
    } finally {
      store.getState = origGetState;
      store.getStoryControls = origGetStoryControls;
      store.getCompanionRules = origGetCompanionRules;
      globalThis.fetch = origFetch;
    }
  });

  // Test 5: ParentPortalView integration verification
  await testAsync('ParentPortalView exports renderParentPortalView and separates Progress Overview charts from AI Coaching & Reports chat', async () => {
    const { renderParentPortalView, setActiveAdminTab } = await import('../src/views/ParentPortalView.js');
    setActiveAdminTab('analytics');
    const overviewHtml = renderParentPortalView();

    assert(overviewHtml.includes('Progress Overview'), 'Must contain Progress Overview header');
    assert(overviewHtml.includes('id="chart-routine-consistency"'), 'Must contain Chart 1 container');
    assert(overviewHtml.includes('id="chart-screentime-balance"'), 'Must contain Chart 2 container');
    assert(!overviewHtml.includes('id="parent-data-chat-panel"'), 'Progress Overview must not embed AI Data Assistant panel');

    setActiveAdminTab('reports');
    const reportsHtml = renderParentPortalView();
    assert(reportsHtml.includes('id="parent-data-chat-panel"'), 'AI Coaching & Reports must contain Embedded AI Data Assistant panel');
    assert(reportsHtml.includes('id="chat-streaming-bubble"'), 'AI Coaching & Reports must contain active streaming container');
    assert(reportsHtml.includes('id="analytics-chat-form"'), 'AI Coaching & Reports must contain chat input form');
    assert(reportsHtml.includes('analytics-query-chip'), 'AI Coaching & Reports must contain quick query suggestion chips');
  });

  console.log('\n=============================================');
  console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('=============================================\n');

  process.exit(failed > 0 ? 1 : 0);
}

runAsyncTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
