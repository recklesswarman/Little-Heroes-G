// The Android app's download for parents (Parent Portal > Security & Access).
//
// The release workflow puts each signed build in private storage and then points latest.json at
// it. This repository is public, so a build is never attached to it. Only a signed-in member
// whose PIN is unlocked gets an answer here; the browser asks with its sign-in token, so no
// address exists that works for somebody else.
import { getAndroidReleaseBucket, getMemberCheckAdminAuth, getMemberCheckAdminDb } from './adminFirestore.js';
import { extractHouseholdCode, verifyHouseholdMemberRequest } from './householdMemberAuth.js';
import { logger } from './logger.js';
import { ANDROID_RELEASE_FOLDER, readRelease } from '../shared/androidRelease.js';

const isMissing = (err) => Number(err?.code) === 404;

export function createAndroidReleaseHandlers({
  env = process.env,
  now = () => Date.now(),
  getBucketImpl = getAndroidReleaseBucket,
  getAdminAuthImpl = getMemberCheckAdminAuth,
  getAdminDbImpl = getMemberCheckAdminDb,
  verifyIdTokenImpl = null
} = {}) {
  /** Answers the request itself and returns null, unless the parent may go on. */
  async function openRelease(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    const refuse = (status, error) => {
      res.status(status).json({ ok: false, error });
      return null;
    };
    const auth = await verifyHouseholdMemberRequest(req, extractHouseholdCode(req), {
      env, now, requireParentSession: true, getAdminAuthImpl, getAdminDbImpl, verifyIdTokenImpl,
      eventPrefix: 'android_release_auth', serviceName: 'Android download'
    });
    if (!auth.ok) return refuse(auth.status, auth.error);
    try {
      const bucket = await getBucketImpl(env);
      if (!bucket) return refuse(503, 'The download is unavailable on this server.');
      const [text] = await bucket.file(`${ANDROID_RELEASE_FOLDER}/latest.json`).download();
      const release = readRelease(JSON.parse(String(text)));
      if (!release) throw new Error('latest.json is not usable');
      return { bucket, release };
    } catch (err) {
      if (isMissing(err)) {
        res.json({ ok: true, release: null });
        return null;
      }
      logger.warn('[androidRelease] The build could not be read', { event: 'android_release_unreadable', error: String(err?.message || err).slice(0, 300) });
      return refuse(503, 'The download is unavailable right now.');
    }
  }

  return {
    async handleInfo(req, res) {
      const opened = await openRelease(req, res);
      if (!opened) return;
      const { versionCode, versionName, sizeBytes, sha256, builtAt, whatsNew } = opened.release;
      res.json({ ok: true, release: { versionCode, versionName, sizeBytes, sha256, builtAt, whatsNew } });
    },

    async handleFile(req, res) {
      const opened = await openRelease(req, res);
      if (!opened) return;
      const { bucket, release } = opened;
      const stream = bucket.file(`${ANDROID_RELEASE_FOLDER}/${release.file}`).createReadStream();
      // No Content-Length: Cloud Run refuses an answer over 32 MB unless it is sent in chunks.
      // The page checks the size and the fingerprint once it has everything.
      stream.once('data', (first) => {
        res.setHeader('Content-Type', 'application/vnd.android.package-archive');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.write(first);
        stream.pipe(res);
      });
      stream.once('end', () => {
        if (!res.headersSent) stream.destroy(new Error('the file is empty'));
      });
      stream.on('error', (err) => {
        logger.warn('[androidRelease] The build could not be sent', { event: 'android_release_send_failed', error: String(err?.message || err).slice(0, 300) });
        if (res.headersSent) res.destroy();
        else res.status(503).json({ ok: false, error: 'The download is unavailable right now.' });
      });
      res.on('close', () => stream.destroy());
    }
  };
}

export const androidRelease = createAndroidReleaseHandlers();
