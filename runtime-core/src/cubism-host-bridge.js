import { applyParameterFrame } from "./parameter-frame-adapter.js";

/**
 * Wraps an externally supplied Live2D Cubism SDK model/renderer instance into
 * the repository's synchronous `applyParameterFrame` host contract without
 * bundling proprietary Cubism Core binaries.
 *
 * If rendering fails at runtime, triggers optional `onFallback(error)` so
 * Windows/Android/Web hosts cleanly switch to the approved static portrait.
 */
export function createCubismSdkHostAdapter({
  cubismModel,
  idResolver = null,
  drawFrame = null,
  fallbackPortraitSrc = "artwork/source/ai_reference.jpg",
  onFallback = null,
} = {}) {
  if (!cubismModel || typeof cubismModel !== "object") {
    throw new TypeError("cubismModel must be an object provided by the host Cubism SDK");
  }

  const hasDirectSet = typeof cubismModel.setParameterValueById === "function";
  const hasIndexSet =
    typeof cubismModel.getParameterIndex === "function" &&
    typeof cubismModel.setParameterValueByIndex === "function";

  if (!hasDirectSet && !hasIndexSet) {
    throw new TypeError(
      "cubismModel must expose setParameterValueById(id, value) or getParameterIndex(id)+setParameterValueByIndex(index, value)",
    );
  }
  if (typeof cubismModel.update !== "function" && typeof drawFrame !== "function") {
    throw new TypeError("cubismModel.update() or a custom drawFrame() callback is required");
  }
  if (typeof fallbackPortraitSrc !== "string" || fallbackPortraitSrc.trim().length === 0) {
    throw new TypeError("fallbackPortraitSrc must be a non-empty string path or URL");
  }

  let failed = false;
  let lastError = null;
  const indexCache = new Map();

  function triggerFallback(err) {
    failed = true;
    lastError = err instanceof Error ? err : new Error(String(err));
    if (typeof onFallback === "function") {
      onFallback({
        error: lastError,
        fallbackPortraitSrc,
      });
    }
  }

  const adapter = {
    setParameterValueById(id, value) {
      if (failed) return;
      try {
        const resolvedId = typeof idResolver === "function" ? idResolver(id) : id;
        if (hasDirectSet) {
          cubismModel.setParameterValueById(resolvedId, value);
        } else {
          let idx = indexCache.get(id);
          if (idx === undefined) {
            idx = cubismModel.getParameterIndex(resolvedId);
            indexCache.set(id, idx);
          }
          if (typeof idx === "number" && idx >= 0) {
            cubismModel.setParameterValueByIndex(idx, value);
          }
        }
      } catch (err) {
        triggerFallback(err);
      }
    },

    updateAndDraw() {
      if (failed) return;
      try {
        if (typeof cubismModel.update === "function") {
          cubismModel.update();
        }
        if (typeof drawFrame === "function") {
          drawFrame(cubismModel);
        } else if (typeof cubismModel.draw === "function") {
          cubismModel.draw();
        }
      } catch (err) {
        triggerFallback(err);
      }
    },

    pushFrame(frame, parameterDefinitions) {
      if (failed) {
        return {
          mode: "fallback-portrait",
          fallbackPortraitSrc,
          error: lastError?.message ?? "renderer unavailable",
        };
      }
      const res = applyParameterFrame(adapter, frame, parameterDefinitions);
      if (failed) {
        return {
          mode: "fallback-portrait",
          fallbackPortraitSrc,
          error: lastError?.message ?? "renderer failed",
        };
      }
      return { mode: "cubism-sdk", ...res };
    },

    getStatus: () => ({
      mode: failed ? "fallback-portrait" : "cubism-sdk",
      failed,
      fallbackPortraitSrc,
      error: lastError ? lastError.message : null,
    }),

    recover() {
      failed = false;
      lastError = null;
      indexCache.clear();
    },
  };

  return adapter;
}
