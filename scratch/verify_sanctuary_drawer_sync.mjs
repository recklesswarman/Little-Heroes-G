// A sanctuary panel belongs to this screen: a cloud snapshot must never reopen a closed one.
import assert from 'node:assert/strict';
import './setup_mock_env.js';
import { store } from '../src/state/store.js';

store.init?.();
const open = () => store.state.selectedHero?.petSanctuary?.activeDrawer ?? null;
// Records written by older builds still say the panel is open.
const cloudSnapshot = () => ({
  heroes: store.state.heroes.map((hero) => ({
    ...JSON.parse(JSON.stringify(hero)),
    petSanctuary: { ...JSON.parse(JSON.stringify(hero.petSanctuary || {})), activeDrawer: 'expedition' }
  }))
});

store.getPetSanctuaryState();
await store.hydrateFromCloud(cloudSnapshot());
assert.equal(open(), null, 'a stale cloud value must not open a panel');

store.openSanctuaryDrawer('feed');
await store.hydrateFromCloud(cloudSnapshot());
assert.equal(open(), 'feed', 'a sync must keep the panel the child has open');

store.closeSanctuaryDrawer();
await store.hydrateFromCloud(cloudSnapshot());
assert.equal(open(), null, 'a closed panel must stay closed after a sync');

console.log('PASS: cloud snapshots leave sanctuary panels alone');
process.exit(0);
