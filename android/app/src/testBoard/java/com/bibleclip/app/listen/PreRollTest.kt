package com.bibleclip.app.listen

import org.junit.Assert.assertArrayEquals
import org.junit.Test

class PreRollTest {
    private fun ramp(from: Int, n: Int) = FloatArray(n) { (from + it).toFloat() }

    @Test
    fun addsSoundBeforeStart() {
        val p = PreRoll(pre = 3, capacity = 100)
        p.push(ramp(0, 20))
        // 덩어리가 10부터라면 7,8,9를 붙인다
        assertArrayEquals(ramp(7, 8), p.extend(10, ramp(10, 5)), 0f)
    }

    @Test
    fun neverReachesIntoPreviousSegment() {
        val p = PreRoll(pre = 3, capacity = 100)
        p.push(ramp(0, 30))
        p.extend(5, ramp(5, 10))                              // 앞 덩어리: 5..14
        assertArrayEquals(ramp(15, 6), p.extend(16, ramp(16, 5)), 0f)  // 15만 붙는다
        assertArrayEquals(ramp(21, 4), p.extend(21, ramp(21, 4)), 0f)  // 바로 이어지면 안 붙인다
    }

    @Test
    fun clampsToStartAndRingCapacity() {
        val p = PreRoll(pre = 3, capacity = 10)
        p.push(ramp(0, 5))
        assertArrayEquals(ramp(0, 3), p.extend(1, ramp(1, 2)), 0f)     // 0보다 앞은 없다
        p.reset()
        p.push(ramp(0, 30))                                     // 버퍼에는 20..29만 남음
        assertArrayEquals(ramp(20, 5), p.extend(21, ramp(21, 4)), 0f)
    }

    @Test
    fun recentGivesLatestSamples() {
        val p = PreRoll(pre = 3, capacity = 10)
        p.push(ramp(0, 4))
        assertArrayEquals(ramp(0, 4), p.recent(8), 0f)        // 있는 만큼만
        p.push(ramp(4, 20))                                     // 0..23, 버퍼에는 14..23
        assertArrayEquals(ramp(19, 5), p.recent(5), 0f)
        assertArrayEquals(ramp(14, 10), p.recent(50), 0f)
    }
}
