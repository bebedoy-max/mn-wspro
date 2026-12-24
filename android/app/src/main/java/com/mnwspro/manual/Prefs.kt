package com.mnwspro.manual

import android.content.Context

class Prefs(context: Context) {
    val appContext: Context = context.applicationContext
    private val sp = context.applicationContext.getSharedPreferences("mnw", Context.MODE_PRIVATE)

    var serverUrl: String
        // Alamat lama (mn.wspro.io) yang tersimpan dari versi awal diabaikan: pindah otomatis ke domain baru.
        get() = sp.getString(KEY_SERVER, null)?.takeIf { it.isNotBlank() && !it.contains("mn.wspro.io") }
            ?: BuildConfig.DEFAULT_SERVER_URL
        set(value) = sp.edit().putString(KEY_SERVER, value.trim().trimEnd('/')).apply()

    var token: String?
        get() = sp.getString(KEY_TOKEN, null)
        set(value) = sp.edit().putString(KEY_TOKEN, value).apply()

    var username: String?
        get() = sp.getString(KEY_USER, null)
        set(value) = sp.edit().putString(KEY_USER, value).apply()

    /** Paket WhatsApp yang dipakai: WhatsApp biasa atau WhatsApp Business. */
    var waPackage: String
        get() = sp.getString(KEY_WA, WA_PACKAGE) ?: WA_PACKAGE
        set(value) = sp.edit().putString(KEY_WA, value).apply()

    /** versionCode terakhir yang sudah diberitahukan (agar notifikasi update tidak berulang). */
    var notifiedVersion: Int
        get() = sp.getInt(KEY_NOTIFIED, 0)
        set(value) = sp.edit().putInt(KEY_NOTIFIED, value).apply()

    /** Matikan Aksesibilitas otomatis saat blast berhenti (agar aplikasi bank mau dibuka). */
    var autoA11yOff: Boolean
        get() = sp.getBoolean(KEY_AUTO_OFF, false)
        set(value) = sp.edit().putBoolean(KEY_AUTO_OFF, value).apply()

    /** Nomor WhatsApp yang harus login di aplikasi WhatsApp terpilih (diverifikasi setiap START). */
    var senderPhone: String
        get() = sp.getString(KEY_SENDER, "") ?: ""
        set(value) = sp.edit().putString(KEY_SENDER, value.filter { it.isDigit() }).apply()

    /** Bahasa aplikasi (en, id, zh, hi, ur) dari halaman; dipakai untuk teks notifikasi. */
    var lang: String
        get() = sp.getString(KEY_LANG, "id") ?: "id"
        set(value) = sp.edit().putString(KEY_LANG, value).apply()

    /** Waktu server terakhir saat kejadian (penarikan / kampanye baru) dicek. */
    var eventsSince: String?
        get() = sp.getString(KEY_EVENTS, null)
        set(value) = sp.edit().putString(KEY_EVENTS, value).apply()

    /** Versi profil WhatsApp (nama / foto dari admin) yang sudah terpasang, per akun WhatsApp. */
    fun profileApplied(key: String): String = sp.getString("wa_profile_$key", "") ?: ""
    fun setProfileApplied(key: String, value: String) = sp.edit().putString("wa_profile_$key", value).apply()

    fun clearSession() {
        sp.edit().remove(KEY_TOKEN).remove(KEY_USER).apply()
    }

    /** Kunci APK asli (attestation) yang sudah diterima server, dan akun pemiliknya. */
    var attestKeyId: String
        get() = sp.getString("attest_key", "") ?: ""
        set(value) = sp.edit().putString("attest_key", value).apply()
    var attestUser: String
        get() = sp.getString("attest_user", "") ?: ""
        set(value) = sp.edit().putString("attest_user", value).apply()

    companion object {
        const val WA_PACKAGE = "com.whatsapp"
        const val WA_BUSINESS = "com.whatsapp.w4b"
        private const val KEY_SERVER = "server"
        private const val KEY_TOKEN = "token"
        private const val KEY_USER = "user"
        private const val KEY_WA = "wa"
        private const val KEY_NOTIFIED = "notified_version"
        private const val KEY_AUTO_OFF = "auto_a11y_off"
        private const val KEY_SENDER = "sender_phone"
        private const val KEY_LANG = "lang"
        private const val KEY_EVENTS = "events_since"
    }
}
