import { ANDROID_CERT_SHA256, ANDROID_PACKAGE, MIN_ANDROID_VERSION_CODE } from '../shared/ledger/androidApp.js';

/** The Digital Asset Links statement that ties the app to this site: its links and its passkeys. */
export function buildAssetLinks(fingerprints = ANDROID_CERT_SHA256) {
  if (fingerprints.length === 0) return [];
  return [{
    relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
    target: {
      namespace: 'android_app',
      package_name: ANDROID_PACKAGE,
      sha256_cert_fingerprints: [...fingerprints]
    }
  }];
}

export function handleAssetLinks(req, res) {
  res.set('Cache-Control', 'public, no-cache');
  res.json(buildAssetLinks());
}

export function handleAndroidConfig(req, res) {
  res.set('Cache-Control', 'public, no-cache');
  res.json({ minVersionCode: MIN_ANDROID_VERSION_CODE });
}
