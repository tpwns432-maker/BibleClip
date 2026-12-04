package com.bibleclip.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognizerIntent
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import java.io.ByteArrayInputStream

/**
 * Hosts the desktop web UI (assets/web, copied from the repo's web/ at build time)
 * in a WebView. Pages are served from https://appassets.androidplatform.net so
 * fetch() and storage behave like a normal origin; assets/android/bridge.js is
 * injected ahead of the page scripts to provide window.pywebview.api.
 */
class MainActivity : Activity() {

    private lateinit var web: WebView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
        val app = application as BibleClipApp
        web = WebView(this)
        setContentView(web)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
        }

        val assetsHandler = WebViewAssetLoader.AssetsPathHandler(this)
        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/") { path ->
                if (path == INDEX) injectBridge() else assetsHandler.handle(path)
            }
            .build()

        web.webViewClient = object : WebViewClientCompat() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.host == WebViewAssetLoader.DEFAULT_DOMAIN) return false
                // External links (GitHub, releases) open in the browser.
                startActivity(Intent(Intent.ACTION_VIEW, request.url))
                return true
            }
        }
        web.addJavascriptInterface(Bridge(app, web, ::pickBibleFiles, ::listenVoice), "BibleClipNative")
        Edition.attach(this, web)   // board: 계속 듣기 (standard 는 아무것도 안 함)
        if (savedInstanceState == null) web.loadUrl(START_URL) else web.restoreState(savedInstanceState)
    }

    /** web/index.html with the phone stylesheet after its own (so it wins),
     *  bridge.js before its first script, mobile.js and voice.js after its last. */
    private fun injectBridge(): WebResourceResponse {
        var html = assets.open(INDEX).bufferedReader().use { it.readText() }
        html = insertBefore(html, "</head>", "<link rel=\"stylesheet\" href=\"../android/mobile.css\">\n")
        html = insertBefore(html, "<script", "<script src=\"../android/bridge.js\"></script>\n")
        html = insertBefore(html, "</body>", "<script src=\"../android/mobile.js\"></script>\n")
        html = insertBefore(html, "</body>", "<script src=\"../android/voice.js\"></script>\n")
        for (js in Edition.extraScripts) html = insertBefore(html, "</body>", "<script src=\"../$js\"></script>\n")
        return WebResourceResponse("text/html", "utf-8", ByteArrayInputStream(html.toByteArray()))
    }

    private fun insertBefore(html: String, marker: String, tag: String): String {
        val at = html.indexOf(marker)
        return if (at >= 0) html.substring(0, at) + tag + html.substring(at) else html + tag
    }

    // ---- 2초 길게 누르기 → 절 메뉴 ----
    // The page loses the touch the moment text selection starts (~0.7s), so it can't
    // tell a 2-second hold from a normal long-press. The activity sees every
    // MotionEvent to the end: a finger held still for HOLD_MS asks the page
    // (BibleClipLongHold, cards.js) to open that verse's menu.
    private val holdHandler = Handler(Looper.getMainLooper())
    private var downX = 0f
    private var downY = 0f
    private val slop by lazy { ViewConfiguration.get(this).scaledTouchSlop * 2f }
    private val hold = Runnable {
        val loc = IntArray(2)
        web.getLocationOnScreen(loc)
        val d = resources.displayMetrics.density
        val x = (downX - loc[0]) / d
        val y = (downY - loc[1]) / d
        web.evaluateJavascript("window.BibleClipLongHold && window.BibleClipLongHold($x, $y)") { opened ->
            if (opened == "true") web.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
        }
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = ev.rawX
                downY = ev.rawY
                holdHandler.removeCallbacks(hold)
                holdHandler.postDelayed(hold, HOLD_MS)
            }
            MotionEvent.ACTION_MOVE ->
                if (Math.hypot((ev.rawX - downX).toDouble(), (ev.rawY - downY).toDouble()) > slop) {
                    holdHandler.removeCallbacks(hold)
                }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_POINTER_DOWN ->
                holdHandler.removeCallbacks(hold)
        }
        return super.dispatchTouchEvent(ev)
    }

    private var pickDone: ((List<Uri>) -> Unit)? = null

    /** System file picker for [＋ 성경 파일 추가…] — any type: .SQLite3 has no MIME
     *  type of its own, so filtering would hide the very files we want. */
    private fun pickBibleFiles(done: (List<Uri>) -> Unit) {
        pickDone?.invoke(emptyList())
        pickDone = done
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(intent, REQ_PICK_BIBLES)
        } catch (e: ActivityNotFoundException) {
            pickDone = null
            done(emptyList())
        }
    }

    private var voiceDone: ((List<String>?) -> Unit)? = null

    /** 말로 구절 찾기: the system speech dialog (Google 음성 입력 등). It records
     *  for us, so the app itself needs no microphone permission. */
    private fun listenVoice(lang: String, prompt: String, done: (List<String>?) -> Unit) {
        voiceDone?.invoke(emptyList())
        voiceDone = done
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
        if (prompt.isNotEmpty()) intent.putExtra(RecognizerIntent.EXTRA_PROMPT, prompt)
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(intent, REQ_VOICE)
        } catch (e: ActivityNotFoundException) {
            voiceDone = null
            done(null)
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == REQ_VOICE) {
            val done = voiceDone ?: return
            voiceDone = null
            done(if (resultCode == RESULT_OK) data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS).orEmpty() else emptyList())
            return
        }
        if (requestCode != REQ_PICK_BIBLES) {
            @Suppress("DEPRECATION")
            super.onActivityResult(requestCode, resultCode, data)
            return
        }
        val done = pickDone ?: return
        pickDone = null
        val uris = mutableListOf<Uri>()
        if (resultCode == RESULT_OK && data != null) {
            val clip = data.clipData
            if (clip != null) for (i in 0 until clip.itemCount) uris += clip.getItemAt(i).uri
            else data.data?.let { uris += it }
        }
        done(uris)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        if (!Edition.onRequestPermissionsResult(this, requestCode, grantResults)) {
            super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onDestroy() {
        pickDone?.invoke(emptyList())   // never leave the bridge worker waiting
        pickDone = null
        voiceDone?.invoke(emptyList())
        voiceDone = null
        Edition.detach(this)
        web.destroy()
        super.onDestroy()
    }

    companion object {
        private const val INDEX = "web/index.html"
        private const val REQ_PICK_BIBLES = 41
        private const val REQ_VOICE = 42
        private const val HOLD_MS = 2000L
        private val START_URL = Uri.Builder().scheme("https").authority(WebViewAssetLoader.DEFAULT_DOMAIN)
            .path("/assets/$INDEX").build().toString()
    }
}
