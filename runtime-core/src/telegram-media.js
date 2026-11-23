const MEDIA_METHODS = Object.freeze({
  photo: { method: "sendPhoto", field: "photo", maxBytes: 10 * 1024 * 1024 },
  animation: { method: "sendAnimation", field: "animation", maxBytes: 50 * 1024 * 1024 },
  video: { method: "sendVideo", field: "video", maxBytes: 50 * 1024 * 1024 },
  sticker: { method: "sendSticker", field: "sticker", maxBytes: 512 * 1024 },
});

const finite = (value) => typeof value === "number" && Number.isFinite(value);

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
  if (!definition) throw new TypeError("mediaType must be photo, animation, video, or sticker");
  if (typeof media !== "string" || !media.trim()) {
    throw new TypeError("media must be a Telegram file_id, HTTP(S) URL, or transport file handle");
  }
  if (/^https?:/i.test(media) && !/^https?:\/\//i.test(media)) {
    throw new TypeError("Remote media must use a valid HTTP(S) URL");
  }
  if (caption !== undefined && mediaType === "sticker") {
    throw new TypeError("Telegram sendSticker does not accept a caption");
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

/**
 * Validate rendered media metadata against Gate E Telegram delivery constraints
 * before uploading via Bot API.
 */
export function validateTelegramMediaDescriptor({
  mediaType,
  sizeBytes,
  width,
  height,
  durationSeconds,
} = {}) {
  const errors = [];
  const definition = MEDIA_METHODS[mediaType];
  if (!definition) return ["Unsupported mediaType"];

  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    errors.push("sizeBytes must be a positive integer");
  } else if (sizeBytes > definition.maxBytes) {
    errors.push(`${mediaType} sizeBytes (${sizeBytes}) exceeds Bot API limit (${definition.maxBytes})`);
  }

  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    errors.push("width and height must be positive integers");
  } else if (mediaType === "photo" && width + height > 10000) {
    errors.push("photo width + height must not exceed 10000 pixels");
  } else if (mediaType === "sticker" && Math.max(width, height) > 512) {
    errors.push("static/video sticker dimensions must fit within 512x512 pixels");
  }

  if (mediaType === "animation" || mediaType === "video") {
    if (!finite(durationSeconds) || durationSeconds <= 0) {
      errors.push(`${mediaType} requires a positive finite durationSeconds`);
    }
  }
  return errors;
}

/**
 * Build a reaction request with automatic static PNG fallback (Gate E).
 * Uses `preferredMedia` when present and valid; otherwise falls back to `fallbackPhoto`.
 */
export function buildTelegramReactionWithFallback({
  chatId,
  preferredMediaType = "animation",
  preferredMedia,
  preferredDescriptor,
  fallbackPhoto,
  caption,
  parseMode,
}) {
  if (typeof fallbackPhoto !== "string" || !fallbackPhoto.trim()) {
    throw new TypeError("fallbackPhoto is required by Gate E so every reaction has a PNG fallback");
  }
  const preferredAvailable = typeof preferredMedia === "string" && preferredMedia.trim().length > 0;
  const descriptorErrors = preferredAvailable && preferredDescriptor
    ? validateTelegramMediaDescriptor({ mediaType: preferredMediaType, ...preferredDescriptor })
    : [];

  if (preferredAvailable && descriptorErrors.length === 0) {
    return {
      usedFallback: false,
      fallbackReasons: [],
      request: buildTelegramMediaRequest({
        chatId,
        mediaType: preferredMediaType,
        media: preferredMedia,
        caption,
        parseMode,
      }),
    };
  }

  const reasons = !preferredAvailable ? ["preferred media unavailable"] : descriptorErrors;
  return {
    usedFallback: true,
    fallbackReasons: reasons,
    request: buildTelegramMediaRequest({
      chatId,
      mediaType: "photo",
      media: fallbackPhoto,
      caption,
      parseMode,
    }),
  };
}

/**
 * Classify a Telegram Bot API error payload for safe host retry/rate-limit handling.
 */
export function classifyTelegramApiError(apiResponse) {
  const code = Number(apiResponse?.error_code ?? 0);
  const retryAfterSec = apiResponse?.parameters?.retry_after;
  if (code === 429) {
    return {
      kind: "rate_limited",
      retryable: true,
      retryAfterMs: finite(retryAfterSec) && retryAfterSec > 0 ? retryAfterSec * 1000 : 1000,
    };
  }
  if (code >= 500 && code < 600) {
    return { kind: "server_error", retryable: true, retryAfterMs: 1000 };
  }
  return { kind: "permanent_error", retryable: false, retryAfterMs: 0 };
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
