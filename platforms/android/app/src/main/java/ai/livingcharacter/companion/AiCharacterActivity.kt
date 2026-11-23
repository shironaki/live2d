package ai.livingcharacter.companion

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.graphics.Color
import android.opengl.GLSurfaceView
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import java.io.File

/**
 * Android companion host implementing docs/ANDROID_WINDOWS_HOST.md:
 * - Cutout & rotation-safe viewport
 * - Lifecycle-aware pause/resume throttling & immediate mic release on backgrounding
 * - On-demand RECORD_AUDIO permission only when Mic Lip-Sync is tapped
 * - App-private model storage (`filesDir/model/`) versioned independently of APK code
 * - Automatic static portrait fallback (`ai_reference.jpg`) if rendering fails
 */
class AiCharacterActivity : AppCompatActivity() {

    private lateinit var stateStore: AiHostStateStore
    private lateinit var rigWebView: WebView
    private lateinit var fallbackImageView: ImageView
    private var glCubismSurface: GLSurfaceView? = null
    private var audioCapture: AiAudioEnvelopeCapture? = null
    private var micActive = false

    companion object {
        private const val REQ_RECORD_AUDIO = 4101
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.parseColor("#CC0D0812")

        stateStore = AiHostStateStore(this)
        savedInstanceState?.getString("expression")?.let { stateStore.expression = it }

        // Ensure app-private model storage directory exists (`filesDir/model/`)
        val privateModelDir = File(filesDir, "model").apply { mkdirs() }

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#0D0812"))
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/private/", WebViewAssetLoader.InternalStoragePathHandler(this, privateModelDir))
            .build()

        rigWebView = WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    return assetLoader.shouldInterceptRequest(request.url)
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?
                ) {
                    if (request?.isForMainFrame == true) {
                        activateStaticPortraitFallback(privateModelDir)
                    }
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    applyExpression(stateStore.expression)
                }
            }
        }

        fallbackImageView = ImageView(this).apply {
            visibility = View.GONE
            scaleType = ImageView.ScaleType.FIT_CENTER
        }

        val controlsBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(24, 16, 24, 36)
        }

        listOf("neutral", "smile", "curious", "laugh", "shy").forEach { expr ->
            val btn = Button(this).apply {
                text = expr
                setOnClickListener { applyExpression(expr) }
            }
            controlsBar.addView(btn)
        }

        val btnMic = Button(this).apply {
            text = "Mic"
            setOnClickListener { toggleMicLipSync(this) }
        }
        controlsBar.addView(btnMic)

        root.addView(
            rigWebView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        root.addView(
            fallbackImageView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        root.addView(
            controlsBar,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM
            )
        )

        setContentView(root)

        audioCapture = AiAudioEnvelopeCapture { env ->
            runOnUiThread {
                rigWebView.evaluateJavascript(
                    "const s=document.getElementById('mouth-slider');if(s){s.value='$env';s.dispatchEvent(new Event('input'));}",
                    null
                )
            }
        }

        // 1. App-private versioned bundle (`filesDir/model/preview/index.html`),
        // 2. Bundled APK offline assets (`assets/ai_studio/preview/index.html`),
        // 3. Optional remote studio URL.
        val offlineEntry = File(privateModelDir, "preview/index.html")
        val hasBundledAssets = try {
            assets.list("ai_studio/preview")?.contains("index.html") == true
        } catch (_: Exception) {
            false
        }
        when {
            offlineEntry.isFile -> rigWebView.loadUrl("https://appassets.androidplatform.net/private/preview/index.html?tgWebApp=1")
            hasBundledAssets -> rigWebView.loadUrl("https://appassets.androidplatform.net/assets/ai_studio/preview/index.html?tgWebApp=1")
            else -> {
                val studioUrl = intent?.getStringExtra("studio_url") ?: "http://10.0.2.2:4173/?tgWebApp=1"
                rigWebView.loadUrl(studioUrl)
            }
        }
    }

    private fun applyExpression(expr: String) {
        stateStore.expression = expr
        rigWebView.evaluateJavascript(
            "document.querySelectorAll('#expression-chips button').forEach(b=>{if(b.textContent==='$expr')b.click();});",
            null
        )
    }

    private fun activateStaticPortraitFallback(privateModelDir: File) {
        rigWebView.visibility = View.GONE
        fallbackImageView.visibility = View.VISIBLE
        val localPortrait = File(privateModelDir, "ai_reference.jpg")
        if (localPortrait.isFile) {
            fallbackImageView.setImageBitmap(BitmapFactory.decodeFile(localPortrait.absolutePath))
        }
    }

    private fun toggleMicLipSync(button: Button) {
        if (micActive) {
            audioCapture?.stop()
            micActive = false
            button.text = "Mic"
            return
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            ActivityCompat.requestPermissions(
                this,
                arrayOf(Manifest.permission.RECORD_AUDIO),
                REQ_RECORD_AUDIO
            )
            return
        }
        audioCapture?.start()
        micActive = true
        button.text = "Mic: ON"
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_RECORD_AUDIO &&
            grantResults.isNotEmpty() &&
            grantResults[0] == PackageManager.PERMISSION_GRANTED
        ) {
            audioCapture?.start()
            micActive = true
        }
    }

    override fun onResume() {
        super.onResume()
        glCubismSurface?.onResume()
        rigWebView.onResume()
        rigWebView.resumeTimers()
    }

    override fun onPause() {
        // Release microphone & throttle rendering immediately when backgrounded
        audioCapture?.stop()
        micActive = false
        rigWebView.pauseTimers()
        rigWebView.onPause()
        glCubismSurface?.onPause()
        super.onPause()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString("expression", stateStore.expression)
        super.onSaveInstanceState(outState)
    }

    override fun onDestroy() {
        audioCapture?.stop()
        rigWebView.destroy()
        super.onDestroy()
    }
}
