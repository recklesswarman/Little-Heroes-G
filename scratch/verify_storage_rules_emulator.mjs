/**
 * scratch/verify_storage_rules_emulator.mjs
 *
 * Firebase Storage + Firestore rules emulator test suite using @firebase/rules-unit-testing.
 * Verifies:
 *   1. Household members (signed-in and anonymous) can get, create, update, and delete
 *      valid files under /households/{householdId}/** (chores, avatars, studio) and
 *      /bedtime/{householdId}/** (stories, audio, illustrations).
 *   2. Wildcard list operations are denied on /households/** and /bedtime/** even for members.
 *   3. MIME type and size constraints (e.g. rejecting image/svg+xml, text/html, 0-byte files)
 *      remain enforced on all client writes.
 *   4. Cross-tenant callers (another household's member, unrelated anonymous user, unrelated
 *      signed-in user, and unauthenticated user) are denied get, list, create, update, and
 *      delete across /households/, /bedtime/, and /heroes/.
 *   5. Legacy /heroes/{heroId}/** denies get, list, create, update, and delete for all callers.
 *   6. /public/** remains read-only and unknown prefixes are denied by default.
 *
 * Run inside:
 *   npx firebase-tools emulators:exec --only firestore,storage --project little-heroes-quest-8842 "node scratch/verify_storage_rules_emulator.mjs"
 */
import './_require_firestore_emulator.mjs'; // must stay first: refuses to run outside the emulator
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';
import { ref, uploadBytes, getBytes, listAll, deleteObject } from 'firebase/storage';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT_ID = 'little-heroes-quest-8842';
const [FS_HOST, FS_PORT_STR] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
const [ST_HOST, ST_PORT_STR] = (process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199').split(':');

const HOUSEHOLD_A = 'FAM_ALPHA';
const HOUSEHOLD_B = 'FAM_BETA';

const SAMPLE_IMAGE = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00]); // mock webp bytes
const SAMPLE_AUDIO = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00]); // mock mp3 bytes
const SAMPLE_JSON = new TextEncoder().encode(JSON.stringify({ id: 'story_1', title: 'Starlight Dragon' }));
const SAMPLE_SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const EMPTY_BYTES = new Uint8Array(0);

async function seedFixture(testEnv) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const st = ctx.storage();

    // Seed household membership docs in Firestore
    await setDoc(doc(db, 'households', HOUSEHOLD_A), { syncCode: HOUSEHOLD_A });
    await setDoc(doc(db, 'households', HOUSEHOLD_A, 'members', 'member_a'), { uid: 'member_a', role: 'parent' });
    await setDoc(doc(db, 'households', HOUSEHOLD_A, 'members', 'anon_member_a'), { uid: 'anon_member_a', role: 'device' });

    await setDoc(doc(db, 'households', HOUSEHOLD_B), { syncCode: HOUSEHOLD_B });
    await setDoc(doc(db, 'households', HOUSEHOLD_B, 'members', 'member_b'), { uid: 'member_b', role: 'parent' });

    // Seed existing Storage objects across all prefixes
    await uploadBytes(ref(st, `households/${HOUSEHOLD_A}/chores/chore_1.webp`), SAMPLE_IMAGE, { contentType: 'image/webp' });
    await uploadBytes(ref(st, `households/${HOUSEHOLD_A}/heroes/hero_1/avatar_1.webp`), SAMPLE_IMAGE, { contentType: 'image/webp' });
    await uploadBytes(ref(st, `households/${HOUSEHOLD_A}/studio/art_1.png`), SAMPLE_IMAGE, { contentType: 'image/png' });
    await uploadBytes(ref(st, `bedtime/${HOUSEHOLD_A}/stories/story_1.json`), SAMPLE_JSON, { contentType: 'application/json' });
    await uploadBytes(ref(st, `bedtime/${HOUSEHOLD_A}/audio/lullaby_1.mp3`), SAMPLE_AUDIO, { contentType: 'audio/mpeg' });
    await uploadBytes(ref(st, 'heroes/legacy_hero/avatar_old.webp'), SAMPLE_IMAGE, { contentType: 'image/webp' });
    await uploadBytes(ref(st, 'public/stickers/star.png'), SAMPLE_IMAGE, { contentType: 'image/png' });
  });
}

async function run() {
  console.log(`🧪 Running Storage security rules emulator tests (Firestore ${FS_HOST}:${FS_PORT_STR}, Storage ${ST_HOST}:${ST_PORT_STR})...`);

  const testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: FS_HOST,
      port: Number(FS_PORT_STR) || 8080,
      rules: fs.readFileSync(path.join(REPO_ROOT, 'firestore.rules'), 'utf8')
    },
    storage: {
      host: ST_HOST,
      port: Number(ST_PORT_STR) || 9199,
      rules: fs.readFileSync(path.join(REPO_ROOT, 'storage.rules'), 'utf8')
    }
  });

  try {
    await testEnv.clearFirestore();
    await testEnv.clearStorage();
    await seedFixture(testEnv);

    const memberA = testEnv.authenticatedContext('member_a', {
      email: 'parent@example.com',
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' }
    }).storage();
    const anonMemberA = testEnv.authenticatedContext('anon_member_a', {
      firebase: { sign_in_provider: 'anonymous' }
    }).storage();
    const memberB = testEnv.authenticatedContext('member_b', {
      email: 'other@example.com',
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' }
    }).storage();
    const outsiderSignedIn = testEnv.authenticatedContext('outsider_signed_in', {
      email: 'stranger@example.com',
      email_verified: true,
      firebase: { sign_in_provider: 'password' }
    }).storage();
    const outsiderAnon = testEnv.authenticatedContext('outsider_anon', {
      firebase: { sign_in_provider: 'anonymous' }
    }).storage();
    const unauth = testEnv.unauthenticatedContext().storage();

    // ------------------------------------------------------------------
    // 1. Household members ALLOWED: get, create, update, delete
    // ------------------------------------------------------------------
    for (const [label, st] of [['signed-in member', memberA], ['anonymous member', anonMemberA]]) {
      await assertSucceeds(getBytes(ref(st, `households/${HOUSEHOLD_A}/chores/chore_1.webp`)));
      await assertSucceeds(getBytes(ref(st, `households/${HOUSEHOLD_A}/heroes/hero_1/avatar_1.webp`)));
      await assertSucceeds(getBytes(ref(st, `households/${HOUSEHOLD_A}/studio/art_1.png`)));
      await assertSucceeds(getBytes(ref(st, `bedtime/${HOUSEHOLD_A}/stories/story_1.json`)));
      await assertSucceeds(getBytes(ref(st, `bedtime/${HOUSEHOLD_A}/audio/lullaby_1.mp3`)));

      const tempChore = ref(st, `households/${HOUSEHOLD_A}/chores/temp_${label.replace(/\s+/g, '_')}.webp`);
      const tempAvatar = ref(st, `households/${HOUSEHOLD_A}/heroes/hero_1/temp_${label.replace(/\s+/g, '_')}.webp`);
      const tempStory = ref(st, `bedtime/${HOUSEHOLD_A}/stories/temp_${label.replace(/\s+/g, '_')}.json`);
      const tempAudio = ref(st, `bedtime/${HOUSEHOLD_A}/audio/temp_${label.replace(/\s+/g, '_')}.mp3`);

      // create
      await assertSucceeds(uploadBytes(tempChore, SAMPLE_IMAGE, { contentType: 'image/webp' }));
      await assertSucceeds(uploadBytes(tempAvatar, SAMPLE_IMAGE, { contentType: 'image/webp' }));
      await assertSucceeds(uploadBytes(tempStory, SAMPLE_JSON, { contentType: 'application/json' }));
      await assertSucceeds(uploadBytes(tempAudio, SAMPLE_AUDIO, { contentType: 'audio/mpeg' }));

      // update (overwrite existing)
      await assertSucceeds(uploadBytes(tempChore, SAMPLE_IMAGE, { contentType: 'image/png' }));
      await assertSucceeds(uploadBytes(tempAvatar, SAMPLE_IMAGE, { contentType: 'image/jpeg' }));
      await assertSucceeds(uploadBytes(tempStory, SAMPLE_JSON, { contentType: 'application/json; charset=utf-8' }));

      // delete
      await assertSucceeds(deleteObject(tempChore));
      await assertSucceeds(deleteObject(tempAvatar));
      await assertSucceeds(deleteObject(tempStory));
      await assertSucceeds(deleteObject(tempAudio));
    }
    console.log('  ✅ PASS: Household members (signed-in & anonymous) can get, create, update, and delete under /households and /bedtime');

    // ------------------------------------------------------------------
    // 2. Wildcard list DENIED even for household members
    // ------------------------------------------------------------------
    for (const st of [memberA, anonMemberA]) {
      await assertFails(listAll(ref(st, `households/${HOUSEHOLD_A}`)));
      await assertFails(listAll(ref(st, `households/${HOUSEHOLD_A}/chores`)));
      await assertFails(listAll(ref(st, `bedtime/${HOUSEHOLD_A}`)));
      await assertFails(listAll(ref(st, `bedtime/${HOUSEHOLD_A}/stories`)));
    }
    console.log('  ✅ PASS: Wildcard list operations are denied even for household members');

    // ------------------------------------------------------------------
    // 3. MIME type and size validators preserved on member writes
    // ------------------------------------------------------------------
    await assertFails(uploadBytes(ref(memberA, `households/${HOUSEHOLD_A}/chores/xss.svg`), SAMPLE_SVG, { contentType: 'image/svg+xml' }));
    await assertFails(uploadBytes(ref(memberA, `households/${HOUSEHOLD_A}/chores/page.html`), SAMPLE_SVG, { contentType: 'text/html' }));
    await assertFails(uploadBytes(ref(memberA, `households/${HOUSEHOLD_A}/chores/empty.webp`), EMPTY_BYTES, { contentType: 'image/webp' }));
    await assertFails(uploadBytes(ref(memberA, `bedtime/${HOUSEHOLD_A}/stories/xss.svg`), SAMPLE_SVG, { contentType: 'image/svg+xml' }));
    await assertFails(uploadBytes(ref(memberA, `bedtime/${HOUSEHOLD_A}/stories/empty.json`), EMPTY_BYTES, { contentType: 'application/json' }));
    console.log('  ✅ PASS: MIME type and size validators remain enforced on /households and /bedtime writes');

    // ------------------------------------------------------------------
    // 4. Cross-tenant & unauthenticated DENIED across /households and /bedtime
    // ------------------------------------------------------------------
    const nonMembers = [
      ['other household member', memberB],
      ['unrelated signed-in user', outsiderSignedIn],
      ['unrelated anonymous user', outsiderAnon],
      ['unauthenticated caller', unauth]
    ];

    for (const [label, st] of nonMembers) {
      // /households/{HOUSEHOLD_A}/**
      await assertFails(getBytes(ref(st, `households/${HOUSEHOLD_A}/chores/chore_1.webp`)));
      await assertFails(getBytes(ref(st, `households/${HOUSEHOLD_A}/heroes/hero_1/avatar_1.webp`)));
      await assertFails(listAll(ref(st, `households/${HOUSEHOLD_A}`)));
      await assertFails(listAll(ref(st, `households/${HOUSEHOLD_A}/chores`)));
      await assertFails(uploadBytes(ref(st, `households/${HOUSEHOLD_A}/chores/evil_${label.replace(/\s+/g, '_')}.webp`), SAMPLE_IMAGE, { contentType: 'image/webp' }));
      await assertFails(uploadBytes(ref(st, `households/${HOUSEHOLD_A}/chores/chore_1.webp`), SAMPLE_IMAGE, { contentType: 'image/webp' }));
      await assertFails(uploadBytes(ref(st, `households/${HOUSEHOLD_A}/heroes/hero_1/avatar_1.webp`), SAMPLE_IMAGE, { contentType: 'image/webp' }));
      await assertFails(deleteObject(ref(st, `households/${HOUSEHOLD_A}/chores/chore_1.webp`)));
      await assertFails(deleteObject(ref(st, `households/${HOUSEHOLD_A}/heroes/hero_1/avatar_1.webp`)));

      // /bedtime/{HOUSEHOLD_A}/**
      await assertFails(getBytes(ref(st, `bedtime/${HOUSEHOLD_A}/stories/story_1.json`)));
      await assertFails(getBytes(ref(st, `bedtime/${HOUSEHOLD_A}/audio/lullaby_1.mp3`)));
      await assertFails(listAll(ref(st, `bedtime/${HOUSEHOLD_A}`)));
      await assertFails(listAll(ref(st, `bedtime/${HOUSEHOLD_A}/stories`)));
      await assertFails(uploadBytes(ref(st, `bedtime/${HOUSEHOLD_A}/stories/evil_${label.replace(/\s+/g, '_')}.json`), SAMPLE_JSON, { contentType: 'application/json' }));
      await assertFails(uploadBytes(ref(st, `bedtime/${HOUSEHOLD_A}/stories/story_1.json`), SAMPLE_JSON, { contentType: 'application/json' }));
      await assertFails(deleteObject(ref(st, `bedtime/${HOUSEHOLD_A}/stories/story_1.json`)));
    }
    console.log('  ✅ PASS: Cross-tenant and unauthenticated get, list, create, update, and delete are denied on /households and /bedtime');

    // ------------------------------------------------------------------
    // 5. Legacy /heroes/{heroId}/** LOCKED DOWN for all callers
    // ------------------------------------------------------------------
    for (const st of [memberA, anonMemberA, memberB, outsiderSignedIn, outsiderAnon, unauth]) {
      await assertFails(getBytes(ref(st, 'heroes/legacy_hero/avatar_old.webp')));
      await assertFails(listAll(ref(st, 'heroes/legacy_hero')));
      await assertFails(uploadBytes(ref(st, 'heroes/legacy_hero/new_avatar.webp'), SAMPLE_IMAGE, { contentType: 'image/webp' }));
      await assertFails(uploadBytes(ref(st, 'heroes/legacy_hero/avatar_old.webp'), SAMPLE_IMAGE, { contentType: 'image/webp' }));
      await assertFails(deleteObject(ref(st, 'heroes/legacy_hero/avatar_old.webp')));
    }
    console.log('  ✅ PASS: Legacy /heroes/{heroId}/** denies get, list, create, update, and delete for all callers');

    // ------------------------------------------------------------------
    // 6. /public/** read-only and default catch-all deny
    // ------------------------------------------------------------------
    await assertSucceeds(getBytes(ref(unauth, 'public/stickers/star.png')));
    await assertSucceeds(getBytes(ref(outsiderAnon, 'public/stickers/star.png')));
    await assertFails(uploadBytes(ref(memberA, 'public/stickers/evil.png'), SAMPLE_IMAGE, { contentType: 'image/png' }));
    await assertFails(deleteObject(ref(memberA, 'public/stickers/star.png')));

    await assertFails(uploadBytes(ref(memberA, 'unknown/file.webp'), SAMPLE_IMAGE, { contentType: 'image/webp' }));
    await assertFails(getBytes(ref(memberA, 'unknown/file.webp')));
    await assertFails(listAll(ref(memberA, 'unknown')));
    console.log('  ✅ PASS: /public/** remains read-only and unknown prefixes are denied');

    console.log('\n🎉 ALL STORAGE SECURITY RULES EMULATOR TESTS PASSED!\n');
  } finally {
    await testEnv.cleanup();
  }
}

run().catch((err) => {
  console.error('❌ Storage rules emulator test failed:', err);
  process.exit(1);
});
