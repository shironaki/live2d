# Telegram media delivery adapter

Telegram chats cannot host a continuously interactive Cubism canvas. The supported delivery model is to render Ai in a Cubism-capable host, then send a still portrait, short animation, or video through the Telegram Bot API. For live interaction, link to a separate companion app/webview.

## Helper API
- `buildTelegramMediaRequest({ chatId, mediaType, media, caption, parseMode })`
- `buildTelegramExpressionRequests({ chatId, expressions, mediaByExpression, captionPrefix })`

The helper returns the Bot API method and payload. It does not call Telegram, upload files, store bot tokens, or render Live2D. The caller must provide an authenticated transport and actual rendered media (Telegram file_id, HTTP(S) URL, or a transport-specific file handle).

## Example
```js
const request = buildTelegramMediaRequest({
  chatId: "@ai_channel",
  mediaType: "animation",
  media: "https://cdn.example/ai-greeting.mp4",
  caption: "Ai says hello"
});
// hostTelegramBotApi(request.method, request.payload)
```

Use `photo` for PNG/JPEG portraits, `animation` for GIF-style reactions, and `video` for MP4 clips. Respect Telegram's current file size, duration, and media constraints in the host uploader. Never send the flattened art concept as if it were a rigged animation.
