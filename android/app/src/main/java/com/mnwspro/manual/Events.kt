package com.mnwspro.manual

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.concurrent.TimeUnit

/**
 * Notifikasi bersuara "Aprooo" untuk blaster: penarikan dibayar/ditolak & kampanye baru dijalankan.
 * Server dicek tiap ~30 detik selama aplikasi terbuka (dipicu halaman) dan tiap 15 menit di latar belakang.
 * Teks notifikasi sudah dalam bahasa aplikasi (dibuat server dari ?lang=).
 */
object Events {
    // Suara saluran notifikasi tidak bisa diubah setelah dibuat; ganti id bila suaranya diganti.
    private const val CHANNEL = "apro_events_v1"
    private const val WORK = "events-check"
    private val lock = Mutex()
    private var lastCheck = 0L

    fun schedule(context: Context) {
        val req = PeriodicWorkRequestBuilder<EventsWorker>(15, TimeUnit.MINUTES)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.KEEP, req)
    }

    fun channel(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL) != null) return
        val sound = Uri.parse("${ContentResolver.SCHEME_ANDROID_RESOURCE}://${context.packageName}/${R.raw.aprooo}")
        val ch = NotificationChannel(CHANNEL, context.getString(R.string.events_channel), NotificationManager.IMPORTANCE_HIGH).apply {
            setSound(sound, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
            enableVibration(true)
        }
        nm.createNotificationChannel(ch)
    }

    /** Ambil kejadian baru dari server dan tampilkan. minGapMs mencegah pengecekan terlalu sering. */
    suspend fun check(context: Context, minGapMs: Long = 20_000) {
        val prefs = Prefs(context)
        if (prefs.token.isNullOrBlank()) return
        lock.withLock {
            val now = System.currentTimeMillis()
            if (now - lastCheck < minGapMs) return
            lastCheck = now
            val res = try { Api(prefs).events(prefs.eventsSince, prefs.lang, Push.active(context)) } catch (e: ApiException) { return }
            prefs.eventsSince = res.now
            if (res.events.isEmpty()) return
            for (e in res.events) show(context, e.id, e.title, e.body, e.type, e.code, e.link)
        }
    }

    private const val SHOWN = "events_shown"

    /** Tujuan saat notifikasi diketuk. */
    fun tapIntent(context: Context, type: String?, code: String?, link: String? = null): Intent =
        if (type == "update") downloadIntent(context, code)
        // Admin menyertakan link (promosi): ketuk notif -> buka browser ke link tsb.
        else if (!link.isNullOrBlank() && (link.startsWith("http://") || link.startsWith("https://")))
            Intent(Intent.ACTION_VIEW, Uri.parse(link)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        else Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("type", type ?: "")

    /** Unduh APK terbaru langsung dari server (dibuka di browser / pengunduh HP). */
    fun downloadIntent(context: Context, code: String?): Intent {
        val v = code?.toIntOrNull()?.let { "?v=$it" } ?: ""
        return Intent(Intent.ACTION_VIEW, Uri.parse("${Prefs(context).serverUrl}/apk$v")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    /** Tampilkan notifikasi bersuara; id yang sudah pernah tampil (push lalu polling) dilewati agar tidak dobel. */
    @Synchronized
    fun show(context: Context, id: String, title: String, body: String, type: String = "", code: String = "", link: String = "") {
        val sp = context.getSharedPreferences("mnw", Context.MODE_PRIVATE)
        val shown = (sp.getString(SHOWN, "") ?: "").split('\n').filter { it.isNotBlank() }
        if (id in shown) return
        sp.edit().putString(SHOWN, (shown.takeLast(150) + id).joinToString("\n")).apply()
        channel(context)
        val nm = context.getSystemService(NotificationManager::class.java)
        // Ketuk: update APK -> langsung unduh APK; lainnya -> buka aplikasi (kampanye / data baru ke halaman blast, penarikan ke Klaim Dana).
        val open = PendingIntent.getActivity(
            context, id.hashCode(), tapIntent(context, type, code, link),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val n = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_apro)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        runCatching { nm.notify(id.hashCode(), n) }
    }
}

class EventsWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        Events.check(applicationContext, minGapMs = 0)
        return Result.success()
    }
}
