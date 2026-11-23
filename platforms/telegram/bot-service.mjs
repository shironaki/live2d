#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildTelegramMediaRequest,
  buildTelegramReactionWithFallback,
  classifyTelegramApiError,
  validateTelegramMediaDescriptor,
} from "../../runtime-core/src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const DEFAULT_PACK_DIR = resolve(REPO_ROOT, "artwork/renders/telegram");

export function loadTelegramMediaPack(packDir = DEFAULT_PACK_DIR) {
  const manifestPath = resolve(packDir, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const validationErrors = [];

  for (const [name, desc] of Object.entries(manifest.expressions || {})) {
    const errs = validateTelegramMediaDescriptor(desc);
    if (errs.length) validationErrors.push(`expression ${name}: ${errs.join("; ")}`);
  }
  for (const [id, desc] of Object.entries(manifest.motions || {})) {
    const errs = validateTelegramMediaDescriptor(desc);
    if (errs.length) validationErrors.push(`motion ${id}: ${errs.join("; ")}`);
  }

  return {
    packDir,
    manifest,
    valid: validationErrors.length === 0,
    validationErrors,
  };
}

/**
 * Transport-agnostic Telegram Bot service for Ai's rendered expressions,
 * animated reaction clips, and interactive Mini App launcher.
 * Never logs or persists bot tokens.
 */
export function createAiTelegramBotService({
  packDir = DEFAULT_PACK_DIR,
  publicMediaBaseUrl = "https://cdn.example.invalid/telegram",
  miniAppUrl = null,
  callTelegramApi,
}) {
  if (typeof callTelegramApi !== "function") {
    throw new TypeError("callTelegramApi(method, payload) must be provided by the host");
  }
  const baseUrl = publicMediaBaseUrl.replace(/\/+$/, "");
  const pack = loadTelegramMediaPack(packDir);
  if (!pack.valid) {
    throw new Error(`Invalid Telegram media pack:\n- ${pack.validationErrors.join("\n- ")}`);
  }

  const expressionNames = Object.keys(pack.manifest.expressions);
  const motionIds = Object.keys(pack.manifest.motions);

  function mediaUrl(relFile) {
    return `${baseUrl}/${relFile.replace(/^\/+/, "")}`;
  }

  function buildMainKeyboard() {
    const exprRow1 = expressionNames.slice(0, 4).map((n) => ({ text: n, callback_data: `expr:${n}` }));
    const exprRow2 = expressionNames.slice(4, 8).map((n) => ({ text: n, callback_data: `expr:${n}` }));
    const motionRow = motionIds.slice(0, 3).map((m) => ({ text: `▶ ${m}`, callback_data: `mot:${m}` }));
    const motionRow2 = motionIds.slice(3, 6).map((m) => ({ text: `▶ ${m}`, callback_data: `mot:${m}` }));

    const inline_keyboard = [exprRow1, exprRow2, motionRow, motionRow2];
    if (typeof miniAppUrl === "string" && /^https:\/\//i.test(miniAppUrl)) {
      inline_keyboard.unshift([
        {
          text: "✨ Open Interactive Ai Live2D Studio",
          web_app: { url: miniAppUrl },
        },
      ]);
    }
    return { inline_keyboard };
  }

  async function dispatchSafe(method, payload) {
    const response = await callTelegramApi(method, payload);
    if (response && response.ok === false) {
      const classified = classifyTelegramApiError(response);
      return { ok: false, ...classified };
    }
    return { ok: true, result: response?.result ?? response };
  }

  async function sendExpression(chatId, name) {
    if (!Object.hasOwn(pack.manifest.expressions, name)) {
      return dispatchSafe("sendMessage", {
        chat_id: chatId,
        text: `Unknown expression "${name}". Available: ${expressionNames.join(", ")}`,
      });
    }
    const entry = pack.manifest.expressions[name];
    const req = buildTelegramMediaRequest({
      chatId,
      mediaType: "photo",
      media: mediaUrl(entry.file),
      caption: `Ai — ${name}`,
    });
    return dispatchSafe(req.method, {
      ...req.payload,
      reply_markup: buildMainKeyboard(),
    });
  }

  async function sendMotionReaction(chatId, motionId) {
    if (!Object.hasOwn(pack.manifest.motions, motionId)) {
      return dispatchSafe("sendMessage", {
        chat_id: chatId,
        text: `Unknown reaction "${motionId}". Available: ${motionIds.join(", ")}`,
      });
    }
    const motionEntry = pack.manifest.motions[motionId];
    const fallbackExpr = motionEntry.fallbackExpression || "neutral";
    const fallbackEntry =
      pack.manifest.expressions[fallbackExpr] || pack.manifest.expressions.neutral;

    const resolved = buildTelegramReactionWithFallback({
      chatId,
      preferredMediaType: "animation",
      preferredMedia: mediaUrl(motionEntry.file),
      preferredDescriptor: motionEntry,
      fallbackPhoto: mediaUrl(fallbackEntry.file),
      caption: `Ai — ${motionId}`,
    });
    return dispatchSafe(resolved.request.method, {
      ...resolved.request.payload,
      reply_markup: buildMainKeyboard(),
    });
  }

  async function handleUpdate(update) {
    if (!update || typeof update !== "object") return null;

    if (update.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message?.chat?.id;
      const data = String(cq.data || "");
      await dispatchSafe("answerCallbackQuery", { callback_query_id: cq.id });
      if (!chatId) return null;
      if (data.startsWith("expr:")) return sendExpression(chatId, data.slice(5));
      if (data.startsWith("mot:")) return sendMotionReaction(chatId, data.slice(4));
      return null;
    }

    const msg = update.message;
    if (!msg || !msg.chat?.id || typeof msg.text !== "string") return null;
    const chatId = msg.chat.id;
    const text = msg.text.trim();

    if (text === "/start" || text === "/help") {
      return sendMotionReaction(chatId, "greeting");
    }
    if (text === "/expressions") {
      return dispatchSafe("sendMessage", {
        chat_id: chatId,
        text: `Ai expressions (${expressionNames.length}): ${expressionNames.join(", ")}\nMotions (${motionIds.length}): ${motionIds.join(", ")}`,
        reply_markup: buildMainKeyboard(),
      });
    }
    if (text.startsWith("/emotion ")) {
      return sendExpression(chatId, text.slice("/emotion ".length).trim().toLowerCase());
    }
    if (text.startsWith("/react ")) {
      return sendMotionReaction(chatId, text.slice("/react ".length).trim().toLowerCase());
    }

    return sendExpression(chatId, "smile");
  }

  return {
    pack,
    sendExpression,
    sendMotionReaction,
    handleUpdate,
  };
}

// Optional standalone polling runner when invoked directly with BOT_TOKEN
if (import.meta.url === `file://${process.argv[1]}`) {
  const token = process.env.BOT_TOKEN;
  const publicBase = process.env.PUBLIC_MEDIA_BASE_URL;
  const miniAppUrl = process.env.MINI_APP_URL || null;

  if (!token || !publicBase) {
    console.error(
      "Usage: BOT_TOKEN=<secret> PUBLIC_MEDIA_BASE_URL=https://<host>/renders [MINI_APP_URL=https://<host>] node platforms/telegram/bot-service.mjs",
    );
    process.exit(2);
  }

  const service = createAiTelegramBotService({
    publicMediaBaseUrl: publicBase,
    miniAppUrl,
    callTelegramApi: async (method, payload) => {
      const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      return res.json();
    },
  });

  console.log(
    `Ai Telegram Bot polling started (${ Object.keys(service.pack.manifest.expressions).length } expressions, ${ Object.keys(service.pack.manifest.motions).length } animations ready).`,
  );

  let offset = 0;
  while (true) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offset, timeout: 25 }),
      });
      const data = await res.json();
      if (data.ok && Array.isArray(data.result)) {
        for (const upd of data.result) {
          offset = upd.update_id + 1;
          await service.handleUpdate(upd);
        }
      }
    } catch {
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}
