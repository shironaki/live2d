#!/usr/bin/env node
import { readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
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
    const exprRow3 = expressionNames.slice(8, 11).map((n) => ({ text: n, callback_data: `expr:${n}` }));
    const motionRow = motionIds.slice(0, 3).map((m) => ({ text: `▶ ${m}`, callback_data: `mot:${m}` }));
    const motionRow2 = motionIds.slice(3, 6).map((m) => ({ text: `▶ ${m}`, callback_data: `mot:${m}` }));

    const inline_keyboard = [exprRow1, exprRow2, exprRow3, motionRow, motionRow2].filter((r) => r.length > 0);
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

// Optional standalone polling runner when invoked directly with BOT_TOKEN.
// Works out-of-the-box WITHOUT needing any external CDN: if PUBLIC_MEDIA_BASE_URL
// is omitted, uploads local files from `artwork/renders/telegram/` via FormData
// and caches Telegram `file_id`s in memory for instant repeat sends!
const invokedMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
  }
})();

if (invokedMain) {
  const token = (process.env.BOT_TOKEN || "").trim();
  const apiOrigin = (process.env.TELEGRAM_API_ORIGIN || "https://api.telegram.org").replace(/\/+$/, "");
  const publicBase = process.env.PUBLIC_MEDIA_BASE_URL || "local://pack";
  const miniAppUrl = process.env.MINI_APP_URL || null;

  if (!token) {
    console.error(
      "Usage: BOT_TOKEN=<secret> [MINI_APP_URL=https://<host>] [PUBLIC_MEDIA_BASE_URL=https://<cdn>] node platforms/telegram/bot-service.mjs",
    );
    process.exit(2);
  }

  const botApiUrl = (method) => `${apiOrigin}/bot${token}/${method}`;
  const fileIdCache = new Map();

  const service = createAiTelegramBotService({
    publicMediaBaseUrl: publicBase,
    miniAppUrl,
    callTelegramApi: async (method, payload) => {
      const mediaField =
        method === "sendPhoto" ? "photo" : method === "sendAnimation" ? "animation" : null;
      const mediaRef = mediaField ? payload[mediaField] : null;

      if (mediaField && typeof mediaRef === "string" && mediaRef.startsWith("local://pack/")) {
        const relFile = mediaRef.slice("local://pack/".length);
        if (fileIdCache.has(relFile)) {
          const cachedPayload = { ...payload, [mediaField]: fileIdCache.get(relFile) };
          const res = await fetch(botApiUrl(method), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(cachedPayload),
          });
          const json = await res.json();
          console.log(`[AiBot] ${method} (${relFile}, cached file_id) -> ok=${Boolean(json?.ok)}`);
          return json;
        }

        const absPath = resolve(DEFAULT_PACK_DIR, relFile);
        const bytes = readFileSync(absPath);
        const mime = relFile.endsWith(".gif") ? "image/gif" : "image/png";
        const form = new FormData();
        for (const [k, v] of Object.entries(payload)) {
          if (k === mediaField || v === undefined) continue;
          form.append(k, typeof v === "object" ? JSON.stringify(v) : String(v));
        }
        form.append(mediaField, new Blob([bytes], { type: mime }), relFile.split("/").pop());

        const res = await fetch(botApiUrl(method), {
          method: "POST",
          body: form,
        });
        const json = await res.json();
        const returnedId =
          json?.result?.animation?.file_id ||
          json?.result?.document?.file_id ||
          json?.result?.photo?.at?.(-1)?.file_id;
        if (returnedId) fileIdCache.set(relFile, returnedId);
        console.log(
          `[AiBot] ${method} (${relFile}, uploaded ${Math.round(bytes.length / 1024)} KB) -> ok=${Boolean(json?.ok)}${json?.ok ? "" : ` (${json?.description || "error"})`}`,
        );
        return json;
      }

      const res = await fetch(botApiUrl(method), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      return res.json();
    },
  });

  // Verify token via getMe and clear any stale webhook so getUpdates never hits 409 Conflict
  const meRes = await fetch(botApiUrl("getMe")).then((r) => r.json());
  if (!meRes?.ok) {
    console.error(`[AiBot] Invalid BOT_TOKEN or Telegram API unreachable: ${meRes?.description || "auth failed"}`);
    process.exit(1);
  }
  await fetch(botApiUrl("deleteWebhook"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ drop_pending_updates: false }),
  }).catch(() => {});

  console.log(
    `[AiBot] Ready as @${meRes.result.username} — ${Object.keys(service.pack.manifest.expressions).length} expressions, ${Object.keys(service.pack.manifest.motions).length} animations (${publicBase === "local://pack" ? "direct local upload + file_id cache" : "CDN mode"}). Send /start in Telegram!`,
  );

  let offset = 0;
  while (true) {
    try {
      const res = await fetch(botApiUrl("getUpdates"), {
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
      } else if (data && data.ok === false) {
        console.error(`[AiBot] getUpdates warning: ${data.description || data.error_code}`);
        await new Promise((r) => setTimeout(r, 3000));
      }
    } catch (err) {
      console.error(`[AiBot] Network retry in 3s (${err.message})`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}
