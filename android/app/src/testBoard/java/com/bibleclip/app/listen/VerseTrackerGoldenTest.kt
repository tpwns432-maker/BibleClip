package com.bibleclip.app.listen

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.BeforeClass
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * VerseTracker(+VerseMatcher)가 원본 구절추적.py(+본문대조.py)와 똑같이 띄우는지 대조한다.
 * 정답 파일: bibleclip-board 저장소 testapp/tools/make_tracker_golden.py 로 뽑은 tracker_golden.json
 * (원본 자체 시험 + 새 포럼 시험 6편, 덩어리마다 중간 확인과 끝 처리). 본문은 원본과 같은 개역한글.
 */
class VerseTrackerGoldenTest {

    companion object {
        private lateinit var krv: VerseMatcher

        /** 저장소의 개역한글을 읽는다 (책 번호 순서 = RefParser.BOOKS 순서, 앱과 같음) */
        fun loadMatcher(file: File): VerseMatcher {
            DriverManager.getConnection("jdbc:sqlite:${file.absolutePath}").use { c ->
                val nums = c.createStatement().executeQuery("SELECT book_number FROM books ORDER BY book_number").use { rs ->
                    generateSequence { if (rs.next()) rs.getInt(1) else null }.toList()
                }
                val name = nums.zip(RefParser.BOOKS.map { it.first }).toMap()
                val rows = ArrayList<VerseMatcher.Row>()
                c.createStatement().executeQuery(
                    "SELECT book_number, chapter, verse, text FROM verses ORDER BY book_number, chapter, verse"
                ).use { rs ->
                    while (rs.next()) {
                        val b = name[rs.getInt(1)] ?: continue
                        rows.add(VerseMatcher.Row(b, rs.getInt(2), rs.getInt(3), VerseMatcher.verseText(rs.getString(4))))
                    }
                }
                return VerseMatcher(rows)
            }
        }

        @BeforeClass
        @JvmStatic
        fun setUp() {
            val root = File(System.getProperty("bibleclip.repoRoot") ?: "..")
            krv = loadMatcher(File(root, "bible_versions/KRV.SQLite3"))
        }
    }

    private fun data(name: String) = File("src/board/assets/listen/$name").readText(Charsets.UTF_8)

    private fun newParser(): RefParser {
        val vc = JSONObject(data("verse_counts.json")).getJSONObject("절수")
        val counts = vc.keys().asSequence().associateWith { k ->
            val a = vc.getJSONArray(k); (0 until a.length()).map { a.getInt(it) }
        }
        val va = JSONObject(data("variants_auto.json")).getJSONObject("변형")
        return RefParser(counts, va.keys().asSequence().associateWith { va.getString(it) })
    }

    private fun expected(a: JSONArray) = (0 until a.length()).map { i ->
        val p = a.getJSONArray(i); VerseTracker.Shown(p.getString(0), p.getString(1))
    }

    @Test
    fun matcherFindsReadVerse() {
        assertEquals(31103, krv.size)
        val hit = krv.find("므 세가 위에 나아갈 때 나이 12 세라 예루살렘에서 55년을 치리 하니", "열왕기하", 21).first()
        assertEquals(1, hit.verse)
    }

    @Test
    fun matchesPythonOriginal() {
        val golden = JSONArray(javaClass.getResource("/tracker_golden.json")!!.readText(Charsets.UTF_8))
        var chunks = 0
        var shown = 0
        for (b in 0 until golden.length()) {
            val bundle = golden.getJSONObject(b)
            val t = VerseTracker(newParser(), krv, rangeAdvance = bundle.getBoolean("범위넘기기"))
            val seq = bundle.getJSONArray("차례")
            for (i in 0 until seq.length()) {
                val c = seq.getJSONObject(i)
                val where = "${bundle.getString("이름")} #$i: ${c.getString("글")}"
                val mid = if (c.isNull("중간글")) emptyList() else t.interim(c.getString("중간글"))
                assertEquals("중간 $where", expected(c.getJSONArray("중간")), mid)
                val tail = if (c.isNull("넘기기글")) null else c.getString("넘기기글")
                val got = t.process(c.getString("글"), tail)
                assertEquals("처리 $where", expected(c.getJSONArray("처리")), got)
                chunks++
                shown += mid.size + got.size
            }
        }
        assertTrue(chunks > 4000)
        assertTrue(shown > 500)
    }
}
