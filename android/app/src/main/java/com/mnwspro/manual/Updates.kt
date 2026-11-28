package com.mnwspro.manual

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/**
 * Pemberitahuan update APK. APK baru diunduh lewat browser dari <server>/apk lalu dipasang
 * menimpa versi lama (kunci tanda tangan sama), tanpa izin pemasang di dalam aplikasi.
 */
object Updates {
    private const val CHANNEL = "update"
    private const val NOTIF_ID = 21
    private const val WORK = "update-check"

    /** Jadwalkan pemeriksaan latar belakang tiap 30 menit (saat ada internet). */
    fun schedule(context: Context) {
        val req = PeriodicWorkRequestBuilder<UpdateWorker>(30, TimeUnit.MINUTES)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.KEEP, req)
    }

    fun openDownload(context: Context, release: AppRelease) {
        val url = Api(Prefs(context)).apkUrl(release)
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    /** Tampilkan notifikasi sekali per versi baru. */
    fun maybeNotify(context: Context, release: AppRelease?) {
        if (release == null || !release.isNewer) return
        val prefs = Prefs(context)
        if (prefs.notifiedVersion >= release.versionCode) return
        prefs.notifiedVersion = release.versionCode
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, context.getString(R.string.update_channel), NotificationManager.IMPORTANCE_DEFAULT),
        )
        val open = PendingIntent.getActivity(
            context, 3,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val download = PendingIntent.getActivity(
            context, 4,
            Intent(Intent.ACTION_VIEW, Uri.parse(Api(prefs).apkUrl(release))),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val text = context.getString(R.string.update_notif_text, release.versionName)
        val n = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_wspro)
            .setContentTitle(context.getString(R.string.update_notif_title))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(listOf(text, release.notes).filter { it.isNotBlank() }.joinToString("\n")))
            .setContentIntent(open)
            .addAction(0, context.getString(R.string.update_now), download)
            .setAutoCancel(true)
            .build()
        runCatching { nm.notify(NOTIF_ID, n) }
    }
}

class UpdateWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = try {
        Updates.maybeNotify(applicationContext, Api(Prefs(applicationContext)).latestRelease())
        Result.success()
    } catch (e: ApiException) {
        Result.success() // dicoba lagi pada jadwal berikutnya
    }
}
