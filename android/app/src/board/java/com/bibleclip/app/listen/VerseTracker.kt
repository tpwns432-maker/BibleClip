package com.bibleclip.app.listen

/**
 * 말 한 덩어리마다 화면에 무엇을 띄울지 정한다 — 자동 성경 자막 `구절추적.py`의 이식본.
 *
 *  1) 주소: "요한복음 3장 16절", "12절을 보시지요"            -> RefParser 로 찾는다
 *  2) 넘기기: 띄운 뒤 강사가 본문을 읽어 나가면 읽는 절로 넘긴다 (지금 장 안에서만, 앞으로만)
 *  3) 바로잡기: 숫자를 잘못 들었을 때, 같은 책 다른 장의 본문을 아주 비슷하게 읽으면 그 장으로 고친다
 *  4) 책 바로잡기: 책 없이 "2장 9절"만 말하면 그 장·절이 있는 모든 책을 후보로 두고, 이어 읽는 본문이
 *     다른 책의 그 절과 확실히 더 맞으면 그 책으로 (기억 중인 책에 없는 장이라 버린 것도)
 *  ※ 책 전체·성경 전체에서 본문만으로 찾는 것은 하지 않는다 (원본과 같음)
 *
 * 원본의 소리 확인(후보글들)은 빔 탐색이 없어 옮기지 않았다.
 * [matcher] 를 바꾸면 다른 역본(개역개정 등)의 본문으로 따라간다.
 */
class VerseTracker(
    val parser: RefParser,
    @Volatile var matcher: VerseMatcher?,
    var rangeAdvance: Boolean = true,       // 범위("44:9-23")가 떠 있을 때 읽는 절로 넘길지
) {
    data class Shown(val ref: String, val reason: String)   // reason: 주소 / 넘기기 / 바로잡기 / 장 바로잡기

    private data class Cur(val book: String, val chapter: Int, val verse: Int, val end: Int?)

    private var current: Cur? = null
    private class Candidates(val refs: List<Triple<String, Int, Int>>, val shownBook: String?, var left: Int)
    private var candidates: Candidates? = null
    private var last: String? = null
    /** 이번 덩어리에서 해석기가 찾은 것 전부 (장 알림 포함) — 화면에서 장으로 옮길 때 쓴다 */
    var lastParsed: List<RefParser.Found> = emptyList()
        private set

    private fun show(book: String, chapter: Int, verse: Int, end: Int? = null): String {
        current = Cur(book, chapter, verse, end)
        parser.prev = book to chapter
        return "$book $chapter:$verse" + (if (end != null) "-$end" else "")
    }

    private fun isShown(book: String, chapter: Int, verse: Int): Boolean {
        val c = current ?: return false
        if (!(book == c.book && chapter == c.chapter)) return false
        if (c.end != null && !rangeAdvance) return verse in c.verse..c.end
        return verse == c.verse && c.end == null
    }

    /** 바로 앞에 내보낸 것과 같은 주소는 빼고 내보낸다 */
    private fun filter(list: List<Shown>): List<Shown> {
        val out = ArrayList<Shown>()
        for (s in list) if (s.ref != last) { out.add(s); last = s.ref }
        return out
    }

    private fun sure(hits: List<VerseMatcher.Hit>): VerseMatcher.Hit? {
        if (hits.isEmpty()) return null
        if (hits.size == 1 || hits[0].score >= GAP * hits[1].score) return hits[0]
        val a = hits[0]; val b = hits[1]
        if (a.book == b.book && a.chapter == b.chapter && kotlin.math.abs(a.verse - b.verse) == 1) {
            return if (a.verse > b.verse) a else b
        }
        return null
    }

    /** 말 한 덩어리가 끝났을 때. tail: 덩어리 끝부분(마지막 몇 초)을 받아쓴 글 (중간 확인을 했을 때) */
    fun process(text: String, tail: String? = null): List<Shown> = filter(processInner(text, tail))

    private fun processInner(text: String, tail: String?): List<Shown> {
        val shown = ArrayList<Shown>()
        lastParsed = parser.findAll(text)
        val found = lastParsed.filter { it.kind == "절" }.map { it.ref }
        val shapes = parser.shapes
        for (i in 0 until minOf(found.size, shapes.size)) {   // 원본 zip(찾음, 모양들)
            var ref = found[i]
            var reason = "주소"
            if (shapes[i] == "절" && useText(text)) {
                val fixed = fixChapterByVerse(ref, text)
                if (fixed != null) { ref = fixed; reason = "장 바로잡기" }
            }
            val m = ADDR_RE.matchEntire(ref)!!
            current = Cur(m.groupValues[1], m.groupValues[2].toInt(), m.groupValues[3].toInt(),
                m.groupValues[4].ifEmpty { null }?.toInt())
            shown.add(Shown(ref, reason))
        }
        setCandidates(found, shown)
        if (!useText(text)) return shown
        candidateBook(text)?.let { return shown + it }
        // 주소를 말한 덩어리는 그 주소를 믿는다 (단 긴 덩어리는 끝부분으로 넘기기를 본다)
        if (shown.isNotEmpty() && tail == null) return shown
        val adv = advance(if (tail != null && useText(tail)) tail else text)
        if (adv != null) return shown + adv
        if (shown.isNotEmpty()) return shown
        return shown + correct(text)
    }

    /** 이 강의에서 기억한 책마다 점수: 최근일수록, 자주 나올수록 높다 */
    private fun bookScores(): Map<String, Double> {
        val out = HashMap<String, Double>()
        val r = parser.recentList
        for (age in r.indices) {
            val b = r[r.size - 1 - age].first
            out[b] = (out[b] ?: 0.0) + Math.pow(BOOK_DECAY, age.toDouble())
        }
        return out
    }

    private fun setCandidates(found: List<String>, shown: List<Shown>) {
        candidates?.let { c -> c.left--; if (c.left <= 0) candidates = null }
        val rec = parser.bookless.filter { it.chapter != null && it.chapter != 0 && it.verse != null && it.verse != 0 }
        if (rec.isEmpty()) {
            if (found.isNotEmpty()) candidates = null   // 책까지 말한 새 주소
            return
        }
        val m = matcher ?: run { candidates = null; return }
        val last = rec.last()
        val ch = last.chapter!!; val v = last.verse!!
        val lastVerse = maxOf(last.end ?: v, v) + 1   // 이어 읽는 다음 절까지
        val refs = ArrayList<Triple<String, Int, Int>>()
        for ((b, _) in RefParser.BOOKS) for (x in v..lastVerse) if (m.has(b, ch, x)) refs.add(Triple(b, ch, x))
        val shownBook = if (last.chosen != null && shown.isNotEmpty()) last.chosen else null
        candidates = if (refs.isNotEmpty()) Candidates(refs, shownBook, CAND_CHUNKS) else null
    }

    private fun candidateBook(text: String): List<Shown>? {
        val c = candidates ?: return null
        val hits = matcher!!.findVerses(text, c.refs)
        if (hits.isEmpty()) return null
        val best = hits[0]
        if (best.book == c.shownBook) {
            if (best.verseRatio >= CAND_KNOWN_RATIO && best.score >= CAND_KNOWN_SCORE) candidates = null   // 띄운 책이 맞다
            return null
        }
        val second = hits.filter { it.book != best.book }.maxOfOrNull { it.score } ?: 0.0
        val known = bookScores().containsKey(best.book)
        val ratio = if (known) CAND_KNOWN_RATIO else CAND_NEW_RATIO
        val score = if (known) CAND_KNOWN_SCORE else CAND_NEW_SCORE
        if (best.verseRatio >= ratio && best.score >= score && best.score >= GAP_BOOK * maxOf(second, 1.0)) {
            candidates = null
            parser.versesRead = true
            return listOf(Shown(show(best.book, best.chapter, best.verse), "책 바로잡기"))
        }
        return null
    }

    /** 말하는 도중(1초마다) 방금 몇 초의 글로 넘기기만 본다 */
    fun interim(text: String): List<Shown> {
        if (!useText(text)) return emptyList()
        return filter(advance(text) ?: emptyList())
    }

    private fun useText(text: String) =
        matcher != null && VerseMatcher.clean(text).length >= MIN_CHARS && parser.prev != null

    /** 지금 장 안에서 방금 읽은 절. 확실히 못 찾으면 null, 찾았는데 이미 떠 있으면 [] */
    private fun advance(text: String): List<Shown>? {
        val (book, ch) = parser.prev ?: return null
        val c = current
        if (ch == null || ch == 0 || c == null || c.book != book || c.chapter != ch) return null
        val one = sure(matcher!!.find(text, book, ch)) ?: return null
        if (!(maxOf(one.verseRatio, one.textRatio) >= ADV_RATIO && one.score >= ADV_SCORE)) return null
        if (isShown(book, one.chapter, one.verse)) return emptyList()
        // 앞으로만 넘긴다 (뒤로 가는 것은 대부분 앞 절을 인용하며 설명하는 것)
        val now = if (!(c.end != null && rangeAdvance)) c.verse else c.verse - 1
        if (one.verse <= now) return emptyList()
        return listOf(Shown(show(book, one.chapter, one.verse), "넘기기"))
    }

    /** '34절'처럼 절만 말했을 때 같은 덩어리 본문이 같은 책 다른 장의 같은 절과 확실히 더 비슷하면 그 장으로 */
    private fun fixChapterByVerse(ref: String, text: String): String? {
        val m = ADDR_RE.matchEntire(ref) ?: return null
        if (m.groupValues[4].isNotEmpty()) return null
        val book = m.groupValues[1]; val ch = m.groupValues[2].toInt(); val v = m.groupValues[3].toInt()
        val hits = matcher!!.find(text, book, null, 40)
        val nowScore = hits.firstOrNull { it.chapter == ch && it.verse == v }?.score ?: 0.0
        val others = hits.filter { it.verse == v && it.chapter != ch }
        if (others.isEmpty()) return null
        val best = others.maxByOrNull { it.score }!!
        if (best.verseRatio >= CH_FIX_VERSE && best.score >= CH_FIX_SCORE && best.score >= GAP_CH * maxOf(nowScore, 1.0)) {
            parser.prev = book to best.chapter
            return "$book ${best.chapter}:$v"
        }
        return null
    }

    /** 같은 책 다른 장의 본문을 아주 비슷하게 읽음 (숫자를 잘못 들었을 때) */
    private fun correct(text: String): List<Shown> {
        val (book, ch) = parser.prev ?: return emptyList()
        val one = sure(matcher!!.find(text, book)) ?: return emptyList()
        if (one.verseRatio >= FIX_VERSE && one.textRatio >= FIX_TEXT && one.score >= FIX_SCORE) {
            if (one.chapter != ch && !isShown(book, one.chapter, one.verse)) {
                return listOf(Shown(show(book, one.chapter, one.verse), "바로잡기"))
            }
        }
        return emptyList()
    }

    companion object {
        private const val MIN_CHARS = 15        // 이보다 짧은 말은 본문 대조를 하지 않는다
        private const val ADV_RATIO = 0.5       // 넘기기: 들은 글이 그 절과 이만큼 겹쳐야
        private const val ADV_SCORE = 8.0
        private const val FIX_VERSE = 0.6       // 바로잡기 (같은 책 다른 장): 훨씬 엄격하게
        private const val FIX_TEXT = 0.4
        private const val FIX_SCORE = 15.0
        private const val GAP = 1.3             // 1등이 2등보다 이만큼 더 비슷해야 믿는다
        private const val CH_FIX_VERSE = 0.4    // 절만 말했을 때 본문으로 장 바로잡기
        private const val CH_FIX_SCORE = 10.0
        private const val GAP_CH = 1.5
        private const val CAND_CHUNKS = 4       // 책 후보: 주소를 말한 덩어리부터 이만큼 본다
        private const val CAND_KNOWN_RATIO = 0.5   // 이 강의에서 이름을 말한 책 (넘기기 수준)
        private const val CAND_KNOWN_SCORE = 8.0
        private const val CAND_NEW_RATIO = 0.6     // 이름을 말하지 않은 책 (더 엄격)
        private const val CAND_NEW_SCORE = 15.0
        private const val GAP_BOOK = 1.5        // 다른 책 후보들보다 이만큼 더 비슷해야
        private const val BOOK_DECAY = 0.8      // 책 점수: 최근에 기억한 (책, 장)마다 0.8^(얼마 전)
        private val ADDR_RE = Regex("^(.+) (\\d+):(\\d+)(?:-(\\d+))?$")
    }
}
