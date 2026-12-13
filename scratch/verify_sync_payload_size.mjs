// Regression test: the household sync stays under Firestore's 1 MiB document limit.
//  - the bedtime story being read (activeBedtimeStory, ~700 KB picture per act) is never pushed
//  - a copy an older build left in stateSnapshot is deleted from the cloud and never read back
//  - the last-resort trim removes inline pictures from anywhere in the payload
//  - story pictures are only re-saved as JPEG when that is possible (unchanged otherwise)
import './setup_mock_env.js';
import { makeFS, makeDevice, makeRunner, sleep, LAT } from './parent_panel_device_harness.mjs';
import { stripInlineImagesDeep, RETIRED_SNAPSHOT_KEYS } from '../src/services/firestoreSyncService.js';
import { compressStoryPicture } from '../src/services/bedtimeIllustrationService.js';

const { check, expect, finish } = makeRunner('🖼️ --- Verifying the household sync payload stays small --- 🖼️');

const ONE_MIB = 1024 * 1024;
const bigPicture = (n = 700_000) => `data:image/png;base64,${'A'.repeat(n)}`;
const illustratedStory = (acts = 4) => ({
  id: 'story_test',
  title: "Test Hero's Adventure",
  completed: false,
  acts: Array.from({ length: acts }, (_, i) => ({
    actNumber: i + 1,
    chapterText: `Chapter ${i + 1} text`,
    imageUrl: bigPicture(),
    imageUrlB: bigPicture()
  }))
});
const docBytes = (d) => JSON.stringify(d || {}).length;

await check('stripInlineImagesDeep drops big inline pictures anywhere, keeps small icons and sentinels', async () => {
  const sentinel = { __op: 'delete' };
  const payload = {
    a: { b: [{ img: bigPicture(10_000), name: 'x' }], icon: 'data:image/svg+xml;utf8,<svg/>' },
    c: bigPicture(10_000),
    d: sentinel,
    e: 'https://example.com/pic.png'
  };
  const removed = stripInlineImagesDeep(payload);
  expect(removed === 2, `removed=${removed}`);
  expect(!('img' in payload.a.b[0]) && payload.a.b[0].name === 'x', 'nested picture not removed');
  expect(!('c' in payload), 'top-level picture not removed');
  expect(payload.a.icon.startsWith('data:image/svg'), 'small icon removed');
  expect(payload.d === sentinel && payload.e.startsWith('https://'), 'sentinel or URL touched');
});

await check('activeBedtimeStory is retired from the cloud snapshot', async () => {
  expect(RETIRED_SNAPSHOT_KEYS.includes('activeBedtimeStory'), JSON.stringify(RETIRED_SNAPSHOT_KEYS));
});

await check('a 4-act illustrated story in progress: the push stays far under 1 MiB and the old cloud copy is deleted', async () => {
  const FS = makeFS(LAT);
  // What an older build left behind in the household document.
  FS.docs['households/HERO-TEST'] = { stateSnapshot: { activeBedtimeStory: illustratedStory(1) } };
  const K = makeDevice(FS);
  await sleep(LAT * 8);
  const story = illustratedStory(4);
  K.store.state.activeBedtimeStory = story;
  K.store.saveState(true);
  await sleep(LAT * 12);
  const cloud = FS.docs['households/HERO-TEST'];
  expect(cloud && cloud.stateSnapshot, 'nothing was pushed');
  expect(!('activeBedtimeStory' in cloud.stateSnapshot), 'activeBedtimeStory is still in the cloud snapshot');
  expect(docBytes(cloud) < 300_000, `household doc is ${docBytes(cloud)} chars`);
  const local = K.store.getState().activeBedtimeStory;
  expect(local && local.acts.length === 4 && local.acts[3].imageUrl.length > 700_000, 'this device lost its own story pictures');
});

await check('another device never takes a story copy an older build pushed', async () => {
  const FS = makeFS(LAT);
  const K = makeDevice(FS); K.store.saveState(true); await sleep(LAT * 8);
  const P = makeDevice(FS); await sleep(LAT * 8);
  const story = illustratedStory(1);
  P.store.state.activeBedtimeStory = story;
  // An older build on a third device writes its in-progress story into the snapshot.
  await FS.write('households/HERO-TEST', { stateSnapshot: { activeBedtimeStory: { id: 'other', acts: [] } }, lastWriterSessionId: 'old-build' }, true, false);
  await sleep(LAT * 6);
  expect(P.store.getState().activeBedtimeStory?.id === 'story_test', `story replaced: ${P.store.getState().activeBedtimeStory?.id}`);
});

await check('the last-resort trim removes inline pictures from any synced field so the write never fails', async () => {
  const FS = makeFS(LAT);
  const K = makeDevice(FS); await sleep(LAT * 8);
  K.store.state.petSanctuary = { ...(K.store.state.petSanctuary || {}), photo: bigPicture(900_000) };
  K.store.saveState(true);
  await sleep(LAT * 12);
  const cloud = FS.docs['households/HERO-TEST'];
  expect(cloud && docBytes(cloud) < ONE_MIB, `household doc is ${docBytes(cloud)} chars`);
  expect(!cloud.petSanctuary?.photo, 'the inline picture was pushed');
});

await check('compressStoryPicture leaves anything it cannot compress unchanged', async () => {
  const small = `data:image/png;base64,${'A'.repeat(5000)}`;
  expect(await compressStoryPicture(small) === small, 'small picture changed');
  expect(await compressStoryPicture('https://example.com/a.png') === 'https://example.com/a.png', 'URL changed');
  expect(await compressStoryPicture('') === '', 'empty changed');
  const big = bigPicture();
  // No real canvas under Node: the picture comes back as it was.
  expect(await compressStoryPicture(big) === big, 'big picture changed without a canvas');
});

finish('sync payload size');
