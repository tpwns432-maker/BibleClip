package com.bibleclip.app.listen

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ServiceInfo
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.MediaRecorder
import android.os.Build
import android.os.IBinder
import android.util.Log
import com.bibleclip.app.MainActivity
import org.json.JSONArray
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * 계속 듣기: 마이크 → 말 덩어리(Silero VAD) → 받아쓰기(SenseVoice) → 구절 찾기(RefParser).
 *
 * 포그라운드 서비스라서 칠판에서 화면을 나눠 다른 앱을 앞에 두어도 마이크가 끊기지 않는다.
 * 찾은 것은 [listener](board Edition → 웹 화면)로 보낸다. 화면이 없을 때 찾은 구절은
 * [lastFound]에 남아 화면이 다시 붙으면 띄운다.
 */
class ListenService : Service() {

    /** 웹 화면으로 보낼 일 (JSON 문자열). 아무 스레드에서나 불린다 */
    fun interface Listener {
        fun onListenEvent(json: String)
    }

    private var engine: SpeechEngine? = null
    private var parser: RefParser? = null
    private var capture: AudioCapture? = null
    @Volatile private var stopping = false
    private var lastLevelAt = 0L

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            prefs(this).edit().putBoolean(KEY_ON, false).apply()
            stopSelf()
            return START_NOT_STICKY
        }
        goForeground()
        if (capture == null && engine == null) begin()
        return START_NOT_STICKY
    }

    private fun goForeground() {
        val nm = getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL, "구절 듣기", NotificationManager.IMPORTANCE_LOW))
        }
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val stop = PendingIntent.getService(
            this, 1, Intent(this, ListenService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE,
        )
        val note = Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("BibleClip 구절 듣는 중")
            .setContentText("말씀하신 성경 구절을 찾아 띄웁니다")
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null, "멈추기", stop).build())
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTE_ID, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } else {
            startForeground(NOTE_ID, note)
        }
    }

    /** 모델을 읽고 마이크를 연다 (모델 읽기는 몇 초 걸려 따로 스레드에서) */
    private fun begin() {
        state("loading")
        thread(name = "listen-load") {
            try {
                val p = prefs(this)
                val t0 = System.currentTimeMillis()
                val e = SpeechEngine(assets)
                e.load(p.getInt(KEY_THREADS, 4))
                parser = loadParser()
                engine = e
                val loadSec = (System.currentTimeMillis() - t0) / 1000.0
                if (stopping) return@thread
                openCapture()
                Log.i(TAG, "listening (model %.1fs)".format(loadSec))
            } catch (t: Throwable) {
                Log.e(TAG, "listen failed", t)
                val why = generateSequence(t) { it.cause }.joinToString(" ← ") { it.message ?: it.javaClass.simpleName }
                state("error", JSONObject().put("message", why))
                prefs(this).edit().putBoolean(KEY_ON, false).apply()
                stopSelf()
            }
        }
    }

    private fun openCapture() {
        val p = prefs(this)
        val e = engine ?: return
        val devId = p.getInt(KEY_DEVICE, -1)
        val device = inputDevices(this).firstOrNull { it.id == devId }
        val c = AudioCapture(
            device = device,
            source = SOURCES.getOrElse(p.getInt(KEY_SOURCE, 0)) { SOURCES[0] }.second,
            channelMode = AudioCapture.ChannelMode.values().getOrElse(p.getInt(KEY_CHANNEL, 0)) { AudioCapture.ChannelMode.MONO },
            onAudio = { x -> e.feed(x, ::onSegment) },
            onLevel = ::onLevel,
            onError = { msg -> state("error", JSONObject().put("message", msg)) },
        )
        val opened = c.start()
        capture = c
        state("listening", JSONObject().put("device", opened.routedDevice).put("rate", opened.rate).put("channels", opened.channels))
    }

    /** 장치·소스·채널을 바꾸면 마이크만 다시 연다 */
    fun reopen() {
        thread(name = "listen-reopen") {
            capture?.stop()
            capture = null
            try {
                openCapture()
            } catch (t: Throwable) {
                state("error", JSONObject().put("message", t.message ?: "마이크를 열 수 없습니다"))
            }
        }
    }

    /** 스레드 수를 바꾸면 받아쓰기 모델만 다시 읽는다 */
    fun reloadModel(threads: Int) {
        engine?.reload(threads) { }
    }

    private fun onLevel(db: FloatArray) {
        val now = System.currentTimeMillis()
        if (now - lastLevelAt < 200) return   // 화면에는 0.2초마다면 충분
        lastLevelAt = now
        emit(JSONObject().put("type", "level").put("db", db.maxOrNull()?.toDouble() ?: -120.0)
            .put("speaking", engine?.speaking == true))
    }

    /** 받아쓰기 스레드에서 불린다 (parser 도 이 스레드에서만 쓴다) */
    private fun onSegment(seg: SpeechEngine.Segment) {
        val found = parser?.findAll(seg.text).orEmpty()
        emit(JSONObject().put("type", "heard").put("text", seg.text)
            .put("sec", seg.audioSec).put("decodeSec", seg.decodeSec)
            .put("refs", JSONArray(found.map { "${it.kind}:${it.ref}" })))
        for (f in found) {
            val ev = JSONObject().put("type", "found").put("kind", f.kind).put("ref", f.ref).put("at", System.currentTimeMillis())
            lastFound = ev
            emit(ev)
        }
    }

    private fun loadParser(): RefParser {
        fun json(name: String) = JSONObject(assets.open("listen/$name").bufferedReader(Charsets.UTF_8).readText())
        val vc = json("verse_counts.json").getJSONObject("절수")
        val counts = vc.keys().asSequence().associateWith { k ->
            val a = vc.getJSONArray(k); (0 until a.length()).map { a.getInt(it) }
        }
        val va = json("variants_auto.json").getJSONObject("변형")
        return RefParser(counts, va.keys().asSequence().associateWith { va.getString(it) })
    }

    override fun onDestroy() {
        stopping = true
        capture?.stop()
        capture = null
        engine?.release()
        engine = null
        running = null
        state("off")
        super.onDestroy()
    }

    companion object {
        private const val TAG = "BibleClipListen"
        private const val CHANNEL = "listen"
        private const val NOTE_ID = 7
        private const val ACTION_STOP = "com.bibleclip.app.listen.STOP"

        const val KEY_ON = "on"             // 듣는 중이었나 (앱을 다시 켜면 이어서 듣기)
        const val KEY_DEVICE = "deviceId"
        const val KEY_SOURCE = "source"
        const val KEY_CHANNEL = "channel"
        const val KEY_THREADS = "threads"

        val SOURCES = listOf(
            "음성 인식용" to MediaRecorder.AudioSource.VOICE_RECOGNITION,
            "일반 마이크" to MediaRecorder.AudioSource.MIC,
            "처리 없음" to MediaRecorder.AudioSource.UNPROCESSED,
            "캠코더" to MediaRecorder.AudioSource.CAMCORDER,
            "통화용(에코 제거)" to MediaRecorder.AudioSource.VOICE_COMMUNICATION,
        )
        val THREADS = listOf(1, 2, 4, 6, 8)

        @Volatile var listener: Listener? = null
        @Volatile var running: ListenService? = null
            private set
        /** 마지막 상태 / 마지막으로 찾은 구절 (화면이 새로 붙을 때 보여 준다) */
        @Volatile var lastState: JSONObject = JSONObject().put("type", "state").put("phase", "off")
            private set
        @Volatile var lastFound: JSONObject? = null
            private set

        fun prefs(ctx: Context): SharedPreferences = ctx.getSharedPreferences("listen", Context.MODE_PRIVATE)

        fun start(ctx: Context) {
            prefs(ctx).edit().putBoolean(KEY_ON, true).apply()
            ctx.startForegroundService(Intent(ctx, ListenService::class.java))
        }

        fun stop(ctx: Context) {
            prefs(ctx).edit().putBoolean(KEY_ON, false).apply()
            ctx.stopService(Intent(ctx, ListenService::class.java))
        }

        fun inputDevices(ctx: Context): List<AudioDeviceInfo> =
            ctx.getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_INPUTS).toList()

        private fun state(phase: String, extra: JSONObject = JSONObject()) {
            val s = extra.put("type", "state").put("phase", phase)
            lastState = s
            emit(s)
        }

        private fun emit(ev: JSONObject) {
            listener?.onListenEvent(ev.toString())
        }
    }
}
