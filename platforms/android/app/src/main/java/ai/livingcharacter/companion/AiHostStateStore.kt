package ai.livingcharacter.companion

import android.content.Context

/**
 * Stores non-sensitive character expression, idle toggle, and viewport transform
 * in app-private SharedPreferences so low-memory process recovery restores Ai's state.
 * Never persists tokens, microphone audio, or camera frames.
 */
class AiHostStateStore(context: Context) {
    private val prefs = context.getSharedPreferences("ai_companion_state", Context.MODE_PRIVATE)

    var expression: String
        get() = prefs.getString("expression", "neutral") ?: "neutral"
        set(value) = prefs.edit().putString("expression", value).apply()

    var idleEnabled: Boolean
        get() = prefs.getBoolean("idle_enabled", true)
        set(value) = prefs.edit().putBoolean("idle_enabled", value).apply()

    var viewportScale: Float
        get() = prefs.getFloat("viewport_scale", 1.0f)
        set(value) = prefs.edit().putFloat("viewport_scale", value).apply()

    var assetBundleVersion: String
        get() = prefs.getString("asset_version", "0.6.0") ?: "0.6.0"
        set(value) = prefs.edit().putString("asset_version", value).apply()
}
