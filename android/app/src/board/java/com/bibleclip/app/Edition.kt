package com.bibleclip.app

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.bibleclip.app.listen.AudioCapture
import com.bibleclip.app.listen.ListenService
import org.json.JSONArray
import org.json.JSONObject

/**
 * 전자 칠판판: BibleClip 화면 위에 "계속 듣기"를 붙인다.
 *
 * - 웹 화면에 window.BibleClipListen (시작·멈춤·설정) 을 주고, listen/listen.js 가 버튼과 설정 창을 그린다.
 * - ListenService 가 찾은 구절은 window.BibleClipListenEvent(json) 로 넘긴다 → listen.js 가 본문으로 간다.
 * - 듣던 중에 앱을 닫았으면 다시 켤 때 이어서 듣는다.
 */
object Edition {
    val extraScripts: List<String> = listOf("listen/listen.js")

    private const val REQ_MIC = 71
    private val main = Handler(Looper.getMainLooper())
    private var activity: Activity? = null
    private var web: WebView? = null

    fun attach(activity: Activity, web: WebView) {
        this.activity = activity
        this.web = web
        web.addJavascriptInterface(ListenBridge(activity.applicationContext), "BibleClipListen")
        ListenService.listener = ListenService.Listener { json -> main.post { send(json) } }
        // 듣던 중에 닫았으면 이어서 (마이크 권한이 이미 있을 때만 — 묻는 창은 버튼을 눌렀을 때)
        if (ListenService.prefs(activity).getBoolean(ListenService.KEY_ON, false) && ListenService.running == null &&
            micGranted(activity)
        ) {
            ListenService.start(activity)
        }
    }

    fun detach(activity: Activity) {
        if (this.activity !== activity) return
        ListenService.listener = null
        this.activity = null
        this.web = null
    }

    fun onRequestPermissionsResult(activity: Activity, requestCode: Int, grantResults: IntArray): Boolean {
        if (requestCode != REQ_MIC) return false
        if (micGranted(activity)) {
            ListenService.start(activity)
        } else {
            send(JSONObject().put("type", "state").put("phase", "error").put("message", "마이크 권한이 없어 들을 수 없습니다").toString())
        }
        return true
    }

    private fun send(json: String) {
        web?.evaluateJavascript("window.BibleClipListenEvent && window.BibleClipListenEvent($json)", null)
    }

    private fun micGranted(ctx: Context) =
        ctx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    /** 웹 화면(listen.js)이 부르는 것. JS 스레드에서 불리므로 화면 일은 main 으로 넘긴다 */
    private class ListenBridge(private val ctx: Context) {

        @JavascriptInterface
        fun start() = main.post {
            val a = activity ?: return@post
            if (micGranted(a)) {
                ListenService.start(a)
            } else {
                val want = mutableListOf(Manifest.permission.RECORD_AUDIO)
                if (Build.VERSION.SDK_INT >= 33) want += Manifest.permission.POST_NOTIFICATIONS
                a.requestPermissions(want.toTypedArray(), REQ_MIC)
            }
        }

        @JavascriptInterface
        fun stop() = main.post { ListenService.stop(ctx) }

        /** 지금 상태 + 화면이 없을 때 찾은 마지막 구절 (화면이 새로 열릴 때) */
        @JavascriptInterface
        fun state(): String = JSONObject()
            .put("state", ListenService.lastState)
            .put("lastFound", ListenService.lastFound ?: JSONObject.NULL)
            .toString()

        @JavascriptInterface
        fun settings(): String {
            val p = ListenService.prefs(ctx)
            val devices = JSONArray().put(JSONObject().put("id", -1).put("label", "자동 (시스템 기본)"))
            for (d in ListenService.inputDevices(ctx)) {
                devices.put(JSONObject().put("id", d.id).put("label", "${AudioCapture.shortName(d)} #${d.id}"))
            }
            return JSONObject()
                .put("devices", devices)
                .put("sources", JSONArray(ListenService.SOURCES.map { it.first }))
                .put("channels", JSONArray(AudioCapture.ChannelMode.values().map { it.label }))
                .put("threads", JSONArray(ListenService.THREADS))
                .put("device", p.getInt(ListenService.KEY_DEVICE, -1))
                .put("source", p.getInt(ListenService.KEY_SOURCE, 0))
                .put("channel", p.getInt(ListenService.KEY_CHANNEL, 0))
                .put("thread", p.getInt(ListenService.KEY_THREADS, 4))
                .put("follows", JSONArray().apply {
                    for ((file, label) in ListenService.followChoices(ctx)) put(JSONObject().put("id", file).put("label", label))
                    put(JSONObject().put("id", "off").put("label", "따라가지 않기"))
                })
                .put("follow", ListenService.followName(ctx))
                .put("range", p.getBoolean(ListenService.KEY_RANGE, true))
                .toString()
        }

        /** 따라갈 본문: 역본 파일 이름 또는 "off" */
        @JavascriptInterface
        fun setFollow(name: String) {
            ListenService.prefs(ctx).edit().putString(ListenService.KEY_FOLLOW, name).apply()
            ListenService.running?.loadFollow()
        }

        /** 범위("48:6-11")가 떠 있을 때도 읽는 절로 넘길지 */
        @JavascriptInterface
        fun setRange(on: Boolean) {
            ListenService.prefs(ctx).edit().putBoolean(ListenService.KEY_RANGE, on).apply()
            ListenService.running?.setRangeAdvance(on)
        }

        /** key: device / source / channel / thread. 듣는 중이면 바로 반영한다 */
        @JavascriptInterface
        fun set(key: String, value: Int) {
            val k = when (key) {
                "device" -> ListenService.KEY_DEVICE
                "source" -> ListenService.KEY_SOURCE
                "channel" -> ListenService.KEY_CHANNEL
                "thread" -> ListenService.KEY_THREADS
                else -> return
            }
            ListenService.prefs(ctx).edit().putInt(k, value).apply()
            val svc = ListenService.running ?: return
            if (key == "thread") svc.reloadModel(value) else svc.reopen()
        }
    }
}
