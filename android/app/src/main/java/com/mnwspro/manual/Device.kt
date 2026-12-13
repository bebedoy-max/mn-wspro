package com.mnwspro.manual

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import java.security.MessageDigest

/**
 * Sidik perangkat yang dikirim ke server di setiap permintaan (anti kecurangan):
 * versi & tanda tangan APK APRO, paket / versi / tanda tangan WhatsApp yang dipakai (WhatsApp resmi vs modifikasi),
 * layanan aksesibilitas lain yang aktif (auto-klik), dan model HP. Dihitung ulang paling sering tiap 5 menit.
 */
object Device {
    private var cache: Map<String, String> = emptyMap()
    private var cacheKey = ""
    private var cacheAt = 0L

    fun headers(prefs: Prefs): Map<String, String> {
        val key = prefs.waPackage
        val now = System.currentTimeMillis()
        if (key != cacheKey || now - cacheAt > 5 * 60_000) {
            cache = try { build(prefs.appContext, key) } catch (e: Exception) { mapOf("X-App-Build" to BuildConfig.VERSION_CODE.toString()) }
            cacheKey = key
            cacheAt = now
        }
        // Izin kontak (Simpan kontak) dibaca setiap kali agar server tahu kontak benar-benar bisa disimpan.
        return cache + ("X-Contacts" to if (Contacts.granted(prefs.appContext)) "1" else "0")
    }

    private fun build(ctx: Context, waPkg: String): Map<String, String> {
        val pm = ctx.packageManager
        val wa = try {
            @Suppress("DEPRECATION")
            val info = pm.getPackageInfo(waPkg, 0)
            "$waPkg|${clean(info.versionName ?: "")}|${certSha(ctx, waPkg)}"
        } catch (e: PackageManager.NameNotFoundException) {
            "$waPkg|-|-"
        }
        val acc = try {
            Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
                .split(':').map { it.substringBefore('/') }.filter { it.isNotBlank() && it != ctx.packageName }.distinct()
                .joinToString(",")
        } catch (e: Exception) { "" }
        return mapOf(
            "X-App-Build" to BuildConfig.VERSION_CODE.toString(),
            "X-App-Sig" to certSha(ctx, ctx.packageName),
            "X-App-Pkg" to ctx.packageName,
            "X-WA" to wa,
            "X-Acc" to clean(acc).take(400),
            "X-Dev" to clean("${Build.MANUFACTURER} ${Build.MODEL}|${Build.VERSION.SDK_INT}").take(120),
        )
    }

    /** Hanya ASCII aman untuk header HTTP. */
    private fun clean(s: String) = s.replace(Regex("[^\\x20-\\x7E]"), "?")

    /** SHA-256 sertifikat penanda tangan paket (huruf kecil, tanpa titik dua). */
    @Suppress("DEPRECATION")
    private fun certSha(ctx: Context, pkg: String): String = try {
        val pm = ctx.packageManager
        val certs = if (Build.VERSION.SDK_INT >= 28) {
            val info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo
            when {
                info == null -> null
                info.hasMultipleSigners() -> info.apkContentsSigners
                else -> info.signingCertificateHistory
            }
        } else {
            pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES).signatures
        }
        // Riwayat rotasi kunci: sertifikat pertama = kunci asli.
        val c = certs?.firstOrNull()
        if (c == null) "-" else MessageDigest.getInstance("SHA-256").digest(c.toByteArray()).joinToString("") { "%02x".format(it) }
    } catch (e: Exception) { "-" }
}
