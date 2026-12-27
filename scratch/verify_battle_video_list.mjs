// The brushing song list a parent keeps in the Parent Panel: links are read
// correctly, the list is cleaned on read, songs are picked at random without
// repeating the last one, and the battle and the panel both use the list.
import './setup_mock_env.js';
import assert from 'node:assert/strict';

const v = await import('../src/data/battleVideos.js');
const { store } = await import('../src/state/store.js');
const { battleMediaController } = await import('../src/services/battleMediaController.js');
const { renderDentalRoutinesSection } = await import('../src/views/SettingsTabPanel.js');
const { OTHER_PARENT_SETTING_KEYS } = await import('../src/data/parentSettingsSchema.js');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✅ PASS: ${name}`); passed++; } catch (err) { console.error(`  ❌ FAIL: ${name}\n     ${err.stack}`); failed++; }
}
const A = 'gdcn9KbNTQY';
const B = 'aaaaaaaaaaa';
const C = 'bbbbbbbbbbb';

await test('reads the video id from every common YouTube link', () => {
  for (const link of [
    `https://www.youtube.com/watch?v=${A}`, `https://youtu.be/${A}?si=xyz`, `youtu.be/${A}`, ` https://m.youtube.com/watch?app=desktop&v=${A}&t=5s `,
    `https://www.youtube.com/shorts/${A}`, `https://www.youtube.com/live/${A}`, `https://www.youtube.com/embed/${A}`, `https://music.youtube.com/watch?v=${A}&list=PL1`
  ]) assert.equal(v.parseYouTubeVideoId(link), A, link);
});

await test('refuses anything that is not a YouTube video link', () => {
  for (const link of [
    '', null, 'hello', A, 'https://example.com/watch?v=' + A, 'https://youtube.com.evil.example/watch?v=' + A, 'https://www.youtube.com/@DannyGo',
    'https://www.youtube.com/playlist?list=PL123', 'https://youtu.be/short', 'javascript:alert(1)', `https://www.youtube.com/watch?v=${A}"onload=x`
  ]) assert.equal(v.parseYouTubeVideoId(link), null, String(link));
});

await test('starter songs play until a parent saves a list; an empty list stays empty', () => {
  assert.deepEqual(v.resolveBattleVideos(undefined).map((x) => x.id), v.STARTER_BATTLE_VIDEOS.map((x) => x.id));
  assert.deepEqual(v.resolveBattleVideos([]), []);
});

await test('cleans a saved list: bad ids, repeats, long titles, too many', () => {
  const list = v.resolveBattleVideos([{ id: B, title: ' x '.padEnd(400, 'y') }, { id: B }, { id: '"><img>' }, null, { id: C }]);
  assert.deepEqual(list.map((x) => x.id), [B, C]);
  assert.ok(list[0].title.length <= 100);
  assert.equal(list[1].title, 'YouTube video');
  const many = Array.from({ length: 40 }, (_, i) => ({ id: String(i).padStart(11, '0'), title: 't' }));
  assert.equal(v.resolveBattleVideos(many).length, v.MAX_BATTLE_VIDEOS);
});

await test('picks every song at random and never the same one twice in a row', () => {
  let last = null;
  const counts = {};
  for (let i = 0; i < 3000; i++) {
    const id = v.pickBattleVideoId([A, B, C], last);
    assert.notEqual(id, last);
    counts[id] = (counts[id] || 0) + 1;
    last = id;
  }
  for (const id of [A, B, C]) assert.ok(counts[id] > 800, `${id}: ${counts[id]}`);
  assert.equal(v.pickBattleVideoId([A], A), A, 'a single song still plays');
  assert.equal(v.pickBattleVideoId([], A), null);
});

await test('YouTube answers become clear results', async () => {
  const answer = (status, body = {}) => async (url) => {
    assert.ok(url.startsWith('https://www.youtube.com/oembed?'));
    return { status, ok: status === 200, json: async () => body };
  };
  assert.deepEqual(await v.lookUpYouTubeVideo(A, { fetchFn: answer(200, { title: ' Song ' }) }), { status: 'ok', title: 'Song' });
  assert.equal((await v.lookUpYouTubeVideo(A, { fetchFn: answer(404) })).status, 'missing');
  assert.equal((await v.lookUpYouTubeVideo(A, { fetchFn: answer(401) })).status, 'blocked');
  assert.equal((await v.lookUpYouTubeVideo(A, { fetchFn: answer(500) })).status, 'unknown');
  assert.equal((await v.lookUpYouTubeVideo(A, { fetchFn: async () => { throw new Error('offline'); } })).status, 'unknown');
});

await test("the battle plays only the household's songs, and none when the list is empty", () => {
  const played = [];
  window.YT = { PlayerState: { PLAYING: 1, PAUSED: 2, ENDED: 0 }, Player: class { constructor(_id, cfg) { played.push(cfg); } destroy() {} stopVideo() {} } };
  for (let i = 0; i < 8; i++) {
    battleMediaController.mountPip({ videoIds: [B, C] });
    battleMediaController.teardown();
  }
  const ids = played.map((p) => p.videoId);
  assert.equal(ids.length, 8);
  ids.forEach((id, i) => { assert.ok([B, C].includes(id)); if (i) assert.notEqual(id, ids[i - 1]); });
  let fellBack = false;
  battleMediaController.mountPip({ videoIds: [], onFallback: () => { fellBack = true; } });
  assert.equal(fellBack, true);
  assert.equal(played.length, 8);
  battleMediaController.teardown();
});

await test('the Parent Panel shows the saved list safely', () => {
  assert.ok(OTHER_PARENT_SETTING_KEYS.includes('battleVideos'));
  store.updateParentSettings({ battleVideos: [{ id: B, title: '<img src=x onerror=alert(1)>' }] });
  const html = renderDentalRoutinesSection({ heroes: [], settings: store.state.parentSettings });
  assert.ok(html.includes(`data-battle-video-id="${B}"`));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('battle-video-starters-btn'));
  const empty = renderDentalRoutinesSection({ heroes: [], settings: { battleVideos: [] } });
  assert.ok(empty.includes('No songs on the list'));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
