package com.bibleclip.app.core

import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 메모장 — 메모마다 .md 파일 하나. Port of bibleclip/memo.py (같은 이름 규칙):
 * 파일 이름 = 첫 줄(제목), 첫 줄을 고치면 파일 이름도 따라감, 겹치면 "이름 (2)",
 * 첫 줄이 비면 날짜 · 시각, 빈 글은 파일 삭제. 폰은 앱 안(filesDir/memos)에 둔다.
 */
class Memos(private val folder: File) {

    data class Entry(val name: String, val text: String, val exists: Boolean)
    data class Item(val name: String, val mtime: Double)

    private fun file(name: String): File {
        require(validName(name)) { "bad memo name: $name" }
        return File(folder, "$name.md")
    }

    fun get(name: String): Entry {
        val f = file(name)
        if (!f.isFile) return Entry(name, "", false)
        // utf-8-sig + 줄바꿈은 \n 으로(Python 의 universal newlines 와 같게)
        val text = f.readText(Charsets.UTF_8).removePrefix("﻿").replace("\r\n", "\n").replace('\r', '\n')
        return Entry(name, text, true)
    }

    private fun unique(base: String, keep: String?): String {
        var cand = base
        var n = 2
        while (file(cand).exists() && !cand.equals(keep, ignoreCase = true)) {
            cand = "$base ($n)"
            n++
        }
        return cand
    }

    /** 저장. [name] = 지금 메모 이름(새 메모 null). 빈 글이면 삭제하고 null. Returns the (new) name. */
    fun save(name: String?, text: String, now: Date = Date()): String? {
        if (name != null) file(name)   // validate first
        if (text.isBlank()) {
            if (name != null) file(name).delete()
            return null
        }
        folder.mkdirs()
        val want = titleName(text, now)
        val new = if (name != null && want.equals(name, ignoreCase = true)) want else unique(want, name)
        val target = file(new)
        if (name != null && name != new) {
            val old = file(name)
            if (old.exists()) {
                if (target.exists() && !name.equals(new, ignoreCase = true)) target.delete()
                if (!old.renameTo(target)) old.delete()
            }
        }
        val tmp = File(folder, "$new.md.tmp")
        tmp.writeText(text, Charsets.UTF_8)
        if (!tmp.renameTo(target)) {
            target.delete()
            if (!tmp.renameTo(target)) throw java.io.IOException("cannot write $target")
        }
        return new
    }

    fun delete(name: String): Boolean {
        file(name).delete()
        return true
    }

    /** 최근 고친 것 먼저. mtime 은 초(Python os.stat 과 같은 단위). */
    fun list(): List<Item> = (folder.listFiles() ?: emptyArray())
        .filter { it.isFile && it.name.endsWith(".md") && validName(it.name.removeSuffix(".md")) }
        .map { Item(it.name.removeSuffix(".md"), it.lastModified() / 1000.0) }
        .sortedByDescending { it.mtime }

    companion object {
        const val MAX_NAME = 60
        private val BAD = Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]")
        private val RESERVED = setOf("CON", "PRN", "AUX", "NUL") +
            (1..9).map { "COM$it" } + (1..9).map { "LPT$it" }

        /** 메모 글 → 파일 이름(확장자 없음). bibleclip.memo.title_name 과 같은 규칙. */
        fun titleName(text: String, now: Date = Date()): String {
            val first = text.lines().firstOrNull { it.isNotBlank() } ?: ""
            var name = BAD.replace(first.trim().trimStart('#').trim(), " ")
            name = Regex("\\s+").replace(name, " ").trim('.', ' ')
            name = name.take(MAX_NAME).trimEnd('.', ' ')
            if (name.isEmpty()) name = SimpleDateFormat("yyyy-MM-dd HH-mm", Locale.ROOT).format(now)
            if (name.uppercase(Locale.ROOT) in RESERVED) name += "_"
            return name
        }

        fun validName(name: String?): Boolean =
            name != null && name.trim() == name && name.isNotEmpty() && name.length <= 200 &&
                !name.startsWith(".") && !BAD.containsMatchIn(name)
    }
}
