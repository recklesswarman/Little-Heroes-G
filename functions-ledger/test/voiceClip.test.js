"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { aacSeconds, readVoice } = require("../lib/voiceClip");

/** AAC in ADTS frames: 16 kHz, one channel, silence. */
function makeAac(seconds, frameBytes = 180) {
  const frame = Buffer.alloc(frameBytes);
  frame.set([0xff, 0xf1, 0x60, 0x40 | (frameBytes >> 11), (frameBytes >> 3) & 0xff, ((frameBytes & 7) << 5) | 0x1f, 0xfc]);
  return Buffer.concat(Array.from({ length: Math.round((seconds * 16000) / 1024) }, () => frame));
}
const refused = (raw, words) => assert.throws(() => readVoice(raw), (err) => err.code === "invalid-argument" && words.test(err.message));

describe("a voice recording", () => {
  it("is as long as its frames say", () => {
    assert.ok(Math.abs(aacSeconds(makeAac(12)) - 12) < 0.1);
    assert.equal(readVoice(makeAac(12).toString("base64")).seconds, 12);
    assert.equal(readVoice(makeAac(0.3).toString("base64")).seconds, 1);
    assert.equal(readVoice(makeAac(30.5).toString("base64")).seconds, 30);
  });

  it("may be left out", () => {
    assert.equal(readVoice(undefined), null);
    assert.equal(readVoice(null), null);
  });

  it("is refused when it plays too long, however small it is", () => refused(makeAac(40, 20).toString("base64"), /30 seconds/));
  it("is refused when it is too large, however short it plays", () => refused(makeAac(29, 500).toString("base64"), /too large/));

  it("is refused when it isn't AAC from start to end", () => {
    refused(Buffer.from("ID3 not a recording").toString("base64"), /AAC/);
    refused(Buffer.concat([makeAac(2), Buffer.from("<script>")]).toString("base64"), /AAC/);
    refused(makeAac(2).subarray(0, -5).toString("base64"), /AAC/);
    for (const raw of ["", "not base64!", 5, {}, ["AAAA"]]) refused(raw, /base64/);
  });
});
