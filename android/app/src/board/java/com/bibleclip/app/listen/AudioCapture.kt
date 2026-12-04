package com.bibleclip.app.listen

import android.annotation.SuppressLint
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioRecord
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.sqrt

/**
 * 마이크 입력. 고른 장치(내장 마이크 / USB 오디오 인터페이스 등)와 채널에서 받아 16kHz 모노 float로 넘긴다.
 *
 * - 16kHz로 열어 보고 안 되면 48k/44.1k로 열어 16k로 줄인다 (원본 자동 성경 자막과 같은 방식)
 * - 2채널 인터페이스에서 마이크를 1번에만 꽂으면 섞을 때 소리가 반으로 줄어서, 채널을 골라 쓸 수 있게 했다
 */
class AudioCapture(
    private val device: AudioDeviceInfo?,
    private val source: Int,
    private val channelMode: ChannelMode,
    private val onAudio: (FloatArray) -> Unit,        // 16kHz 모노
    private val onLevel: (FloatArray) -> Unit,        // 채널별 dBFS (100ms마다)
    private val onError: (String) -> Unit,
) {
    enum class ChannelMode(val label: String) { MONO("모노"), LEFT("1번 채널"), RIGHT("2번 채널"), MIX("두 채널 섞기") }

    data class Opened(val rate: Int, val channels: Int, val routedDevice: String)

    @Volatile private var running = false
    private var thread: Thread? = null
    private var record: AudioRecord? = null

    @SuppressLint("MissingPermission")
    fun start(): Opened {
        val stereo = channelMode != ChannelMode.MONO
        val mask = if (stereo) AudioFormat.CHANNEL_IN_STEREO else AudioFormat.CHANNEL_IN_MONO
        var rec: AudioRecord? = null
        for (rate in intArrayOf(16000, 48000, 44100)) {
            val min = AudioRecord.getMinBufferSize(rate, mask, AudioFormat.ENCODING_PCM_16BIT)
            if (min <= 0) continue
            val r = try {
                AudioRecord.Builder()
                    .setAudioSource(source)
                    .setAudioFormat(
                        AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(rate).setChannelMask(mask).build()
                    )
                    .setBufferSizeInBytes(max(min * 4, rate * (if (stereo) 4 else 2)))  // 1초 이상
                    .build()
            } catch (e: Exception) {
                null
            }
            if (r != null && r.state == AudioRecord.STATE_INITIALIZED) {
                rec = r; break
            }
            r?.release()
        }
        val r = rec ?: throw IllegalStateException("마이크를 열 수 없습니다 (16k/48k/44.1k 모두 실패)")
        if (device != null) r.setPreferredDevice(device)
        r.startRecording()
        record = r
        running = true
        val rate = r.sampleRate
        val ch = r.channelCount
        thread = Thread({ loop(r, rate, ch) }, "audio-capture").apply { priority = Thread.MAX_PRIORITY; start() }
        val routed = r.routedDevice?.let { describe(it) } ?: "(알 수 없음)"
        return Opened(rate, ch, routed)
    }

    fun stop() {
        running = false
        thread?.join(1000)
        thread = null
        record?.let { runCatching { it.stop() }; it.release() }
        record = null
    }

    private fun loop(r: AudioRecord, rate: Int, ch: Int) {
        val frames = rate / 10   // 100ms
        val buf = ShortArray(frames * ch)
        val resampler = Resampler(rate, 16000)
        try {
            while (running) {
                val n = r.read(buf, 0, buf.size)
                if (n < 0) {
                    onError("마이크 읽기 오류 ($n)"); break
                }
                if (n == 0) continue
                val got = n / ch
                // 채널별 크기
                val sums = DoubleArray(ch)
                for (i in 0 until got) for (c in 0 until ch) {
                    val v = buf[i * ch + c] / 32768.0; sums[c] += v * v
                }
                onLevel(FloatArray(ch) { c -> dbfs(sqrt(sums[c] / max(1, got))) })
                // 고른 채널로 모노 만들기
                val mono = FloatArray(got)
                for (i in 0 until got) {
                    mono[i] = when {
                        ch == 1 -> buf[i] / 32768f
                        channelMode == ChannelMode.RIGHT -> buf[i * ch + 1] / 32768f
                        channelMode == ChannelMode.MIX -> (buf[i * ch] + buf[i * ch + 1]) / 65536f
                        else -> buf[i * ch] / 32768f
                    }
                }
                onAudio(resampler.process(mono))
            }
        } catch (e: Exception) {
            onError("마이크 오류: ${e.message}")
        }
    }

    private fun dbfs(rms: Double): Float = if (rms <= 1e-9) -120f else (20 * log10(rms)).toFloat()

    /** 16k로 줄이기: 정수배(48k)는 묶음 평균, 아니면(44.1k) 선형 보간 */
    private class Resampler(private val from: Int, private val to: Int) {
        private var pos = 0.0           // 다음 출력이 가리키는 입력 위치 (이전 덩어리 기준 이어감)
        private var last = 0f
        private val carry = ArrayList<Float>()

        fun process(x: FloatArray): FloatArray {
            if (from == to) return x
            if (from % to == 0) {
                val k = from / to
                carry.addAll(x.asList())
                val n = carry.size / k
                val out = FloatArray(n) { i -> var s = 0f; for (j in 0 until k) s += carry[i * k + j]; s / k }
                carry.subList(0, n * k).clear()
                return out
            }
            val step = from.toDouble() / to
            val out = ArrayList<Float>()
            while (pos < x.size) {
                val i = pos.toInt()
                val f = (pos - i).toFloat()
                val a = if (i - 1 < 0) last else x[i - 1]
                val b = x[i]
                out.add(a + (b - a) * f)
                pos += step
            }
            pos -= x.size
            last = x.last()
            return out.toFloatArray()
        }
    }

    companion object {
        /** 고르는 목록용 짧은 이름: "내장 마이크 @bottom", "USB 오디오 · Scarlett 2i2" */
        fun shortName(d: AudioDeviceInfo): String {
            val type = typeName(d)
            return when {
                d.address.isNotEmpty() && d.type == AudioDeviceInfo.TYPE_BUILTIN_MIC -> "$type @${d.address}"
                d.type == AudioDeviceInfo.TYPE_BUILTIN_MIC || d.type == AudioDeviceInfo.TYPE_TELEPHONY ||
                    d.type == AudioDeviceInfo.TYPE_REMOTE_SUBMIX -> type
                else -> "$type · ${d.productName}"
            }
        }

        fun describe(d: AudioDeviceInfo): String {
            val type = typeName(d)
            val ch = d.channelCounts.joinToString("/").ifEmpty { "?" }
            val rates = d.sampleRates.joinToString("/").ifEmpty { "?" }
            val addr = d.address.ifEmpty { "" }.let { if (it.isNotEmpty()) " @$it" else "" }
            return "$type · ${d.productName}$addr (채널 $ch, ${rates}Hz) #${d.id}"
        }

        private fun typeName(d: AudioDeviceInfo): String =
            when (d.type) {
                AudioDeviceInfo.TYPE_BUILTIN_MIC -> "내장 마이크"
                AudioDeviceInfo.TYPE_USB_DEVICE -> "USB 오디오"
                AudioDeviceInfo.TYPE_USB_HEADSET -> "USB 헤드셋"
                AudioDeviceInfo.TYPE_USB_ACCESSORY -> "USB 액세서리"
                AudioDeviceInfo.TYPE_WIRED_HEADSET -> "유선 헤드셋(3.5mm)"
                AudioDeviceInfo.TYPE_LINE_ANALOG -> "아날로그 라인 입력"
                AudioDeviceInfo.TYPE_LINE_DIGITAL -> "디지털 라인 입력"
                AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "블루투스"
                AudioDeviceInfo.TYPE_TELEPHONY -> "전화"
                AudioDeviceInfo.TYPE_REMOTE_SUBMIX -> "내부 소리"
                AudioDeviceInfo.TYPE_FM_TUNER -> "FM"
                AudioDeviceInfo.TYPE_HDMI -> "HDMI"
                else -> "종류 ${d.type}"
            }
    }
}
