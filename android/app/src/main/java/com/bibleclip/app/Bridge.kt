package com.bibleclip.app

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import android.view.HapticFeedbackConstants
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.bibleclip.app.core.ImportSource
import com.bibleclip.app.core.pyInt
import com.bibleclip.app.core.Library
import com.bibleclip.app.core.Output
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors

/** Opens the system file picker; [done] gets the picked files (empty = cancelled). */
fun interface FilePicker {
    fun pick(done: (List<Uri>) -> Unit)
}

/** Opens the system speech-input dialog; [done] gets what was heard, best guess
 *  first (empty = cancelled or nothing heard, null = no recognizer on this phone). */
fun interface VoiceInput {
    fun listen(lang: String, prompt: String, done: (List<String>?) -> Unit)
}

/**
 * The Kotlin side of assets/android/bridge.js — same method names, arguments and
 * return shapes as the desktop's bibleclip/webui routes, so web/ needs no fork.
 *
 * 0단계(시험 제작): reading, reference, copy and settings methods. Anything else
 * answers null (logged once) and the page degrades the way it does headless.
 */
class Bridge(
    private val app: BibleClipApp,
    private val web: WebView,
    private val picker: FilePicker,
    private val voice: VoiceInput,
) {

    private val worker = Executors.newSingleThreadExecutor()
    private val unknown = mutableSetOf<String>()
    private val lib: Library get() = app.library
    private val updater by lazy { Updater(app, web) }

    @JavascriptInterface
    fun call(method: String, argsJson: String, id: Int) {
        if (method == "haptic") {
            // 검색 분포 막대를 문지를 때 칸마다 — 검색 같은 느린 일 뒤에 줄 세우지 않는다.
            web.post {
                web.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                web.evaluateJavascript("window.__bibleclipReply($id, true, true)", null)
            }
            return
        }
        worker.execute {
            val reply = try {
                "true, " + literal(dispatch(method, JSONArray(argsJson)))
            } catch (e: Exception) {
                Log.w(BibleClipApp.TAG, "bridge $method failed", e)
                "false, " + JSONObject.quote(e.toString())
            }
            web.post { web.evaluateJavascript("window.__bibleclipReply($id, $reply)", null) }
        }
    }

    private fun dispatch(m: String, a: JSONArray): Any? = when (m) {
        "get_initial" -> initial()
        "get_books" -> books(a.optString(0))
        "get_chapters" -> JSONArray(lib.dbs[a.optString(0)]?.getChapters(a.optInt(1)).orEmpty())
        "get_chapter" -> chapter(a.optString(0), a.optInt(1), a.optInt(2))
        "resolve_reference" -> lib.parseReference(a.optString(0)).firstOrNull()?.let { r ->
            JSONObject().put("book_num", r.book.num).put("short", r.book.short).put("long", r.book.long)
                .put("chapter", r.chapter).put("verses", JSONArray(r.verses))
        }
        "copy_reference" -> copyReference(a)
        "copy_text" -> a.optString(0).let { t ->
            if (t.isEmpty()) ok(false) else { clip(t); ok(true) }
        }
        "get_locale" -> locale(a.optString(0))
        "get_settings" -> JSONObject()
            .put("format", JSONObject().also { o -> FORMAT_KEYS.keys.forEach { o.put(it, lib.settings[it]) } })
            .put("output_order", JSONArray(lib.settings.strings("output_order")))
            .put("versions", versions())
        "get_preview" -> (lib.buildOutput("요 1:1-3") as? Output.Reference)?.text ?: ""
        "get_app_settings" -> JSONObject().also { o -> APP_KEYS.keys.forEach { o.put(it, lib.settings[it]) } }
            .put("auto_update_check", lib.settings.truthy("auto_update_check", true))
            .put("version", app.packageManager.getPackageInfo(app.packageName, 0).versionName)   // 설정 창 '버전'
        "open_github" -> { app.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/${com.bibleclip.app.core.AppUpdate.REPO}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); ok(true) }
        "set_setting" -> setChecked(a.optString(0), a.opt(1), FORMAT_KEYS)
        "set_app_setting" -> when (a.optString(0)) {
            "custom_theme" -> cleanCustomTheme(a.opt(1))?.let { save("custom_theme", it); syncDarkMode(); ok(true).put("value", it) }
                ?: ok(false).put("error", "invalid value for custom_theme")
            "theme" -> setChecked("theme", a.opt(1), APP_KEYS).also { if (it.optBoolean("ok")) syncDarkMode() }
            else -> setChecked(a.optString(0), a.opt(1), APP_KEYS)
        }
        "save_cards_layout" -> save("web_cards_layout", a.opt(0))
        "set_dark_mode" -> a.optBoolean(0).let { save("theme", if (it) "dark" else "light"); save("dark_mode", it) }
        "set_font_size" -> (a.optInt(0, 11)).coerceIn(8, 400).also { save("viewer_font_size", it) }
        "set_viewer_versions" -> setViewer(names(a.optJSONArray(0)), keepOrder = false)
        "set_viewer_order" -> setViewer(names(a.optJSONArray(0)), keepOrder = true)
        "set_output_order" -> names(a.optJSONArray(0)).filter { it in lib.dbs }.distinct().let {
            save("output_order", JSONArray(it)); JSONArray(it)
        }
        "search" -> lib.searchReply(a.optString(0), if (a.isNull(1)) null else a.optString(1),
            if (a.isNull(2)) 200 else a.optInt(2, 200), if (a.isNull(3)) "and" else a.optString(3))
        // 노트 · 형광펜 · 장바구니 (routes/notes.py · routes/highlights.py)
        "get_chapter_notes" -> app.notes.forChapter(int(a, 0), int(a, 1))
        "get_all_notes" -> app.notes.all()
        "get_note" -> app.notes.get(int(a, 0), int(a, 1), int(a, 2))
        "set_note" -> ok(true).put("note", app.notes.set(int(a, 0), int(a, 1), int(a, 2), a.optString(3, "")) ?: JSONObject.NULL)
        "delete_note" -> { app.notes.delete(int(a, 0), int(a, 1), int(a, 2)); ok(true) }
        "get_cart" -> app.cart.all()
        "set_cart" -> ok(true).put("items", app.cart.replace(a.optJSONArray(0)))
        "copy_references" -> copyReferences(a)
        "get_chapter_highlights" -> JSONObject().also { o ->
            val vs = a.opt(2)
            val names = if (vs is String) listOf(vs) else names(vs as? JSONArray)
            names.forEach { v -> o.put(v, app.highlights.forChapter(int(a, 0), int(a, 1), v)) }
        }
        "get_verse_highlights" -> app.highlights.get(int(a, 0), int(a, 1), int(a, 2), a.optString(3))
        "set_verse_highlights" -> ok(true).put("ranges",
            app.highlights.setVerse(int(a, 0), int(a, 1), int(a, 2), a.optString(3), a.optJSONArray(4)))
        "clear_verse_highlights" -> { app.highlights.clearVerse(int(a, 0), int(a, 1), int(a, 2), a.optString(3)); ok(true) }
        "get_all_highlights" -> app.highlights.all()
        "add_bible_files" -> addBibleFiles()
        // 메모장 (routes/memo.py 와 같은 이름 · 모양). 폴더 열기 · 바꾸기는 폰에 없다(앱 안 저장).
        "get_memo" -> memoCall { app.memos.get(a.optString(0)).let { e ->
            ok(true).put("name", e.name).put("text", e.text).put("exists", e.exists).put("dir", "") } }
        "save_memo" -> memoCall { ok(true).put("name", app.memos.save(if (a.isNull(0)) null else a.optString(0).ifEmpty { null }, a.optString(1, "")) ?: JSONObject.NULL) }
        "delete_memo" -> memoCall { ok(app.memos.delete(a.optString(0))) }
        "list_memos" -> JSONArray(app.memos.list().map { JSONObject().put("name", it.name).put("mtime", it.mtime) })
        "memo_ref_text" -> (lib.buildOutput(a.optString(0)) as? Output.Reference)?.let { r ->
            ok(true).put("text", r.text).put("short_name", r.shortName).put("book_num", r.bookNum)
                .put("chapter", r.chapter).put("verses", JSONArray(r.verses))
        } ?: ok(false)
        "memo_verses_text" -> {
            val verses = a.optJSONArray(2)?.let { v -> List(v.length()) { v.optInt(it) } }.orEmpty()
            val order = a.optJSONArray(3)?.let { names(it).filter { n -> n in lib.dbs } }?.ifEmpty { null }
            val (text, _) = lib.formatReference(a.optInt(0), a.optInt(1), verses, order)
            ok(text.isNotEmpty()).put("text", text)
        }
        "share_text" -> a.optString(0).let { t ->
            if (t.isBlank()) ok(false) else {
                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, t)
                app.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                ok(true)
            }
        }
        // 앱 안 업데이트 (routes/system.py 와 같은 이름 · 모양) — Updater.kt
        "check_update" -> updater.check()
        "install_update" -> updater.install()
        "open_releases_page" -> updater.openPage()
        "skip_update" -> save("skip_update_version", a.optString(0))
        "voice_input" -> voiceInput(a.optString(0, "ko-KR"), a.optString(1, ""))
        "refresh_databases" -> JSONObject().put("added", JSONArray(app.scanBibles())).put("versions", versions())
        "note_position" -> {
            lib.settings["last_book_num"] = a.optInt(0)
            lib.settings["last_chapter"] = a.optInt(1)
            null
        }
        else -> {
            if (unknown.add(m)) Log.i(BibleClipApp.TAG, "bridge: not on Android yet: $m")
            null
        }
    }

    private fun initial(): JSONObject {
        val s = lib.settings
        val primary = lib.primaryVersion()
        val books = primary?.let { lib.dbs[it] }?.bookList.orEmpty()
        var lastBook = (s["last_book_num"] as? Number)?.toInt()
        var lastChapter = (s["last_chapter"] as? Number)?.toInt()
        if (books.none { it.first == lastBook }) {
            lastBook = books.firstOrNull()?.first
            lastChapter = null
        }
        if (lastBook != null && lastChapter == null) {
            lastChapter = primary?.let { lib.dbs[it]?.getChapters(lastBook)?.firstOrNull() } ?: 1
        }
        return JSONObject()
            .put("versions", versions())
            .put("primary", primary)
            .put("viewer", JSONArray(s.strings("viewer_versions")))
            .put("books", primary?.let { books(it) } ?: JSONArray())
            .put("last", JSONObject().put("version", primary).put("book", lastBook).put("chapter", lastChapter))
            .put("dark_mode", s.truthy("dark_mode"))
            .put("theme", s.str("theme", "").takeIf { it in THEMES } ?: "")
            .put("custom_theme", cleanCustomTheme(s["custom_theme"]) ?: JSONObject.NULL)
            .put("font_size", (s["viewer_font_size"] as? Number)?.toInt() ?: 11)
            .put("auto_update_check", s.truthy("auto_update_check", true))
            .put("lex_lang", if (s.str("lex_lang", "ko") == "en") "en" else "ko")
            .put("ui_lang", s.str("ui_lang", "ko").ifEmpty { "ko" })
            .put("reading_font", s.str("reading_font", ""))
            .put("subtitle_preset", s.str("subtitle_preset", "green"))
            .put("lex", JSONObject().put("ko", false).put("en", false))
            .put("interlin_sources", JSONArray())
            .put("is_premium", true)
            .put("search_click_navigates", s.truthy("search_click_navigates"))
            .put("auto_copy_top_result", s.truthy("auto_copy_top_result"))
            .put("search_sort", s.str("search_sort", "rank").takeIf { it in SEARCH_SORTS } ?: "rank")
            .put("search_synonyms", s.truthy("search_synonyms", true))
            .put("view_mode", if (s.str("view_mode", "") == "split") "split" else "interleave")
            .put("web_cards_layout", s["web_cards_layout"])
            // The first-run tour walks the desktop (monitoring, F-keys) — not on a phone yet.
            .put("tour_done", true)
            .put("cart", app.cart.all())
            .put("version", app.packageManager.getPackageInfo(app.packageName, 0).versionName)
    }

    private fun versions() = JSONArray(lib.dbs.map { (name, db) ->
        JSONObject().put("name", name).put("display", db.displayName)
            .put("lang", (db.info["language"] ?: "").trim().lowercase())
    })

    private fun books(version: String) = JSONArray(lib.dbs[version]?.bookList.orEmpty().map { (n, s, l) ->
        JSONObject().put("num", n).put("short", s).put("long", l)
    })

    private fun chapter(version: String, book: Int, chapter: Int): JSONObject {
        val db = lib.dbs[version]
        val (short, long) = db?.books?.get(book) ?: ("?" to "?")
        return JSONObject()
            .put("ref", JSONObject().put("version", version).put("book", book)
                .put("short", short).put("long", long).put("chapter", chapter))
            .put("verses", JSONArray(db?.getVerses(book, chapter).orEmpty().map { (n, t) ->
                JSONObject().put("n", n).put("text", t)
            }))
    }

    private fun copyReference(a: JSONArray): JSONObject {
        val book = a.optInt(0)
        val chapter = a.optInt(1)
        val verses = a.optJSONArray(2)?.let { v -> List(v.length()) { v.optInt(it) } }.orEmpty()
        val order = a.optJSONArray(3)?.let { names(it).filter { n -> n in lib.dbs } }?.ifEmpty { null }
        val (text, nParts) = lib.formatReference(book, chapter, verses, order)
        if (text.isEmpty()) return ok(false)
        clip(text)
        return ok(true).put("text", text).put("n_parts", nParts)
            .put("short_name", lib.displayBookName(book, order) ?: lib.engine.canon(book)?.short)
    }

    /** [＋ 성경 파일 추가…]: system picker → checked copy into bible_versions → loaded.
     *  Same reply as the desktop's add_bible_files, so web/ handles it unchanged. */
    private fun addBibleFiles(): JSONObject {
        val picked = CountDownLatch(1)
        var uris: List<Uri> = emptyList()
        web.post { picker.pick { uris = it; picked.countDown() } }
        picked.await()   // this bridge worker waits while the picker is up
        if (uris.isEmpty()) return ok(false).put("error", "cancelled")
        val sources = uris.map { u ->
            ImportSource(displayName(u)) {
                app.contentResolver.openInputStream(u) ?: throw java.io.IOException("cannot open $u")
            }
        }
        val (added, errors) = app.importBibles(sources)
        return ok(true)
            .put("added", JSONArray(added.map { n ->
                JSONObject().put("name", n).put("display", lib.dbs[n]?.displayName ?: n)
            }))
            .put("errors", JSONArray(errors.map { JSONObject().put("file", it.file).put("code", it.code) }))
            .put("versions", versions())
    }

    /** 말로 구절 찾기(voice.js): 음성 입력 창 → 들린 문장 후보들(최대 5개).
     *  취소 = 빈 배열, 음성 인식기 없음 = {error}. 해석은 화면 쪽이 한다. */
    private fun voiceInput(lang: String, prompt: String): Any {
        val heard = CountDownLatch(1)
        var result: List<String>? = emptyList()
        web.post { voice.listen(lang, prompt) { result = it; heard.countDown() } }
        heard.await()   // the bridge worker waits while the dialog is up, like the file picker
        return result?.let { JSONArray(it) } ?: ok(false).put("error", "unavailable")
    }

    /** 잘못된 메모 이름 · 디스크 오류는 {ok:false, error} 로(예외로 브리지를 실패시키지 않는다). */
    private inline fun memoCall(f: () -> JSONObject): JSONObject =
        try { f() } catch (e: IllegalArgumentException) { ok(false).put("error", e.message) }
        catch (e: java.io.IOException) { ok(false).put("error", e.message) }

    private fun displayName(u: Uri): String =
        app.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        } ?: u.lastPathSegment?.substringAfterLast('/') ?: "file"

    /** 장바구니 일괄 추출 → clipboard. {ok, text, n_items} or {ok:false}. */
    private fun copyReferences(a: JSONArray): JSONObject {
        val order = a.optJSONArray(1)?.let { names(it).filter { n -> n in lib.dbs } }?.ifEmpty { null }
        val (text, n) = lib.copyReferences(a.optJSONArray(0), order)
        if (n == 0) return ok(false)
        clip(text)
        return ok(true).put("text", text).put("n_items", n)
    }

    /** A positional int argument, the way the desktop route's int(x) reads it. */
    private fun int(a: JSONArray, i: Int): Int =
        pyInt(a.opt(i)) ?: throw IllegalArgumentException("argument $i is not a number: ${a.opt(i)}")

    private fun locale(lang: String): JSONObject {
        if (!Regex("[a-z]{2,3}(?:-[A-Za-z]{2,4})?").matches(lang)) return JSONObject()
        return try {
            JSONObject(app.assets.open("web/locales/$lang.json").bufferedReader().use { it.readText() })
        } catch (e: Exception) {
            JSONObject()
        }
    }

    private fun setViewer(names: List<String>, keepOrder: Boolean): JSONArray {
        val s = lib.settings
        val current = JSONArray(s.strings("viewer_versions"))
        if (keepOrder) {
            val valid = names.filter { it in lib.dbs }
            if (valid.isEmpty()) return current
            s["viewer_versions"] = JSONArray(valid)
            s["viewer_version_order"] = JSONArray(valid + s.strings("viewer_version_order")
                .filter { it in lib.dbs && it !in valid })
            app.saveSettings()
            return JSONArray(valid)
        }
        val order = s.strings("viewer_version_order").ifEmpty { lib.dbs.keys.toList() }
        val ordered = order.filter { it in names && it in lib.dbs }.toMutableList()
        names.filter { it in lib.dbs && it !in ordered }.forEach { ordered += it }
        if (ordered.isEmpty()) return current
        save("viewer_versions", JSONArray(ordered))
        return JSONArray(ordered)
    }

    /** set_setting / set_app_setting: whitelisted keys; a set of allowed values or null = boolean. */
    private fun setChecked(key: String, value: Any?, spec: Map<String, Set<String>?>): JSONObject {
        if (key !in spec) return ok(false).put("error", "unknown key: $key")
        val allowed = spec[key]
        val v: Any? = when {
            key == "custom_format_template" -> (value?.takeUnless { it == JSONObject.NULL }?.toString() ?: "").take(500)
            key in FREE_KEYS -> value
            allowed == null -> com.bibleclip.app.core.Settings.truthy(value)
            value?.toString() in allowed -> value.toString()
            else -> return ok(false).put("error", "invalid value for $key: $value")
        }
        save(key, v)
        return ok(true).put("value", v)
    }

    /** 색 테마 "직접 만들기" 값 검사(system.py _clean_custom_theme 과 같이). 틀리면 null. */
    private fun cleanCustomTheme(v: Any?): JSONObject? {
        val o = v as? JSONObject ?: return null
        val base = o.optString("base")
        if (base != "light" && base != "dark") return null
        val out = JSONObject().put("base", base)
        for (k in listOf("bg", "text", "accent")) {
            val c = o.opt(k) as? String ?: return null
            if (!HEX.matches(c)) return null
            out.put(k, c.lowercase())
        }
        return out
    }

    /** theme 의 바탕을 dark_mode 에도 — 데스크톱 설정 파일과 같은 뜻. */
    private fun syncDarkMode() {
        val t = lib.settings.str("theme", "")
        val dark = when {
            t == "custom" -> cleanCustomTheme(lib.settings["custom_theme"])?.optString("base")?.let { it == "dark" }
            t in THEMES -> t in DARK_THEMES
            else -> null
        } ?: return
        save("dark_mode", dark)
    }

    private fun save(key: String, value: Any?): JSONObject {
        lib.settings[key] = value
        app.saveSettings()
        return ok(true)
    }

    private fun clip(text: String) = app.getSystemService(ClipboardManager::class.java)
        .setPrimaryClip(ClipData.newPlainText("BibleClip", text))

    private fun ok(v: Boolean) = JSONObject().put("ok", v)

    private fun names(a: JSONArray?): List<String> = a?.let { List(it.length()) { i -> it.optString(i) } }.orEmpty()

    /** A JSON value as a JS expression. */
    private fun literal(v: Any?): String = when (v) {
        null, JSONObject.NULL -> "null"
        is String -> JSONObject.quote(v)
        is JSONObject, is JSONArray, is Number, is Boolean -> v.toString()
        else -> JSONObject.wrap(v)?.toString() ?: "null"
    }

    companion object {
        /** The desktop's _FORMAT_KEYS (system.py); null = boolean. */
        private val FORMAT_KEYS: Map<String, Set<String>?> = mapOf(
            "book_name" to setOf("long_ko", "short_ko"),
            "chapter_verse_format" to setOf("colon", "korean"),
            "bracket_style" to setOf("none", "[]", "()"),
            "ref_position" to setOf("before", "after"),
            "range_symbol" to setOf("-", "~"),
            "ref_body_separator" to setOf(" - ", ": ", " "),
            "output_mode" to setOf("inline", "newline"),
            "newline_show_cv" to null,
            "show_version_header" to null,
            "hide_reference" to null,
            "custom_format_enabled" to null,
            "custom_format_template" to emptySet(),
        )

        /** 검색 결과 정렬(화면이 계산 — docs/SEARCH_SORT_PLAN.md). */
        private val SEARCH_SORTS = setOf("rank", "bible", "freq", "short", "orig")

        /** 색 테마(docs/CUSTOM_THEME_PLAN.md) — web/js/theme.js · system.py 와 같은 이름. */
        private val THEMES = setOf("light", "dark", "paper", "sage", "navy", "black", "custom")
        private val DARK_THEMES = setOf("dark", "navy", "black")
        private val HEX = Regex("^#[0-9a-fA-F]{6}$")

        /** The desktop's _APP_KEYS that mean something on Android. */
        private val APP_KEYS: Map<String, Set<String>?> = mapOf(
            "search_click_navigates" to null,
            "auto_copy_top_result" to null,
            "search_synonyms" to null,
            "auto_update_check" to null,
            "search_sort" to SEARCH_SORTS,
            "tour_done" to null,
            "lex_lang" to setOf("ko", "en"),
            "ui_lang" to setOf("ko", "en"),
            "view_mode" to setOf("interleave", "split"),
            "reading_font" to emptySet(),
            "web_cards_layout" to emptySet(),
            "theme" to THEMES,
        )

        /** Stored as given (the desktop's 'str' / 'any' specs). */
        private val FREE_KEYS = setOf("custom_format_template", "reading_font", "web_cards_layout")
    }
}
