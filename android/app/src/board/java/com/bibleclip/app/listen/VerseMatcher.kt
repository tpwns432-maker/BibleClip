package com.bibleclip.app.listen

import kotlin.math.ln

/**
 * 받아쓴 글을 성경 본문과 비교해 지금 읽는 절을 찾는다 — 자동 성경 자막 `본문대조.py`의 이식본.
 *
 * 비교: 글자 3개 묶음(3-gram)이 얼마나 겹치나. 흔한 묶음('하나님')보다 드문 묶음에 점수를 더 준다(idf).
 * 받아쓰기가 '므 세가'(므낫세가)처럼 틀려도 전체가 비슷하면 찾는다.
 *
 * 묶음은 글자 셋을 Long 하나로(16비트씩) 담고, 절마다 정렬된 LongArray 로 둔다 (메모리 절약).
 * 원본의 성경 전체 찾기(_전체_찾기)는 추적기가 쓰지 않아 옮기지 않았다.
 */
class VerseMatcher(rows: Iterable<Row>) {

    /** 성경 한 절. book 은 RefParser.BOOKS 의 이름 */
    data class Row(val book: String, val chapter: Int, val verse: Int, val text: String)

    /** 원본 (절, 절쪽_비율, 글쪽_비율, 겹친_점수) */
    data class Hit(val book: String, val chapter: Int, val verse: Int,
                   val verseRatio: Double, val textRatio: Double, val score: Double)

    private val books = ArrayList<String>()
    private val chapters = IntArrayList()
    private val verses = IntArrayList()
    private val grams = ArrayList<LongArray>()
    private val byChapter = HashMap<Pair<String, Int>, IntArrayList>()
    private val byBook = HashMap<String, IntArrayList>()
    private val byRef = HashMap<Triple<String, Int, Int>, Int>()
    private val idf = HashMap<Long, Double>()
    private val weight: DoubleArray

    init {
        val count = HashMap<Long, Int>()
        for (r in rows) {
            val i = books.size
            books.add(r.book); chapters.add(r.chapter); verses.add(r.verse)
            val g = gramsOf(clean(r.text))
            grams.add(g)
            byChapter.getOrPut(r.book to r.chapter) { IntArrayList() }.add(i)
            byBook.getOrPut(r.book) { IntArrayList() }.add(i)
            byRef[Triple(r.book, r.chapter, r.verse)] = i
            for (k in g) count[k] = (count[k] ?: 0) + 1
        }
        val total = books.size.toDouble()
        for ((k, n) in count) idf[k] = ln(total / n)
        weight = DoubleArray(grams.size) { i -> sum(grams[i]).let { if (it == 0.0) 1.0 else it } }
    }

    val size get() = books.size

    private fun sum(g: LongArray): Double {
        var s = 0.0
        for (k in g) s += idf[k] ?: 0.0
        return s
    }

    /** 찾기(글, 책, 장) — 장이 없으면 그 책 전체. 좋은 순서로 [limit]개 */
    fun find(text: String, book: String, chapter: Int? = null, limit: Int = 5): List<Hit> {
        val heard = gramsOf(clean(text))
        if (heard.isEmpty()) return emptyList()
        val heardWeight = sum(heard).let { if (it == 0.0) 1.0 else it }
        val cand = (if (chapter != null) byChapter[book to chapter] else byBook[book]) ?: return emptyList()
        val out = ArrayList<Hit>()
        for (j in 0 until cand.size) {
            val i = cand[j]
            val score = overlap(heard, grams[i])
            if (score < 0) continue
            out.add(Hit(books[i], chapters[i], verses[i], score / weight[i], score / heardWeight, score))
        }
        out.sortByDescending { it.score }   // 안정 정렬: 같은 점수면 성경 순서 (원본 sort 와 같음)
        return if (out.size > limit) out.subList(0, limit) else out
    }

    fun has(book: String, chapter: Int, verse: Int) = byRef.containsKey(Triple(book, chapter, verse))

    /** 절_찾기: 정해 둔 절들만 비교한다. 좋은 순서 (같은 점수면 준 순서) */
    fun findVerses(text: String, refs: List<Triple<String, Int, Int>>): List<Hit> {
        val heard = gramsOf(clean(text))
        if (heard.isEmpty()) return emptyList()
        val heardWeight = sum(heard).let { if (it == 0.0) 1.0 else it }
        val out = ArrayList<Hit>()
        for (r in refs) {
            val i = byRef[r] ?: continue
            val score = overlap(heard, grams[i])
            if (score <= 0.0) continue   // 원본: 점수가 0이면 뺀다
            out.add(Hit(books[i], chapters[i], verses[i], score / weight[i], score / heardWeight, score))
        }
        out.sortByDescending { it.score }
        return out
    }

    /** 겹친 묶음의 idf 합. 겹친 것이 없으면 -1 (원본: 겹침이 없으면 후보에서 뺌) */
    private fun overlap(a: LongArray, b: LongArray): Double {
        var i = 0; var j = 0; var s = 0.0; var any = false
        while (i < a.size && j < b.size) {
            when {
                a[i] < b[j] -> i++
                a[i] > b[j] -> j++
                else -> { s += idf[a[i]] ?: 0.0; any = true; i++; j++ }
            }
        }
        return if (any) s else -1.0
    }

    companion object {
        private val TAG_RE = Regex("<[^>]+>")
        private val NOT_KO_NUM = Regex("[^가-힣0-9]")

        /** 원본 정리(): 표시(<pb/> 등)와 띄어쓰기·문장부호를 뺀 한글·숫자만 */
        fun clean(s: String): String = NOT_KO_NUM.replace(TAG_RE.replace(s, ""), "")

        /** 본문 DB 글 정리: 개역개정의 소제목 <n>[…]</n>·각주 <f>…</f>는 읽지 않는 글이라 내용째 뺀다 */
        private val NOTE_RE = Regex("<n>.*?</n>|<f>.*?</f>")
        fun verseText(s: String): String = NOTE_RE.replace(s, "")

        /** 글자 3개 묶음들 (정렬, 겹침 없음) */
        fun gramsOf(s: String): LongArray {
            if (s.length < 3) return LongArray(0)
            val set = HashSet<Long>()
            for (i in 0..s.length - 3) {
                set.add((s[i].code.toLong() shl 32) or (s[i + 1].code.toLong() shl 16) or s[i + 2].code.toLong())
            }
            return set.toLongArray().also { it.sort() }
        }
    }

    /** 작은 Int 목록 (박싱 없이) */
    private class IntArrayList {
        private var a = IntArray(16)
        var size = 0
            private set
        fun add(v: Int) {
            if (size == a.size) a = a.copyOf(size * 2)
            a[size++] = v
        }
        operator fun get(i: Int) = a[i]
    }
}
