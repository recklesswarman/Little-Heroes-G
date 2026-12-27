const { it } = require("node:test");
const assert = require("node:assert/strict");
const { isOwnAndroidOrigin } = require("../lib/passkeys");

const OURS = "14:6D:E9:83:C5:73:06:50:D8:EE:B9:95:2F:34:FC:64:16:A0:83:42:E6:1D:BE:A8:8A:04:96:B2:3F:CF:44:E5";
const OUR_ORIGIN = "android:apk-key-hash:FG3pg8VzBlDY7rmVLzT8ZBagg0LmHb6oigSWsj_PROU";

it("accepts only an Android app signed with one of our keys", () => {
  assert.equal(isOwnAndroidOrigin(OUR_ORIGIN, [OURS]), true);
  assert.equal(isOwnAndroidOrigin(OUR_ORIGIN, []), false);
  assert.equal(isOwnAndroidOrigin(OUR_ORIGIN, [OURS.replace("14:", "15:")]), false);
  assert.equal(isOwnAndroidOrigin(`${OUR_ORIGIN}=`, [OURS]), false);
  assert.equal(isOwnAndroidOrigin("android:apk-key-hash:", [OURS]), false);
});
