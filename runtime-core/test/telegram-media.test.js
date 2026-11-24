import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTelegramMediaRequest,
  buildTelegramExpressionRequests,
  validateTelegramMediaDescriptor,
  buildTelegramReactionWithFallback,
  classifyTelegramApiError,
} from "../src/telegram-media.js";

test("builds Bot API requests for static image, animation, video, and sticker", () => {
  assert.deepEqual(buildTelegramMediaRequest({ chatId: 42, mediaType: "photo", media: "file-id", caption: "Ai · smile" }), {
    method: "sendPhoto", payload: { chat_id: 42, photo: "file-id", caption: "Ai · smile" },
  });
  assert.equal(buildTelegramMediaRequest({ chatId: "@channel", mediaType: "animation", media: "https://cdn.example/a.gif" }).method, "sendAnimation");
  assert.equal(buildTelegramMediaRequest({ chatId: "42", mediaType: "video", media: "file-id" }).method, "sendVideo");
  assert.equal(buildTelegramMediaRequest({ chatId: 42, mediaType: "sticker", media: "sticker-id" }).method, "sendSticker");
});

test("validates identifiers, media, captions, and parse mode", () => {
  assert.throws(() => buildTelegramMediaRequest({ chatId: "", mediaType: "photo", media: "x" }), /chatId/);
  assert.throws(() => buildTelegramMediaRequest({ chatId: 1, mediaType: "document", media: "x" }), /mediaType/);
  assert.throws(() => buildTelegramMediaRequest({ chatId: 1, mediaType: "photo", media: "" }), /media must/);
  assert.throws(() => buildTelegramMediaRequest({ chatId: 1, mediaType: "photo", media: "x", caption: "x".repeat(1025) }), /1024/);
  assert.throws(() => buildTelegramMediaRequest({ chatId: 1, mediaType: "sticker", media: "x", caption: "nope" }), /sendSticker/);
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

test("validates Gate E media descriptors and falls back to static PNG when animation is unavailable or oversized", () => {
  assert.deepEqual(validateTelegramMediaDescriptor({
    mediaType: "animation",
    sizeBytes: 2 * 1024 * 1024,
    width: 720,
    height: 720,
    durationSeconds: 2.2,
  }), []);

  const primary = buildTelegramReactionWithFallback({
    chatId: 99,
    preferredMediaType: "animation",
    preferredMedia: "https://cdn.example/ai-laugh.mp4",
    preferredDescriptor: { sizeBytes: 1_500_000, width: 720, height: 720, durationSeconds: 2.8 },
    fallbackPhoto: "https://cdn.example/ai-laugh.png",
    caption: "Ai · laugh",
  });
  assert.equal(primary.usedFallback, false);
  assert.equal(primary.request.method, "sendAnimation");

  const fallbackOversized = buildTelegramReactionWithFallback({
    chatId: 99,
    preferredMediaType: "animation",
    preferredMedia: "https://cdn.example/huge.mp4",
    preferredDescriptor: { sizeBytes: 60 * 1024 * 1024, width: 720, height: 720, durationSeconds: 2.8 },
    fallbackPhoto: "https://cdn.example/ai-laugh.png",
    caption: "Ai · laugh",
  });
  assert.equal(fallbackOversized.usedFallback, true);
  assert.equal(fallbackOversized.request.method, "sendPhoto");
  assert.equal(fallbackOversized.request.payload.photo, "https://cdn.example/ai-laugh.png");
});

test("classifies Telegram Bot API rate limits and transient errors", () => {
  assert.deepEqual(classifyTelegramApiError({ error_code: 429, parameters: { retry_after: 4 } }), {
    kind: "rate_limited", retryable: true, retryAfterMs: 4000,
  });
  assert.deepEqual(classifyTelegramApiError({ error_code: 502 }), {
    kind: "server_error", retryable: true, retryAfterMs: 1000,
  });
  assert.deepEqual(classifyTelegramApiError({ error_code: 400 }), {
    kind: "permanent_error", retryable: false, retryAfterMs: 0,
  });
});
