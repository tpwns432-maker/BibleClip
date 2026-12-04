package com.bibleclip.app.listen

/**
 * 덩어리 앞에 붙일 소리를 기억해 둔다.
 *
 * VAD는 말이 시작된 곳을 조금 늦게 잡을 때가 있어 덩어리 첫 글자가 잘렸다
 * (갤럭시 시험: "마태복음" -> "태복음", "잠깐" -> "깐").
 * 그래서 최근 소리를 고리 버퍼에 두고, 덩어리가 나오면 시작 앞 [pre]개를 붙인다.
 * 앞 덩어리 끝보다 앞으로는 가지 않는다 (같은 소리를 두 번 받아쓰지 않게).
 *
 * 위치는 VAD에 넣은 샘플의 누적 번호 (VAD의 SpeechSegment.start와 같은 기준).
 */
class PreRoll(private val pre: Int, capacity: Int) {
    private val ring = FloatArray(capacity)
    private var total = 0L       // 지금까지 넣은 샘플 수
    private var lastEnd = 0L     // 앞 덩어리가 끝난 곳

    fun push(x: FloatArray) {
        for (v in x) {
            ring[(total % ring.size).toInt()] = v
            total++
        }
    }

    /** 덩어리(start부터 samples)에 앞 소리를 붙여 돌려준다 */
    fun extend(start: Long, samples: FloatArray): FloatArray {
        val oldest = total - ring.size
        val from = maxOf(start - pre, lastEnd, oldest, 0L)
        lastEnd = maxOf(lastEnd, start + samples.size)
        val n = (start - from).toInt()
        if (n <= 0) return samples
        val out = FloatArray(n + samples.size)
        for (i in 0 until n) out[i] = ring[((from + i) % ring.size).toInt()]
        System.arraycopy(samples, 0, out, n, samples.size)
        return out
    }

    /** 방금 들어온 소리 [n]개 (버퍼에 있는 만큼) */
    fun recent(n: Int): FloatArray {
        val m = minOf(n.toLong(), total, ring.size.toLong()).toInt()
        val from = total - m
        return FloatArray(m) { i -> ring[((from + i) % ring.size).toInt()] }
    }

    fun reset() {
        total = 0; lastEnd = 0
    }
}
