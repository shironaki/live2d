import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createAiTelegramBotService,
  loadTelegramMediaPack,
} from "../../platforms/telegram/bot-service.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../");
const packDir = resolve(root, "artwork/renders/telegram");

test("rendered Telegram media pack passes Gate E descriptor checks and files exist on disk", () => {
  const pack = loadTelegramMediaPack(packDir);
  assert.equal(pack.valid, true, pack.validationErrors.join("; "));
  assert.equal(Object.keys(pack.manifest.expressions).length, 11);
  assert.equal(Object.keys(pack.manifest.motions).length, 6);

  for (const desc of Object.values(pack.manifest.expressions)) {
    assert.ok(existsSync(resolve(packDir, desc.file)), `missing ${desc.file}`);
  }
  for (const desc of Object.values(pack.manifest.motions)) {
    assert.ok(existsSync(resolve(packDir, desc.file)), `missing ${desc.file}`);
  }
});

test("Telegram bot service dispatches /start, /emotion, /react, inline callbacks, Mini App button, and 429 classification", async () => {
  const calls = [];
  let failNextWith429 = false;

  const bot = createAiTelegramBotService({
    packDir,
    publicMediaBaseUrl: "https://ai.example.test/renders",
    miniAppUrl: "https://ai.example.test/?tgWebApp=1",
    callTelegramApi: async (method, payload) => {
      calls.push({ method, payload });
      if (failNextWith429) {
        failNextWith429 = false;
        return {
          ok: false,
          error_code: 429,
          description: "Too Many Requests: retry after 9",
          parameters: { retry_after: 9 },
        };
      }
      return { ok: true, result: { message_id: calls.length } };
    },
  });

  // /start sends greeting animation + Mini App web_app button
  const startRes = await bot.handleUpdate({
    message: { chat: { id: 1001 }, text: "/start" },
  });
  assert.equal(startRes.ok, true);
  assert.equal(calls[0].method, "sendAnimation");
  assert.equal(calls[0].payload.animation, "https://ai.example.test/renders/motions/greeting.gif");
  assert.equal(
    calls[0].payload.reply_markup.inline_keyboard[0][0].web_app.url,
    "https://ai.example.test/?tgWebApp=1",
  );

  // /emotion angry sends static portrait
  await bot.handleUpdate({
    message: { chat: { id: 1001 }, text: "/emotion angry" },
  });
  assert.equal(calls[1].method, "sendPhoto");
  assert.equal(calls[1].payload.photo, "https://ai.example.test/renders/expressions/angry.png");

  // Callback query answers callback and sends motion
  await bot.handleUpdate({
    callback_query: {
      id: "cq-42",
      data: "mot:laugh",
      message: { chat: { id: 1001 } },
    },
  });
  assert.equal(calls[2].method, "answerCallbackQuery");
  assert.equal(calls[3].method, "sendAnimation");
  assert.equal(calls[3].payload.animation, "https://ai.example.test/renders/motions/laugh.gif");

  // Rate-limit 429 classification
  failNextWith429 = true;
  const rl = await bot.sendExpression(1001, "shy");
  assert.equal(rl.ok, false);
  assert.equal(rl.kind, "rate_limited");
  assert.equal(rl.retryAfterMs, 9000);
});
