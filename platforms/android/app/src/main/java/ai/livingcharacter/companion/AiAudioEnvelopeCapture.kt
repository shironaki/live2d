package ai.livingcharacter.companion

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import kotlin.math.exp
import kotlin.math.pow
import kotlin.math.sqrt

/**
 * Lifecycle-aware PCM voice-envelope detector matching runtime-core's
 * createAudioLipSyncDetector. Releases AudioRecord immediately on stop/pause
 * and never logs or persists audio samples.
 */
class AiAudioEnvelopeCapture(
    private val onEnvelope: (Float) -> Unit
) {
    @Volatile
    private var running = false
    private var worker: Thread? = null
    private var audioRecord: AudioRecord? = null

    @SuppressLint("MissingPermission")
    fun start() {
        if (running) return
        val sampleRate = 16000
        val minBuf = AudioRecord.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        )
        if (minBuf <= 0) return

        val record = AudioRecord(
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            sampleRate,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            minBuf * 2
        )
        if (record.state != AudioRecord.STATE_INITIALIZED) {
            record.release()
            return
        }

        audioRecord = record
        running = true
        record.startRecording()

        worker = Thread {
            val buf = ShortArray(512)
            var env = 0f
            val noiseFloor = 0.018f
            val ceiling = 0.24f
            while (running) {
                val read = record.read(buf, 0, buf.size)
                if (read > 0) {
                    var sumSq = 0.0
                    for (i in 0 until read) {
                        val v = buf[i] / 32768.0
                        sumSq += v * v
                    }
                    val rms = sqrt(sumSq / read).toFloat()
                    val gated = if (rms <= noiseFloor) 0f else ((rms - noiseFloor) / (ceiling - noiseFloor)).coerceIn(0f, 1f)
                    val shaped = if (gated > 0f) gated.pow(0.8f) else 0f
                    val dtMs = (read * 1000f) / sampleRate
                    val tau = if (shaped > env) 35f else 120f
                    val alpha = 1f - exp(-dtMs / tau)
                    env = (env + (shaped - env) * alpha).coerceIn(0f, 1f)
                    onEnvelope(env)
                }
            }
        }.apply {
            name = "AiAudioEnvelopeThread"
            isDaemon = true
            start()
        }
    }

    fun stop() {
        running = false
        worker?.interrupt()
        worker = null
        audioRecord?.let { rec ->
            try {
                if (rec.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                    rec.stop()
                }
            } catch (_: IllegalStateException) {
            }
            rec.release()
        }
        audioRecord = null
    }
}
