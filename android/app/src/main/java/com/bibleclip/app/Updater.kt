package com.bibleclip.app

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import android.webkit.WebView
import com.bibleclip.app.core.AppUpdate
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * 앱 안 업데이트 — 데스크톱 routes/system.py 의 check_update · install_update ·
 * open_releases_page · skip_update 와 같은 이름 · 모양이라 web/ 은 그대로 쓴다.
 *
 * 받는 것까지만 앱이 하고, 설치는 안드로이드 설치 화면에서 사용자가 [업데이트]를 누른다
 * (Play 밖 앱은 몰래 설치할 수 없다 — 자동 업데이트 없음 원칙과도 같음).
 * 같은 서명 키의 APK 만 덮어 설치되고, 삼성 '자동 차단'이 켜져 있으면 설치 화면에서 막힌다.
 */
class Updater(private val app: BibleClipApp, private val web: WebView) {

    @Volatile private var latest: AppUpdate.Release? = null
    @Volatile private var busy = false

    private val current: String
        get() = app.packageManager.getPackageInfo(app.packageName, 0).versionName ?: "0"

    /** 다른 앱 id(시험판 등)는 정식 APK 로 덮을 수 없다 — 그쪽은 확인만 막는다. */
    private val official: Boolean get() = app.packageName == PACKAGE

    fun check(): JSONObject {
        if (!official) return fail("err.install_unsupported_os", "이 판에서는 앱 안 업데이트가 지원되지 않습니다.")
        val rel = try {
            AppUpdate.pickLatest(JSONArray(get(AppUpdate.RELEASES_API)))
        } catch (e: Exception) {
            Log.w(BibleClipApp.TAG, "update check failed", e)
            return fail("err.update_no_response", e.message ?: "응답 없음")
        } ?: return fail("err.update_no_response", "폰용 릴리스를 찾지 못했습니다")
        latest = rel
        val skip = app.library.settings.str("skip_update_version", "")
        return JSONObject().put("ok", true)
            .put("has_update", AppUpdate.newer(rel.version, current))
            .put("current", current).put("latest", rel.version)
            .put("notes", rel.notes).put("url", rel.pageUrl)
            .put("skipped", skip.isNotEmpty() && skip == rel.version)
            .put("mandatory", false)
    }

    fun install(): JSONObject {
        val rel = latest ?: return fail("err.install_no_info", "업데이트 정보가 없습니다. 먼저 업데이트 확인을 해주세요.")
        if (!official) return fail("err.install_unsupported_os", "이 판에서는 앱 안 업데이트가 지원되지 않습니다.")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !app.packageManager.canRequestPackageInstalls()) {
            // 처음 한 번: 'BibleClip 이 앱을 설치하도록 허용' 화면으로 보낸다. 켜고 돌아와 다시 누르면 된다.
            app.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${app.packageName}"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return fail("err.install_allow_unknown", "이 앱의 '출처를 알 수 없는 앱 설치'를 허용한 뒤 다시 눌러 주세요.")
        }
        if (busy) return JSONObject().put("ok", true).put("started", false)
        busy = true
        Thread({
            try {
                val apk = download(rel)
                verify(apk)
                push("onUpdateReady")
                openInstaller(apk)
            } catch (e: Exception) {
                Log.w(BibleClipApp.TAG, "update install failed", e)
                push("onUpdateError", e.message ?: e.toString())
            } finally {
                busy = false
            }
        }, "bibleclip-update").start()
        return JSONObject().put("ok", true).put("started", true)
    }

    fun openPage(): JSONObject {
        val url = latest?.pageUrl ?: AppUpdate.RELEASES_PAGE
        app.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        return JSONObject().put("ok", true)
    }

    // ---- 받기 · 확인 · 설치 화면 ----

    private fun download(rel: AppUpdate.Release): File {
        val dir = File(app.cacheDir, UpdateFileProvider.DIR).apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() }          // 지난번 받은 것
        val out = File(dir, "BibleClip-${AppUpdate.parse(rel.version).joinToString(".")}.apk")
        val part = File(dir, out.name + ".part")
        val conn = open(rel.apkUrl)
        try {
            if (conn.responseCode != 200) error("HTTP ${conn.responseCode}")
            val total = conn.contentLengthLong.takeIf { it > 0 } ?: rel.apkSize
            var done = 0L
            var lastPct = -1
            conn.inputStream.use { input ->
                part.outputStream().use { output ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        output.write(buf, 0, n)
                        done += n
                        val pct = if (total > 0) (done * 100 / total).toInt() else 0
                        if (pct != lastPct) {
                            lastPct = pct
                            push("onUpdateProgress", pct, done / 1024, if (total > 0) total / 1024 else 0)
                        }
                    }
                }
            }
            if (rel.apkSize > 0 && done != rel.apkSize) error("받은 크기가 다릅니다 ($done / ${rel.apkSize})")
        } finally {
            conn.disconnect()
        }
        if (!part.renameTo(out)) error("파일 저장 실패")
        return out
    }

    /** 받은 APK 가 이 앱의 더 높은 판인지. (서명은 설치 화면이 본다 — 다르면 거기서 거절) */
    private fun verify(apk: File) {
        val pm = app.packageManager
        val info = pm.getPackageArchiveInfo(apk.path, 0) ?: error("APK 를 읽지 못했습니다")
        if (info.packageName != app.packageName) error("다른 앱의 APK 입니다 (${info.packageName})")
        val mine = pm.getPackageInfo(app.packageName, 0)
        if (versionCode(info) <= versionCode(mine)) error("이미 같은 판이거나 더 높은 판이 설치되어 있습니다")
    }

    @Suppress("DEPRECATION")
    private fun versionCode(p: android.content.pm.PackageInfo): Long =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) p.longVersionCode else p.versionCode.toLong()

    private fun openInstaller(apk: File) {
        val uri = UpdateFileProvider.uriFor(app, apk)
        app.startActivity(Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, APK_MIME)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    // ---- 도우미 ----

    private fun open(url: String): HttpURLConnection =
        (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15_000
            readTimeout = 30_000
            instanceFollowRedirects = true                  // 릴리스 파일은 다른 https 주소로 넘겨준다
            setRequestProperty("User-Agent", "BibleClip-Android")
            setRequestProperty("Accept", "application/vnd.github+json")
        }

    private fun get(url: String): String {
        val conn = open(url)
        try {
            if (conn.responseCode != 200) error("HTTP ${conn.responseCode}")
            return conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    /** window.bibleclip.<fn>(...) — 데스크톱 api._push 와 같은 모양. */
    private fun push(fn: String, vararg args: Any) {
        val payload = args.joinToString(", ") { if (it is String) JSONObject.quote(it) else it.toString() }
        web.post { web.evaluateJavascript("window.bibleclip && window.bibleclip.$fn($payload)", null) }
    }

    private fun fail(code: String, msg: String) =
        JSONObject().put("ok", false).put("error_code", code).put("error", msg)

    companion object {
        const val PACKAGE = "com.bibleclip.app"
        const val APK_MIME = "application/vnd.android.package-archive"
    }
}
