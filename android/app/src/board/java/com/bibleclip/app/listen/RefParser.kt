package com.bibleclip.app.listen

import java.util.regex.Matcher
import java.util.regex.Pattern

/**
 * 자동 성경 자막의 구절해석.py(구절해석기.전부_찾기)를 Kotlin으로 옮긴 것.
 *
 * 받아쓴 긴 말(강의) 속에서 성경 구절을 나온 순서대로 찾는다. 덩어리 사이 상태(직전 책·장 등)를 이어 간다.
 *   "열왕기하 21장을 보도록 하겠습니다" -> [장 "열왕기하 21장"]
 *   "12절을 보시지요"                   -> [절 "열왕기하 21:12"]
 *
 * 원본과 똑같이 동작해야 한다: 원본을 고치면 tools/make_parser_golden.py로 정답 파일을 다시 뽑고
 * RefParserGoldenTest가 통과하도록 여기를 맞춘다. 정규식 순서·조건 순서가 결과를 바꾸니 함부로 바꾸지 않는다.
 * (Java 정규식의 이름 붙은 묶음은 영문만 되므로 이름만 영문으로 바꿨다.)
 */
class RefParser(
    verseCounts: Map<String, List<Int>>,   // 절수.json: 책 -> 장별 절 수
    autoVariants: Map<String, String>,     // 변형_자동.json: 자동으로 캔 책 이름 변형
) {
    data class Found(val kind: String, val ref: String)  // kind: "장" 또는 "절"

    // ── 오늘 본문 (운영자가 정해 두는 것, 선택) ──
    var today: Pair<String, Int?>? = null
        private set

    fun setToday(t: Pair<String, Int?>?) {
        today = t
        if (t != null) prev = t
    }

    // ── 상태 ──
    private var listEnd = 0                              // _나열끝
    private var fromWait: Triple<String, Int, Int>? = null  // 부터대기
    private val recent = ArrayList<Pair<String, Int?>>()     // 최근 (최대 30)
    /** 최근에 기억한 (책, 장), 오래된 것부터 — 구절 추적이 책 점수를 매긴다 */
    val recentList: List<Pair<String, Int?>> get() = recent
    var prev: Pair<String, Int?>? = null                     // 직전
        set(v) {   // 구절 추적기도 띄운 장을 기억시킨다
            field = v
            if (v != null) {
                recent.add(v)
                while (recent.size > 30) recent.removeAt(0)
            }
        }
    private var saidBook: Pair<String, Int>? = null          // 말한책 (책, 남은 덩어리)
    private var saidChapter: Triple<String, Int, Int>? = null  // 말한장
    private var announced: Triple<String, Int, Int>? = null    // 알린장
    var versesRead = false                                   // 절읽음: 기억 중인 책에서 절을 읽었는가
    /** 책없는장절: 이번 덩어리에서 책 없이 말한 장·절 (구절 추적이 다른 책 후보를 본문으로 확인한다) */
    data class Bookless(val chapter: Int?, val verse: Int?, val end: Int?, val chosen: String?)
    var bookless: List<Bookless> = emptyList()
        private set
    var shapes: List<String> = emptyList()                   // 모양들
        private set

    private val verseCounts = verseCounts

    private val variantRegex: Pattern? = if (autoVariants.isEmpty()) null else Pattern.compile(
        "(" + autoVariants.keys.sortedByDescending { it.length }.joinToString("|") { Pattern.quote(it) } +
            ")(?=[0-9일이삼사오육륙칠팔구십백])"
    )
    private val autoVariants = autoVariants

    // ── 별칭·숫자 ──
    private fun replaceAliases(s0: String): String {
        var s = s0
        variantRegex?.let { re -> s = replaceAll(re, s) { m -> autoVariants[m.group(1)!!]!! } }
        return replaceAll(ALIAS_RE, s) { m -> ALIASES[m.group()] ?: WITHOUT_JOHN[m.group()]!! }
    }

    private fun verseEnd(book: String, ch: Int): Int {
        val list = verseCounts[book]
        return if (!list.isNullOrEmpty() && ch in 1..list.size) list[ch - 1] else MAX_VERSE
    }

    private fun make(book: String, ch: Int?, vs: Int?, end: Int?): Pair<String, Pair<String, Int?>>? {
        if (ch == null || vs == null || ch !in 1..CHAPTERS.getValue(book)) return null
        val last = verseEnd(book, ch)
        if (vs !in 1..last) return null
        if (end != null && !(vs < end && end <= last)) return null
        val ref = "$book $ch:$vs" + (if (end != null && end != 0) "-$end" else "")
        return ref to (book to ch)
    }

    private fun chapterBook(ch: Int?): String {  // _장_책
        saidBook?.let { return it.first }
        val p = prev!!
        if (p.second == null) return p.first
        if (ch != null && ch != 0 && p.second != null && p.second != 0 &&
            (ch - p.second!!) in 0..2 && ch <= CHAPTERS.getValue(p.first)
        ) return p.first
        for (i in recent.indices.reversed()) {
            if (recent[i].second == ch) return recent[i].first
        }
        val t = today
        if (t != null && ch != null && ch != 0 && ch > CHAPTERS.getValue(p.first) && ch <= CHAPTERS.getValue(t.first)) {
            return t.first
        }
        // 강의에서는: 기억 중인 책에 그 장이 없고 그 책에서 아직 절을 읽지 않았으면(곁가지로 든 책)
        // 최근에 본 책 중 그 장이 있는 책 (이사야 48장 중 "신명기 29장"을 든 뒤 "42장 18절")
        if (!versesRead && ch != null && ch != 0 && ch > CHAPTERS.getValue(p.first)) {
            for (i in recent.indices.reversed()) {
                if (ch <= CHAPTERS.getValue(recent[i].first)) return recent[i].first
            }
        }
        return p.first
    }

    private fun fixAnnounced(book: String, ch: Int?): Int? {  // _알린장_맞추기
        val a = announced
        if (!(a != null && ch != null && ch != 0 && book == a.first && ch != a.second)) return ch
        val x = ch.toString()
        val y = a.second.toString()
        val changed = x.length == y.length && x.length >= 2 && x.last() == y.last() &&
            x.zip(y).count { (p, q) -> p != q } == 1
        return if (changed) a.second else ch
    }

    private fun end2(vsText: String?, endText: String?, s: String, endPos: Int): Int? {  // _끝2
        listEnd = 0
        val first = num(vsText)
        var cur = if (!endText.isNullOrEmpty()) num(endText) else first
        val lm = LIST_RE.matcher(s).region(endPos, s.length)
        if (!lm.lookingAt()) return if (cur != first) cur else null
        val nm = LIST_NUM_RE.matcher(s).region(endPos, lm.end())
        while (nm.find()) {
            val n = num(nm.group(1))
            if (cur == null || n != cur + 1) break
            cur = n
            listEnd = nm.end()
        }
        return if (cur != first) cur else null
    }

    /** 전부_찾기: 한 덩어리 글에서 구절을 모두 찾는다. */
    fun findAll(text: String): List<Found> {
        val s = fixBooks(replaceAliases(PUNCT_RE.matcher(text).replaceAll("")), prev)
        val found = ArrayList<Found>()
        val shapeList = ArrayList<String>()
        val booklessList = ArrayList<Bookless>()
        bookless = booklessList
        val wait = fromWait
        fromWait = null
        if (s.length >= 2) {
            saidBook = saidBook?.let { if (it.second > 1) it.first to it.second - 1 else null }
            saidChapter = saidChapter?.let { if (it.third > 1) Triple(it.first, it.second, it.third - 1) else null }
            announced = announced?.let { if (it.third > 1) Triple(it.first, it.second, it.third - 1) else null }
        }
        if (s.length <= SHORT_CHUNK && !DIGIT_RE.matcher(s).find()) {
            val bm = BOOK_START_RE.matcher(s)
            if (bm.lookingAt()) saidBook = bm.group() to SAID_BOOK_CHUNKS
        }
        var pos = 0
        val m = ALL_RE.matcher(s)
        while (true) {
            if (pos > s.length || !m.find(pos)) break
            pos = m.end()
            val kind = KINDS.first { m.group(it) != null }
            val result: Pair<String, Pair<String, Int?>>?
            when {
                kind == "kABCV" -> {
                    val b = m.req("aB")
                    result = make(b, fixAnnounced(b, num(m.group("aC"))), num(m.group("aV")),
                        end2(m.group("aV"), m.group("aE"), s, m.end()))
                }
                kind == "kBV" && CHAPTERS.getValue(m.req("bB")) == 1 -> {
                    result = make(m.req("bB"), 1, num(m.group("bV")), end2(m.group("bV"), m.group("bE"), s, m.end()))
                }
                kind == "kBC" -> {
                    val b = m.req("cB")
                    val ch = num(m.group("cC"))
                    if (ch != null && ch in 1..CHAPTERS.getValue(b)) {
                        prev = b to ch
                        saidBook = null
                        saidChapter = null
                        announced = Triple(b, ch, ANNOUNCED_CHUNKS)
                        versesRead = false
                        found.add(Found("장", "$b $ch" + if (b == "시편") "편" else "장"))
                    }
                    continue
                }
                kind == "kBEnd" && (inWord(s, m.start(), m.req("hB")) ||
                    (m.group().substring(m.req("hB").length) in setOf("", "요", "이요") && s.length > SHORT_CHUNK)) -> continue
                kind == "kBOnly" -> {
                    prev = m.req("fB") to null
                    saidBook = m.req("fB") to SAID_BOOK_CHUNKS
                    versesRead = false
                    continue
                }
                kind == "kBEnd" -> {
                    saidBook = m.req("hB") to SAID_BOOK_CHUNKS
                    continue
                }
                kind == "kCOnly" -> {
                    val ch = num(m.group("gC"))
                    val sb = saidBook
                    if (sb != null) {
                        val b = sb.first
                        if (ch != null && ch in 1..CHAPTERS.getValue(b)) {
                            prev = b to ch
                            saidBook = null
                            announced = Triple(b, ch, ANNOUNCED_CHUNKS)
                            versesRead = false
                            found.add(Found("장", "$b $ch" + if (b == "시편") "편" else "장"))
                        }
                    } else if (prev != null) {
                        val b = chapterBook(ch)
                        if (ch != null && ch in 1..CHAPTERS.getValue(b)) saidChapter = Triple(b, ch, SAID_CHAPTER_CHUNKS)
                    }
                    continue
                }
                kind == "kCV" && prev != null -> {
                    val ch = num(m.group("dC"))
                    val b = chapterBook(ch)
                    val vs = num(m.group("dV"))
                    val end = end2(m.group("dV"), m.group("dE"), s, m.end())
                    result = make(b, fixAnnounced(b, ch), vs, end)
                    booklessList.add(Bookless(ch, vs, end, result?.second?.first))
                }
                kind == "kV" && ((prev != null && prev!!.second != null && prev!!.second != 0) || saidChapter != null) -> {
                    val base: Pair<String, Int?> = saidChapter?.let { it.first to it.second } ?: prev!!
                    val vs = num(m.group("eV"))
                    val end = end2(m.group("eV"), m.group("eE"), s, m.end())
                    result = if (end == null && s.startsWith("까지", m.end()) && wait != null &&
                        wait.first == base.first && wait.second == base.second && vs != null && wait.third < vs
                    ) make(wait.first, wait.second, wait.third, vs)
                    else make(base.first, base.second, vs, end)
                    if (saidChapter != null) booklessList.add(Bookless(base.second, vs, end, result?.second?.first))
                }
                else -> continue
            }
            if (result != null) {
                val ref = result.first
                prev = result.second
                saidBook = null
                saidChapter = null
                versesRead = true
                found.add(Found("절", ref))
                shapeList.add(SHAPE_NAMES.getValue(kind))
                pos = maxOf(pos, listEnd)
                val am = ADDR_RE.matcher(ref)
                fromWait = if (am.matches() && s.startsWith("부터", pos)) {
                    Triple(am.group(1)!!, am.group(2)!!.toInt(), am.group(3)!!.toInt())
                } else null
            }
        }
        shapes = shapeList
        return found
    }

    companion object {
        // ── 성경 66권 (개역개정 이름, 장 수) — 원본 순서 그대로 ──
        val BOOKS: List<Pair<String, Int>> = listOf(
            "창세기" to 50, "출애굽기" to 40, "레위기" to 27, "민수기" to 36, "신명기" to 34, "여호수아" to 24,
            "사사기" to 21, "룻기" to 4, "사무엘상" to 31, "사무엘하" to 24, "열왕기상" to 22, "열왕기하" to 25,
            "역대상" to 29, "역대하" to 36, "에스라" to 10, "느헤미야" to 13, "에스더" to 10, "욥기" to 42,
            "시편" to 150, "잠언" to 31, "전도서" to 12, "아가" to 8, "이사야" to 66, "예레미야" to 52,
            "예레미야애가" to 5, "에스겔" to 48, "다니엘" to 12, "호세아" to 14, "요엘" to 3, "아모스" to 9,
            "오바댜" to 1, "요나" to 4, "미가" to 7, "나훔" to 3, "하박국" to 3, "스바냐" to 3,
            "학개" to 2, "스가랴" to 14, "말라기" to 4, "마태복음" to 28, "마가복음" to 16, "누가복음" to 24,
            "요한복음" to 21, "사도행전" to 28, "로마서" to 16, "고린도전서" to 16, "고린도후서" to 13,
            "갈라디아서" to 6, "에베소서" to 6, "빌립보서" to 4, "골로새서" to 4, "데살로니가전서" to 5,
            "데살로니가후서" to 3, "디모데전서" to 6, "디모데후서" to 4, "디도서" to 3, "빌레몬서" to 1,
            "히브리서" to 13, "야고보서" to 5, "베드로전서" to 5, "베드로후서" to 3, "요한일서" to 5, "요한이서" to 1,
            "요한삼서" to 1, "유다서" to 1, "요한계시록" to 22,
        )
        val CHAPTERS: Map<String, Int> = LinkedHashMap<String, Int>().apply { BOOKS.forEach { put(it.first, it.second) } }

        // 별칭 (원본과 같은 넣은 순서: '서' 붙인 부름말 먼저, 그다음 받아쓰기 엔진이 실제로 쓴 것)
        val ALIASES: Map<String, String> = LinkedHashMap<String, String>().apply {
            BOOKS.forEach { (n, _) -> if (!n.endsWith("서")) put(n + "서", n) }
            putAll(linkedMapOf(
                "예레미아" to "예레미야",
                "요한1서" to "요한일서", "요한2서" to "요한이서", "요한3서" to "요한삼서",
                "요한의서" to "요한이서",
                "이사에서" to "이사야",
                "이사여서" to "이사야", "이사야수" to "이사야", "이사수" to "이사야",
                "나음서" to "나훔",
                "역대야" to "역대하", "역대가" to "역대하",
                "11개하" to "열왕기하", "11개상" to "열왕기상",
                "요마서" to "로마서", "로마마소" to "로마서", "로마소" to "로마서",
                "신명희" to "신명기",
                "요한계속" to "요한계시록",
                "야보서" to "야고보서", "야구보서" to "야고보서", "야곱서" to "야고보서",
                "야곱보서" to "야고보서", "야곱부서" to "야고보서", "야곱고보서" to "야고보서", "야고서" to "야고보서",
                "빌리포서" to "빌립보서", "빌리보서" to "빌립보서", "빌리버서" to "빌립보서", "일리보서" to "빌립보서",
                "골로세서" to "골로새서", "홀로세서" to "골로새서",
            ))
        }
        private val WITHOUT_JOHN = mapOf("계시록" to "요한계시록", "일서" to "요한일서", "이서" to "요한이서", "삼서" to "요한삼서")
        private val ALIAS_RE: Pattern = Pattern.compile(
            ALIASES.keys.sortedByDescending { it.length }.joinToString("|") +
                "|(?<!요한)계시록|(?<!요한)(?:일서|이서|삼서)(?=[0-9])"
        )

        private const val MAX_VERSE = 176
        private const val SAID_BOOK_CHUNKS = 3     // 말한책_덩어리
        private const val SHORT_CHUNK = 12         // _짧은덩어리
        private const val ANNOUNCED_CHUNKS = 3     // 알린장_덩어리
        private const val SAID_CHAPTER_CHUNKS = 3  // 말한장_덩어리

        private val DIGITS = mapOf(
            '영' to 0, '공' to 0, '일' to 1, '이' to 2, '삼' to 3, '사' to 4, '오' to 5,
            '육' to 6, '륙' to 6, '칠' to 7, '팔' to 8, '구' to 9,
        )
        private val NUM_PIECE_RE: Pattern = Pattern.compile("[0-9]+|.")

        /** 숫자로: '십육' -> 16, '3십1' -> 31, '칠륙' -> null */
        fun toNumber(t0: String): Int? {
            if (t0.isNotEmpty() && t0.all { it in '0'..'9' }) return clampNum(t0)
            val t = t0.replace("읽", "일").replace("서", "십").replace("실", "십")
            var sum = 0L
            var cur: Long? = null
            val pm = NUM_PIECE_RE.matcher(t)
            while (pm.find()) {
                val p = pm.group()
                val isNum = p[0] in '0'..'9'
                if (isNum || (p.length == 1 && p[0] in DIGITS)) {
                    if (cur != null) return null
                    cur = if (isNum) clampNum(p).toLong() else DIGITS.getValue(p[0]).toLong()
                } else if (p == "십" || p == "백") {
                    sum += (cur ?: 1L) * (if (p == "십") 10L else 100L)
                    cur = null
                } else return null
            }
            return (sum + (cur ?: 0L)).coerceAtMost(BIG.toLong()).toInt()
        }

        private const val BIG = 1_000_000_000
        private fun clampNum(d: String): Int = d.trimStart('0').let { if (it.length > 9) BIG else (it.ifEmpty { "0" }).toInt() }

        private fun num(t: String?): Int? = if (t.isNullOrEmpty()) null else toNumber(t)

        // ── 정규식 (원본 그대로) ──
        val BOOK_LIST: List<String> = BOOKS.map { it.first }.sortedByDescending { it.length }  // 긴 이름 먼저
        private val BOOK_ALT = BOOK_LIST.joinToString("|")
        private const val NUM = "[일이삼사오육륙칠팔구십백영공읽서실0-9]+"
        private const val RANGE_GAP = "(?:는|은)?[^0-9일이삼사오육륙칠팔구십백절장]{0,3}?"
        private const val CH = "(?:장|편|상)"
        private const val GAP = "[^0-9일이삼사오육륙칠팔구십백]{0,6}?"
        private const val JOSA = "(?:에서는|에서|에는|의|에)?"
        private const val GENERAL_JEOL = "(?!기|대|망|차|약|반|정|벽|실|제|교|규|감|개|도|박|호|친|묘|명)"
        // '구절'은 낱말(몇 구절)이지 9절이 아니다: 절 번호가 한글 '구' 한 글자면 숫자로 보지 않는다 ('십구절'은 19절)
        // '몇' 바로 뒤 숫자도 절 번호가 아니다: 받아쓰기가 "몇 구절"을 "몇 9절"로 적기도 한다
        private const val NOT_GUJEOL = "(?<!몇)(?!구절)"
        private fun rangeOf(p: String) = "(?:(?:에서|부터)$RANGE_GAP(?<${p}E>$NUM)절(?:까지)?)?"

        private val LIST_RE: Pattern = Pattern.compile("(?:(?:와|과|,)?(?:$NUM)절)+")
        private val LIST_NUM_RE: Pattern = Pattern.compile("($NUM)절")

        private val ALL_RE: Pattern = Pattern.compile(listOf(
            "(?<kABCV>(?<aB>$BOOK_ALT)$JOSA(?<aC>$NUM)$CH$GAP$NOT_GUJEOL(?<aV>$NUM)절${rangeOf("a")})",
            "(?<kBV>(?<bB>$BOOK_ALT)$JOSA$NOT_GUJEOL(?<bV>$NUM)절${rangeOf("b")})",
            "(?<kBC>(?<cB>$BOOK_ALT)$JOSA(?<cC>$NUM)(?:장|편))",
            "(?<kBOnly>(?<fB>$BOOK_ALT)(?:를|을)?(?:보겠|보시|보도록|보면|찾|펴|읽))",
            "(?<kBEnd>(?<hB>$BOOK_ALT)(?:입니다|이지요|이죠|(?:이요|요)?$))",
            "(?<kCV>(?<![0-9])(?<dC>[0-9]+)$CH$GAP$NOT_GUJEOL(?<dV>$NUM)절${rangeOf("d")})",
            "(?<kCOnly>(?<![0-9])(?<gC>[0-9]+)(?:장|편)(?:을|를|에서|에|으로|의)?(?:가서|가보|가면|보|펴|찾|읽))",
            "(?<kV>(?<![0-9])$NOT_GUJEOL(?<eV>[0-9]+)절$GENERAL_JEOL${rangeOf("e")})",
        ).joinToString("|"))
        private val KINDS = listOf("kABCV", "kBV", "kBC", "kBOnly", "kBEnd", "kCV", "kCOnly", "kV")
        private val SHAPE_NAMES = mapOf("kABCV" to "책장절", "kBV" to "책절", "kCV" to "장절", "kV" to "절")

        // 받아쓰기 엔진이 붙이는 문장부호 (원본 \s는 유니코드 공백 전부)
        // 파이썬 \s(유니코드 공백)를 글자로 풀어 적는다: 안드로이드는 UNICODE_CHARACTER_CLASS를 지원하지 않는다
        private const val PY_SPACE = "\\t\\n\\x0B\\f\\r\\x1C-\\x1F \\x85\\xA0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000"
        private val PUNCT_RE: Pattern = Pattern.compile("[$PY_SPACE.,?!~·'\"“”‘’()\\[\\]]")
        private val BOOK_START_RE: Pattern = Pattern.compile(BOOK_LIST.joinToString("|"))
        private val DIGIT_RE: Pattern = Pattern.compile("[0-9]")
        private val ADDR_RE: Pattern = Pattern.compile("^(.+) (\\d+):(\\d+)$")
        private val FIX_NUM_RE: Pattern = Pattern.compile("[0-9일이삼사오육륙칠팔구십백][일이삼사오육륙칠팔구십백영공읽서실0-9]*$CH")
        private val BOOK_CH_RE: Pattern = Pattern.compile("($BOOK_ALT)($NUM)(?:장|편)")

        private fun inWord(s: String, start: Int, book: String): Boolean =  // _낱말_속
            book.length <= 2 && start > 0 && s[start - 1] in '가'..'힣'

        /** 반드시 잡히는 이름 붙은 묶음 */
        private fun Matcher.req(name: String): String = group(name)!!

        private fun replaceAll(re: Pattern, s: String, f: (Matcher) -> String): String {
            val m = re.matcher(s)
            val sb = StringBuilder()
            var last = 0
            while (m.find()) {
                sb.append(s, last, m.start()).append(f(m))
                last = m.end()
            }
            return sb.append(s, last, s.length).toString()
        }

        // ── 비슷한 책 이름 바로잡기 ──
        private val FIX_NAMES: List<Pair<String, String>> = BOOK_LIST.map { it to it } + ALIASES.entries.map { it.key to it.value }

        private fun jamo(s: String): IntArray {
            val out = ArrayList<Int>(s.length * 3)
            for (c in s) {
                val n = c.code - 0xAC00
                if (n in 0 until 11172) {
                    out.add(n / 588); out.add(100 + (n % 588) / 28); out.add(200 + n % 28)
                } else out.add(1_000_000 + c.code)
            }
            return out.toIntArray()
        }

        /** difflib.SequenceMatcher(None, a, b).ratio() 와 같은 값 */
        fun similarity(a: String, b: String): Double {
            val x = jamo(a)
            val y = jamo(b)
            val total = x.size + y.size
            if (total == 0) return 1.0
            return 2.0 * matched(x, 0, x.size, y, 0, y.size) / total
        }

        private fun matched(a: IntArray, alo: Int, ahi: Int, b: IntArray, blo: Int, bhi: Int): Int {
            if (alo >= ahi || blo >= bhi) return 0
            // find_longest_match (거르는 글자 없음): 가장 긴 공통 조각, 같으면 a에서 먼저, 그다음 b에서 먼저
            var besti = alo
            var bestj = blo
            var bestsize = 0
            var j2len = HashMap<Int, Int>()
            for (i in alo until ahi) {
                val newj2len = HashMap<Int, Int>()
                for (j in blo until bhi) {
                    if (b[j] != a[i]) continue
                    val k = (j2len[j - 1] ?: 0) + 1
                    newj2len[j] = k
                    if (k > bestsize) {
                        besti = i - k + 1; bestj = j - k + 1; bestsize = k
                    }
                }
                j2len = newj2len
            }
            if (bestsize == 0) return 0
            return bestsize + matched(a, alo, besti, b, blo, bestj) +
                matched(a, besti + bestsize, ahi, b, bestj + bestsize, bhi)
        }

        /** _책_바로잡기: 'N장' 바로 앞 글자가 책 이름과 충분히 비슷하면 책 이름으로 바꾼다 (최대 5번) */
        fun fixBooks(s0: String, prev: Pair<String, Int?>?, threshold: Double = 0.66): String {
            var s = s0
            repeat(5) {
                val changed = fixOneBook(s, threshold, prev)
                if (changed == s) return s
                s = changed
            }
            return s
        }

        private fun fixOneBook(s: String, threshold: Double, prev: Pair<String, Int?>?): String {
            val m = FIX_NUM_RE.matcher(s)
            while (m.find()) {
                val front = s.substring(0, m.start())
                if (BOOK_LIST.any { front.endsWith(it) }) continue
                val g = m.group()
                val thisTh = if (g.length == 2 && g[0] !in '0'..'9') maxOf(threshold, 0.8) else threshold
                var best: Triple<Double, Int, String>? = null
                for (len in 2..minOf(8, front.length)) {
                    val piece = front.substring(front.length - len)
                    for ((name, book) in FIX_NAMES) {
                        if (Math.abs(name.length - len) > 1) continue
                        val score = similarity(piece, name)
                        if (score < (if (name.length <= 3) maxOf(0.8, thisTh) else thisTh)) continue
                        val bb = best
                        if (bb == null || score > bb.first + 0.05 || (score > bb.first - 0.05 && len > bb.second)) {
                            best = Triple(score, len, book)
                        }
                    }
                }
                val bb = best ?: continue
                val chNum = toNumber(g.substring(0, g.length - 1))
                val sameCh = ArrayList<String>()
                val bm = BOOK_CH_RE.matcher(front)
                while (bm.find()) if (toNumber(bm.group(2)!!) == chNum) sameCh.add(bm.group(1)!!)
                if (prev != null && prev.second == chNum && bb.third != prev.first) sameCh.add(prev.first)
                if (sameCh.isNotEmpty() && bb.third !in sameCh && bb.first < 0.9) continue
                return front.substring(0, front.length - bb.second) + bb.third + s.substring(m.start())
            }
            return s
        }
    }
}
