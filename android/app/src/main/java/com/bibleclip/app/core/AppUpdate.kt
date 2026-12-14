package com.bibleclip.app.core

import org.json.JSONArray

/**
 * 앱 안 업데이트(안드로이드) — GitHub 릴리스 목록에서 폰용 새 판을 고르는 순수 함수.
 *
 * 폰 릴리스는 `android-v1.2.6` 태그 + `BibleClip-android-1.2.6.apk` (android.yml).
 * '최신 릴리스'는 데스크톱 `v1.2.8` 일 수 있어 쓰지 않고, 목록에서 android-v 만 본다.
 */
object AppUpdate {
    const val REPO = "tpwns432-maker/BibleClip"
    const val RELEASES_API = "https://api.github.com/repos/$REPO/releases?per_page=30"
    const val RELEASES_PAGE = "https://github.com/$REPO/releases"
    private const val TAG_PREFIX = "android-v"

    data class Release(
        val version: String,
        val apkUrl: String,
        val apkName: String,
        val apkSize: Long,
        val pageUrl: String,
        val notes: String,
    )

    /** "1.2.6" · "v1.2.6" · "1.2.6-board" → [1, 2, 6]. 숫자가 없으면 빈 목록. */
    fun parse(v: String): List<Int> =
        Regex("""\d+(?:\.\d+)*""").find(v)?.value?.split('.')?.map { it.toIntOrNull() ?: 0 }.orEmpty()

    /** a > b (빈 자리는 0). */
    fun newer(a: String, b: String): Boolean {
        val x = parse(a)
        val y = parse(b)
        for (i in 0 until maxOf(x.size, y.size)) {
            val d = x.getOrElse(i) { 0 } - y.getOrElse(i) { 0 }
            if (d != 0) return d > 0
        }
        return false
    }

    /** 릴리스 목록(GitHub API JSON 배열)에서 가장 높은 폰 판. 초안 · 시험판 · apk 없는 것은 뺀다. */
    fun pickLatest(releases: JSONArray): Release? {
        var best: Release? = null
        for (i in 0 until releases.length()) {
            val r = releases.optJSONObject(i) ?: continue
            if (r.optBoolean("draft") || r.optBoolean("prerelease")) continue
            val tag = r.optString("tag_name")
            if (!tag.startsWith(TAG_PREFIX)) continue
            val version = tag.removePrefix(TAG_PREFIX)
            if (parse(version).isEmpty()) continue
            val assets = r.optJSONArray("assets") ?: continue
            val apk = (0 until assets.length()).mapNotNull { assets.optJSONObject(it) }
                .firstOrNull { it.optString("name").endsWith(".apk") && it.optString("browser_download_url").startsWith("https://") }
                ?: continue
            val rel = Release(
                version = version,
                apkUrl = apk.optString("browser_download_url"),
                apkName = apk.optString("name"),
                apkSize = apk.optLong("size"),
                pageUrl = r.optString("html_url").ifEmpty { RELEASES_PAGE },
                notes = r.optString("body"),
            )
            if (best == null || newer(rel.version, best.version)) best = rel
        }
        return best
    }
}
