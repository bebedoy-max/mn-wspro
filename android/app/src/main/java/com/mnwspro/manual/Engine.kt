package com.mnwspro.manual

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Status mesin blast yang dibagikan antara layanan aksesibilitas dan layar utama. */
object Engine {
    data class State(
        val running: Boolean = false,
        val status: String = "Siap",
        val countdown: Int = 0,
        val sent: Int = 0,
        val delivered: Int = 0,
        val failed: Int = 0,
        val reward: Double = 0.0,
        val log: List<String> = emptyList(),
    )

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state

    @Volatile
    var service: BlastAccessibilityService? = null

    private val timeFmt = SimpleDateFormat("HH:mm:ss", Locale.getDefault())

    fun update(fn: (State) -> State) = _state.update(fn)

    fun status(text: String, log: Boolean = true) {
        _state.update { s ->
            val entries = if (log) (listOf("${timeFmt.format(Date())}  $text") + s.log).take(60) else s.log
            s.copy(status = text, countdown = 0, log = entries)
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
