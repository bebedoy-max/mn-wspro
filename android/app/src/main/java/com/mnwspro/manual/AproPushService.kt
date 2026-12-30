package com.mnwspro.manual

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

/**
 * Push instan dari server (server/src/fcm.js): pesan data prioritas tinggi, ditampilkan sendiri dengan suara
 * "Aprooo" walau aplikasi tertutup. id notifikasi sama dengan /events (polling cadangan) agar tidak dobel.
 */
class AproPushService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        Push.register(applicationContext, token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val d = message.data
        val title = d["title"] ?: message.notification?.title ?: return
        val body = d["body"] ?: message.notification?.body ?: ""
        // Notifikasi update dari push: pengecekan update berkala tidak perlu memberi tahu versi ini lagi.
        if (d["type"] == "update") d["code"]?.toIntOrNull()?.let { code ->
            val prefs = Prefs(applicationContext)
            if (code > prefs.notifiedVersion) prefs.notifiedVersion = code
        }
        Events.show(applicationContext, d["id"] ?: "p${System.currentTimeMillis()}", title, body, d["type"] ?: "", d["code"] ?: "", d["link"] ?: "")
    }
}

object Push {
    private const val KEY = "push_reg"

    /** HP ini sudah terdaftar push di server (polling tidak menampilkan yang sudah dikirim lewat push). */
    fun active(ctx: Context): Boolean = runCatching {
        JSONObject(ctx.getSharedPreferences("mnw", Context.MODE_PRIVATE).getString(KEY, null) ?: "{}").optString("token").isNotBlank()
    }.getOrDefault(false)

    /** Firebase siap? (APK dibuat dengan google-services.json). */
    private fun ready(ctx: Context) = runCatching { FirebaseApp.getApps(ctx).isNotEmpty() }.getOrDefault(false)

    /** Ambil token FCM HP ini lalu daftarkan ke akun yang sedang login (dipanggil saat aplikasi dibuka / login). */
    fun refresh(ctx: Context) {
        val app = ctx.applicationContext
        if (!ready(app)) return
        runCatching { Events.channel(app) } // kanal & suara "Aprooo" harus ada sebelum push pertama datang
        runCatching {
            FirebaseMessaging.getInstance().token.addOnSuccessListener { t -> if (!t.isNullOrBlank()) register(app, t) }
        }
    }

    /** Daftarkan [token] (dilewati bila token, akun & bahasa sama dengan pendaftaran terakhir < 3 hari). */
    fun register(ctx: Context, token: String, force: Boolean = false) {
        val prefs = Prefs(ctx)
        val session = prefs.token ?: return
        val sp = ctx.getSharedPreferences("mnw", Context.MODE_PRIVATE)
        val sig = "$token|${session.hashCode()}|${prefs.lang}"
        val prev = runCatching { JSONObject(sp.getString(KEY, null) ?: "{}") }.getOrDefault(JSONObject())
        if (!force && prev.optString("sig") == sig && System.currentTimeMillis() - prev.optLong("at") < 3 * 86_400_000L) return
        CoroutineScope(Dispatchers.IO).launch {
            runCatching { Api(prefs).registerPush(token, prefs.lang) }.onSuccess {
                sp.edit().putString(KEY, JSONObject().put("sig", sig).put("token", token).put("at", System.currentTimeMillis()).toString()).apply()
            }
        }
    }

    /** Keluar akun: token HP ini dilepas dari akun (dipanggil sebelum sesi dihapus). */
    fun unregister(ctx: Context) {
        val prefs = Prefs(ctx)
        val sp = ctx.getSharedPreferences("mnw", Context.MODE_PRIVATE)
        val token = runCatching { JSONObject(sp.getString(KEY, null) ?: "{}").optString("token") }.getOrDefault("")
        sp.edit().remove(KEY).apply()
        if (token.isBlank() || prefs.token.isNullOrBlank()) return
        // Dijalankan di thread jembatan JS (bukan UI) sebelum sesi dihapus, maks 4 detik.
        runBlocking { withTimeoutOrNull(4_000) { runCatching { Api(prefs).unregisterPush(token) } } }
    }
}
