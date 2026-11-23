const MEDIA_METHODS = Object.freeze({
  photo: { method: "sendPhoto", field: "photo" },
  animation: { method: "sendAnimation", field: "animation" },
  video: { method: "sendVideo", field: "video" },
});

/**
 * Build a Telegram Bot API media request. The caller supplies the authenticated
 * transport and uploads/streams the actual rendered asset; this helper never
 * handles bot tokens or pretends to render Cubism output.
 */
export function buildTelegramMediaRequest({
  chatId, mediaType, media, caption, parseMode,
}) {
  if (!(typeof chatId === "string" && chatId.trim()) &&
      !(typeof chatId === "number" && Number.isSafeInteger(chatId))) {
    throw new TypeError("chatId must be a non-empty string or safe integer");
  }
  const definition = MEDIA_METHODS[mediaType];
  if (!definition) throw new TypeError("mediaType must be photo, animation, or video");
  if (typeof media !== "string" || !media.trim()) {
    throw new TypeError("media must be a Telegram file_id, HTTP(S) URL, or transport file handle");
  }
  if (/^https?:/i.test(media) && !/^https?:\/\//i.test(media)) {
    throw new TypeError("Remote media must use a valid HTTP(S) URL");
  }
  if (caption !== undefined && (typeof caption !== "string" || caption.length > 1024)) {
    throw new TypeError("caption must be a string of at most 1024 characters");
  }
  if (parseMode !== undefined && !["Markdown", "MarkdownV2", "HTML"].includes(parseMode)) {
    throw new TypeError("parseMode must be Markdown, MarkdownV2, or HTML");
  }
  const payload = { chat_id: chatId, [definition.field]: media };
  if (caption !== undefined) payload.caption = caption;
  if (parseMode !== undefined) payload.parse_mode = parseMode;
  return { method: definition.method, payload };
}

export function buildTelegramExpressionRequests({
  chatId, expressions, mediaByExpression, captionPrefix = "Ai",
}) {
  if (!Array.isArray(expressions) || expressions.length === 0) {
    throw new TypeError("expressions must be a non-empty array");
  }
  if (!mediaByExpression || typeof mediaByExpression !== "object" || Array.isArray(mediaByExpression)) {
    throw new TypeError("mediaByExpression must map expression IDs to rendered media references");
  }
  const seen = new Set();
  return expressions.map((expression) => {
    if (typeof expression !== "string" || !expression.trim() || seen.has(expression)) {
      throw new TypeError("expression IDs must be unique non-empty strings");
    }
    seen.add(expression);
    const media = mediaByExpression[expression];
    if (typeof media !== "string" || !media.trim()) {
      throw new TypeError(`Missing rendered media for expression: ${expression}`);
    }
    return buildTelegramMediaRequest({
      chatId, mediaType: "photo", media,
      caption: `${captionPrefix} · ${expression}`,
    });
  });
}
