package com.bibleclip.app.core

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppUpdateTest {

    private fun rel(tag: String, apk: String? = "BibleClip-android-${tag.substringAfter("-v")}.apk",
                    draft: Boolean = false, pre: Boolean = false) = JSONObject()
        .put("tag_name", tag).put("draft", draft).put("prerelease", pre)
        .put("html_url", "https://github.com/x/y/releases/tag/$tag").put("body", "notes $tag")
        .put("assets", JSONArray().apply {
            if (apk != null) put(JSONObject().put("name", apk).put("size", 123)
                .put("browser_download_url", "https://github.com/x/y/releases/download/$tag/$apk"))
        })

    @Test fun versionCompare() {
        assertTrue(AppUpdate.newer("1.2.8", "1.2.6"))
        assertTrue(AppUpdate.newer("1.10.0", "1.9.9"))
        assertTrue(AppUpdate.newer("1.2.6.1", "1.2.6"))
        assertFalse(AppUpdate.newer("1.2.6", "1.2.6"))
        assertFalse(AppUpdate.newer("1.2.6", "1.2.6-board"))
        assertFalse(AppUpdate.newer("1.2.5", "1.2.6"))
        assertEquals(listOf(1, 2, 6), AppUpdate.parse("v1.2.6-board"))
    }

    @Test fun picksHighestAndroidRelease() {
        // 데스크톱 v1.2.8 이 '최신'이어도 폰은 android-v 중에서 고른다.
        val list = JSONArray()
            .put(rel("v1.2.8", apk = "BibleClipWeb-windows-v1.2.8.zip"))
            .put(rel("android-v1.2.9", draft = true))
            .put(rel("android-v1.2.7", pre = true))
            .put(rel("android-v1.2.6"))
            .put(rel("android-v1.2.10", apk = null))     // apk 없음
            .put(rel("android-v1.2.3"))
        val r = AppUpdate.pickLatest(list)!!
        assertEquals("1.2.6", r.version)
        assertEquals("BibleClip-android-1.2.6.apk", r.apkName)
        assertEquals(123L, r.apkSize)
        assertTrue(r.apkUrl.endsWith("/android-v1.2.6/BibleClip-android-1.2.6.apk"))
        assertEquals("notes android-v1.2.6", r.notes)
    }

    @Test fun noAndroidRelease() {
        assertNull(AppUpdate.pickLatest(JSONArray().put(rel("v1.2.8", apk = "x.zip"))))
        assertNull(AppUpdate.pickLatest(JSONArray()))
    }
}
