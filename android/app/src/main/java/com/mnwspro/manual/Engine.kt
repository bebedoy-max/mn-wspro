package com.mnwspro.manual

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Status mesin blast yang dibagikan antara layanan aksesibilitas dan layar utama. */
object Engine {
    /** Satu baris log. Pesan yang sama berturut-turut digabung (count naik, waktu diperbarui). */
    data class LogEntry(val time: Long, val text: String, val count: Int = 1)

    data class State(
        val running: Boolean = false,
        val status: String = "Siap",
        val countdown: Int = 0,
        val sent: Int = 0,
        val delivered: Int = 0,
        val failed: Int = 0,
        val reward: Double = 0.0,
        val log: List<LogEntry> = emptyList(), // terbaru di depan
        /** Pesan penting untuk ditampilkan sebagai pop up (mis. alasan blast berhenti). */
        val notice: String? = null,
        val noticeId: Int = 0,
        /** Verifikasi nomor WhatsApp: "", "running", "ok", "fail". */
        val verifyStatus: String = "",
        val verifyPhone: String = "",
        val verifyMessage: String = "",
    )

    private const val LOG_MAX_AGE_MS = 24 * 60 * 60 * 1000L
    private const val LOG_MAX_ENTRIES = 200

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state

    @Volatile
    var service: BlastAccessibilityService? = null

    private val timeFmt = SimpleDateFormat("HH:mm:ss", Locale.getDefault())

    fun update(fn: (State) -> State) = _state.update(fn)

    /** Catat di log dan tampilkan sebagai pop up di aplikasi. */
    fun notice(text: String) {
        status(text)
        _state.update { it.copy(notice = text, noticeId = it.noticeId + 1) }
    }

    fun status(text: String, log: Boolean = true) {
        _state.update { s ->
            if (!log) return@update s.copy(status = text, countdown = 0)
            val now = System.currentTimeMillis()
            val first = s.log.firstOrNull()
            val merged = if (first != null && first.text == text) {
                listOf(first.copy(time = now, count = first.count + 1)) + s.log.drop(1)
            } else {
                listOf(LogEntry(now, text)) + s.log
            }
            val kept = merged.filter { now - it.time <= LOG_MAX_AGE_MS }.take(LOG_MAX_ENTRIES)
            s.copy(status = text, countdown = 0, log = kept)
        }
    }

    fun formatLog(entries: List<LogEntry>): String {
        val now = System.currentTimeMillis()
        return entries.filter { now - it.time <= LOG_MAX_AGE_MS }.joinToString("\n") { e ->
            val times = if (e.count > 1) "  (×${e.count})" else ""
            "${timeFmt.format(Date(e.time))}  ${e.text}$times"
        }
    }

    /** Mulai blast. Mengembalikan false bila layanan aksesibilitas belum aktif. */
    fun start(): Boolean {
        val svc = service ?: return false
        svc.startBlast()
        return true
    }

    fun stop() {
        service?.stopBlast()
    }
}
