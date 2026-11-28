package com.mnwspro.manual

import android.content.Context

class Prefs(context: Context) {
    private val sp = context.applicationContext.getSharedPreferences("mnw", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = sp.getString(KEY_SERVER, null)?.takeIf { it.isNotBlank() } ?: BuildConfig.DEFAULT_SERVER_URL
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

    fun clearSession() {
        sp.edit().remove(KEY_TOKEN).remove(KEY_USER).apply()
    }

    companion object {
        const val WA_PACKAGE = "com.whatsapp"
        const val WA_BUSINESS = "com.whatsapp.w4b"
        private const val KEY_SERVER = "server"
        private const val KEY_TOKEN = "token"
        private const val KEY_USER = "user"
        private const val KEY_WA = "wa"
    }
}
