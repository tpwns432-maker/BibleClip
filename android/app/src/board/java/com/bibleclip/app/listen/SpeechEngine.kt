package com.bibleclip.app.listen

import android.content.res.AssetManager
import android.os.SystemClock
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineSenseVoiceModelConfig
import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * 말 덩어리 자르기(Silero VAD) + 받아쓰기(미세조정 SenseVoice, sherpa-onnx).
 *
 * 원본 자동 성경 자막과 같은 기준: 0.6초 조용하면 덩어리 끝, 최대 12초.
 * 받아쓰기는 한 스레드에서 차례로 한다. 칠판이 느리면 대기열이 쌓이는 것이 화면에 보인다.
 * (원본의 언어모델 빔 탐색은 아직 없다: 여기서는 탐욕 디코딩만 한다)
 */
class SpeechEngine(private val assets: AssetManager) {

    data class Segment(
        val index: Int,
        val samples: FloatArray,
        val audioSec: Double,      // 덩어리 길이
        val decodeSec: Double,     // 받아쓰기에 걸린 시간
        val waitSec: Double,       // 덩어리가 끝난 뒤 받아쓰기를 시작하기까지 기다린 시간 (대기열)
        val text: String,
        val tail: String? = null,  // 말하는 도중 확인을 했으면: 덩어리 끝 4초만 받아쓴 글 (구절 추적의 넘기기용)
    ) {
        val rtf get() = if (audioSec > 0) decodeSec / audioSec else 0.0
    }

    private var recognizer: OfflineRecognizer? = null
    private var vad: Vad? = null
    var threads = 0
        private set
    private val decoder = Executors.newSingleThreadExecutor { Thread(it, "asr-decode") }
    private val counter = AtomicInteger(0)
    val queued = AtomicInteger(0)

    private val window = FloatArray(VAD_WINDOW)
    private val preRoll = PreRoll(pre = PRE_ROLL, capacity = 16000 * 20)
    private var filled = 0

    // 말하는 도중 확인 (원본 실험11: 2초부터 1초마다 방금 4초를 받아써 절이 넘어갔나 본다)
    /** 말하는 도중 받아쓴 방금 몇 초의 글. 받아쓰기 스레드에서 불린다 */
    @Volatile var onInterim: ((String) -> Unit)? = null
    private var speechRun = 0            // 지금 말이 이어진 샘플 수
    private var nextInterim = INTERIM_START
    private var interimDone = false      // 지금 덩어리에서 중간 확인을 했나
    private val interimBusy = java.util.concurrent.atomic.AtomicBoolean(false)

    /** 모델 읽기 (몇 초 걸린다). 읽는 데 걸린 초를 돌려준다 */
    fun load(numThreads: Int): Double {
        val t0 = SystemClock.elapsedRealtime()
        recognizer?.release()
        val config = OfflineRecognizerConfig(
            featConfig = FeatureConfig(sampleRate = 16000, featureDim = 80),
            modelConfig = OfflineModelConfig(
                senseVoice = OfflineSenseVoiceModelConfig(
                    model = "listen/model/model.int8.onnx",
                    language = "ko",
                    useInverseTextNormalization = true,   // 원본과 같이 숫자로 적기 (with_itn)
                ),
                tokens = "listen/model/tokens.txt",
                numThreads = numThreads,
                debug = false,
                provider = "cpu",
            ),
            decodingMethod = "greedy_search",
        )
        recognizer = OfflineRecognizer(assets, config)
        if (vad == null) {
            vad = Vad(
                assets,
                VadModelConfig(
                    sileroVadModelConfig = SileroVadModelConfig(
                        model = "listen/model/silero_vad.onnx",
                        threshold = 0.5f,
                        minSilenceDuration = 0.6f,
                        minSpeechDuration = 0.25f,
                        windowSize = VAD_WINDOW,
                        maxSpeechDuration = 12.0f,
                    ),
                    sampleRate = 16000,
                    numThreads = 1,
                    provider = "cpu",
                ),
            )
        }
        threads = numThreads
        return (SystemClock.elapsedRealtime() - t0) / 1000.0
    }

    val loaded get() = recognizer != null

    /** 지금 말하는 중인가 (VAD) */
    val speaking get() = vad?.isSpeechDetected() == true

    /** 마이크 스레드에서 부른다: 16kHz 모노 */
    fun feed(x: FloatArray, onSegment: (Segment) -> Unit) {
        val v = vad ?: return
        var i = 0
        while (i < x.size) {
            val n = minOf(VAD_WINDOW - filled, x.size - i)
            System.arraycopy(x, i, window, filled, n)
            filled += n; i += n
            if (filled == VAD_WINDOW) {
                val w = window.copyOf()
                preRoll.push(w)
                v.acceptWaveform(w)
                filled = 0
                drain(v, onSegment)
                checkInterim(v)
            }
        }
    }

    /** 멈출 때 남은 말을 마저 덩어리로 낸다 */
    fun flush(onSegment: (Segment) -> Unit) {
        val v = vad ?: return
        v.flush()
        drain(v, onSegment)
        v.reset()
        preRoll.reset()
        filled = 0
    }

    private fun drain(v: Vad, onSegment: (Segment) -> Unit) {
        while (!v.empty()) {
            val f = v.front()
            v.pop()
            submit(preRoll.extend(f.start, f.samples), interimDone, onSegment)
            // 덩어리가 끝났다 (최대 길이로 잘렸으면 말은 이어지지만 새 덩어리로 다시 센다)
            interimDone = false
            speechRun = 0
            nextInterim = INTERIM_START
        }
    }

    /** 말이 2초 넘게 이어지면 1초마다 방금 4초를 받아쓴다. 받아쓰기가 밀려 있으면 건너뛴다 */
    private fun checkInterim(v: Vad) {
        val cb = onInterim
        if (cb == null || !v.isSpeechDetected()) {
            speechRun = 0
            nextInterim = INTERIM_START
            return
        }
        speechRun += VAD_WINDOW
        if (speechRun < nextInterim) return
        nextInterim += INTERIM_EVERY
        if (queued.get() > 0 || !interimBusy.compareAndSet(false, true)) return
        interimDone = true
        val recent = preRoll.recent(minOf(speechRun, INTERIM_WINDOW))
        decoder.execute {
            try {
                val text = decode(recent).first
                if (text.isNotEmpty()) cb(text)
            } finally {
                interimBusy.set(false)
            }
        }
    }

    private fun submit(samples: FloatArray, hadInterim: Boolean, onSegment: (Segment) -> Unit) {
        val idx = counter.incrementAndGet()
        val endedAt = SystemClock.elapsedRealtime()
        queued.incrementAndGet()
        decoder.execute {
            val wait = (SystemClock.elapsedRealtime() - endedAt) / 1000.0
            val (text, sec) = decode(samples)
            // 중간 확인을 한 덩어리는 끝 4초를 따로 받아쓴다 (원본: 넘기기는 끝부분으로만 본다)
            val tail = if (hadInterim && samples.size > INTERIM_WINDOW) {
                decode(samples.copyOfRange(samples.size - INTERIM_WINDOW, samples.size)).first
            } else null
            queued.decrementAndGet()
            onSegment(Segment(idx, samples, samples.size / 16000.0, sec, wait, text, tail))
        }
    }

    /** 받아쓰기 한 번: (글, 걸린 초) */
    fun decode(samples: FloatArray): Pair<String, Double> {
        val r = recognizer ?: return "" to 0.0
        val t0 = SystemClock.elapsedRealtime()
        val st = r.createStream()
        st.acceptWaveform(samples, 16000)
        r.decode(st)
        val text = r.getResult(st).text.trim()
        st.release()
        return text to (SystemClock.elapsedRealtime() - t0) / 1000.0
    }

    /** 같은 덩어리를 여러 번 받아써서 평균 시간 (받아쓰기 스레드에서 차례를 기다려 실행) */
    fun benchmark(samples: FloatArray, times: Int, done: (Double) -> Unit) {
        decoder.execute {
            var total = 0.0
            repeat(times) { total += decode(samples).second }
            done(total / times)
        }
    }

    /** 스레드 수를 바꿔 다시 읽기 (받아쓰기 스레드에서 차례를 기다려 실행) */
    fun reload(numThreads: Int, done: (Double) -> Unit) {
        decoder.execute { done(load(numThreads)) }
    }

    fun release() {
        decoder.shutdownNow()
        recognizer?.release()
        vad?.release()
    }

    companion object {
        const val VAD_WINDOW = 512
        const val INTERIM_START = 16000 * 2     // 말하는 도중 확인: 2초부터
        const val INTERIM_EVERY = 16000         // 1초마다
        const val INTERIM_WINDOW = 16000 * 4    // 방금 4초
        const val PRE_ROLL = 4800   // 덩어리 앞에 붙이는 소리 0.3초 (첫 글자 잘림 막기)
    }
}
