/** The Android app as the servers know it. Everything here is public. */

export const ANDROID_PACKAGE = "com.littleheroes.app";

/**
 * SHA-256 fingerprints of the keys the app is signed with, as `keytool -list -v` prints them
 * ("AB:CD:..."). Only an app signed with one of these can use the site's passkeys and open its
 * links, so never add a debug key. While this is empty, no Android app is accepted.
 */
export const ANDROID_CERT_SHA256 = Object.freeze([]);

/** The oldest versionCode that still works. An older app asks for an update. */
export const MIN_ANDROID_VERSION_CODE = 1;
