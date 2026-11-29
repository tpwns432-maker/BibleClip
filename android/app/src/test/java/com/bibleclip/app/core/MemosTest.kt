package com.bibleclip.app.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.Calendar

/** 메모장 — tests/test_memo.py 와 같은 사례(이름 규칙 · 이름 따라 바꾸기 · (2) · 삭제 · 목록). */
class MemosTest {
    @get:Rule val tmp = TemporaryFolder()

    private val now = Calendar.getInstance().apply { set(2026, 10, 29, 14, 30, 0) }.time

    @Test fun titleName() {
        assertEquals("요한복음 묵상", Memos.titleName("요한복음 묵상\n본문…"))
        assertEquals("주일 설교", Memos.titleName("\n\n  # 주일 설교  \n"))
        assertEquals("a b c d e f g h i", Memos.titleName("a/b:c*d?e\"f<g>h|i"))
        assertEquals("끝에 점", Memos.titleName("끝에 점..."))
        assertEquals("말줄임으로 시작", Memos.titleName("...말줄임으로 시작"))
        assertEquals(60, Memos.titleName("가".repeat(200)).length)
        assertEquals("2026-11-29 14-30", Memos.titleName("", now))
        assertEquals("2026-11-29 14-30", Memos.titleName("   \n\t\n", now))
        assertEquals("CON_", Memos.titleName("CON"))
        assertEquals("evil", Memos.titleName("../../evil"))
        for (bad in listOf("../x", "a/b", "", " a", ".hidden", "a\\b", null, "x".repeat(201))) {
            assertFalse(bad.toString(), Memos.validName(bad))
        }
        assertTrue(Memos.validName("Obsidian 에서 만든 메모"))
    }

    @Test fun store() {
        val dir = File(tmp.root, "memos")
        val m = Memos(dir)
        assertTrue(m.list().isEmpty())
        val n = m.save(null, "요한복음 묵상\n요 3:16", now)
        assertEquals("요한복음 묵상", n)
        assertEquals(Memos.Entry(n!!, "요한복음 묵상\n요 3:16", true), m.get(n))
        val n2 = m.save(n, "요한복음 3장 묵상\n요 3:16", now)
        assertEquals("요한복음 3장 묵상", n2)
        assertFalse(File(dir, "$n.md").exists())
        val o = m.save(null, "요한복음 3장 묵상\n다른 메모", now)
        assertEquals("요한복음 3장 묵상 (2)", o)
        assertEquals(o, m.save(o, "요한복음 3장 묵상\n다른 메모 고침", now))
        assertNull(m.save(null, "   ", now))
        val d = m.save(null, "\n\n제목 없이 적은 글", now)
        assertEquals("제목 없이 적은 글", d)
        assertNull(m.save(d, "", now))
        assertFalse(File(dir, "$d.md").exists())
        assertTrue(dir.list()!!.none { it.endsWith(".tmp") })
        File(dir, "메모장에서.md").writeText("﻿한 줄\r\n두 줄")
        assertEquals("한 줄\n두 줄", m.get("메모장에서").text)
        assertEquals(Memos.Entry("없는 메모", "", false), m.get("없는 메모"))
        File(dir, ".hidden.md").writeText("x")
        val names = m.list().map { it.name }.toSet()
        assertEquals(setOf("요한복음 3장 묵상", "요한복음 3장 묵상 (2)", "메모장에서"), names)
    }

    @Test fun rejectsPathEscape() {
        val m = Memos(tmp.root)
        for (bad in listOf("../evil", "a/b", ".x", "")) {
            assertTrue(runCatching { m.get(bad) }.isFailure)
            assertTrue(runCatching { m.save(bad, "x") }.isFailure)
            assertTrue(runCatching { m.delete(bad) }.isFailure)
        }
        assertEquals("evil", m.save(null, "../../evil\n"))
        assertFalse(File(tmp.root.parentFile, "evil.md").exists())
    }
}
