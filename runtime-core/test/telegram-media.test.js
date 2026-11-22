import test from "node:test";
import assert from "node:assert/strict";
import { buildTelegramMediaRequest, buildTelegramExpressionRequests } from "../src/telegram-media.js";

test("builds Bot API requests for static image, animation, and video", () => {
  assert.deepEqual(buildTelegramMediaRequest({ chatId: 42, mediaType: "photo", media: "file-id", caption: "Ai · smile" }), {
    method: "sendPhoto", payload: { chat_id: 42, photo: "file-id", caption: "Ai · smile" },
  });
  assert.equal(buildTelegramMediaRequest({ chatId: "@channel", mediaType: "animation", media: "https://cdn.example/a.gif" }).method, "sendAnimation");
  assert.equal(buildTelegramMediaRequest({ chatId: "42", mediaType: "video", media: "file-id" }).method, "sendVideo");
});
test("validates identifiers, media, captions, and parse mode", () => {
  assert.throws(() => buildTelegramMediaRequest({ chatId: "", mediaType: "photo", media: "x" }), /chatId/);
  assert.throws(() => buildTelegramMediaRequest({ chatId: 1, mediaType: "document", media: "x" }), /mediaType/);
  assert.throws(() => buildTelegramMediaRequest({ chatId: 1, mediaType: "photo", media: "" }), /media must/);
  assert.throws(() => buildTelegramMediaRequest({ chatId: 1, mediaType: "photo", media: "x", caption: "x".repeat(1025) }), /1024/);
  assert.throws(() => buildTelegramMediaRequest({ chatId: 1, mediaType: "photo", media: "x", parseMode: "XML" }), /parseMode/);
});
test("builds expression portrait batch from actual rendered references", () => {
  const batch = buildTelegramExpressionRequests({
    chatId: 77, expressions: ["neutral", "smile"],
    mediaByExpression: { neutral: "neutral.png", smile: "smile.png" },
  });
  assert.equal(batch.length, 2);
  assert.equal(batch[1].payload.caption, "Ai · smile");
  assert.throws(() => buildTelegramExpressionRequests({
    chatId: 77, expressions: ["neutral", "smile"], mediaByExpression: { neutral: "neutral.png" },
  }), /Missing rendered media/);
});
