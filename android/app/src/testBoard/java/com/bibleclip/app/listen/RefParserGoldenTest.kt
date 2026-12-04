package com.bibleclip.app.listen

import org.json.JSONObject
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/**
 * RefParser가 원본 구절해석.py와 똑같이 찾는지 대조한다.
 * 정답 파일: bibleclip-board 저장소 testapp/tools/make_parser_golden.py로 뽑은 parser_golden.json
 * (원본 자체 시험 문장 + 새 포럼 시험 6편 받아쓰기 덩어리를 차례대로 넣은 결과)
 */
class RefParserGoldenTest {
    private fun data(name: String) = File("src/board/assets/listen/$name").readText(Charsets.UTF_8)

    private fun newParser(): RefParser {
        val vc = JSONObject(data("verse_counts.json")).getJSONObject("절수")
        val counts = vc.keys().asSequence().associateWith { k ->
            val a = vc.getJSONArray(k); (0 until a.length()).map { a.getInt(it) }
        }
        val va = JSONObject(data("variants_auto.json")).getJSONObject("변형")
        val variants = va.keys().asSequence().associateWith { va.getString(it) }
        return RefParser(counts, variants)
    }

    @Test
    fun numbers() {
        assertEquals(16, RefParser.toNumber("십육"))
        assertEquals(31, RefParser.toNumber("3십1"))
        assertEquals(150, RefParser.toNumber("백오십"))
        assertEquals(null, RefParser.toNumber("칠륙"))
        assertEquals(11, RefParser.toNumber("십읽"))
    }

    @Test
    fun matchesPythonOriginal() {
        val golden = JSONArray(javaClass.classLoader!!.getResource("parser_golden.json")!!.readText(Charsets.UTF_8))
        val diffs = ArrayList<String>()
        var total = 0
        for (b in 0 until golden.length()) {
            val bundle = golden.getJSONObject(b)
            val p = newParser()
            val seq = bundle.getJSONArray("차례")
            for (i in 0 until seq.length()) {
                val step = seq.getJSONObject(i)
                val text = step.getString("글")
                val want = step.getJSONArray("찾음").let { a -> (0 until a.length()).map { a.getJSONArray(it).let { x -> "${x.getString(0)}|${x.getString(1)}" } } }
                val got = p.findAll(text).map { "${it.kind}|${it.ref}" }
                total++
                if (want != got && diffs.size < 30) diffs.add("[${bundle.getString("이름")} #$i] $text\n   원본 $want\n   이식 $got")
            }
        }
        assertEquals("덩어리 ${total}개 중 다름:\n" + diffs.joinToString("\n"), 0, diffs.size)
    }
}
