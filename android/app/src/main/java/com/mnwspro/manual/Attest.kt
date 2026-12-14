package com.mnwspro.manual

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import kotlinx.coroutines.sync.Mutex
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/**
 * Bukti "APK APRO asli" (Android Key Attestation).
 *
 * Kunci EC dibuat di chip keamanan HP dengan tantangan dari server. Rantai sertifikatnya (berakar di Google) memuat paket
 * & sidik tanda tangan APK ini serta status bootloader, ditulis oleh chip, bukan oleh aplikasi. Setelah server menerima
 * kunci itu, setiap permintaan tugas ditandatangani: "waktu\nMETODE\n/api/path\nsha256(isi)". Kunci privat tidak pernah
 * keluar dari chip, jadi bot / APK modifikasi tidak bisa membuat tanda tangan yang sah.
 */
object Attest {
    private const val ALIAS = "apro_attest_v1"
    val lock = Mutex()

    /** Selisih jam server - jam HP (dari header Date), agar jam HP yang meleset tidak membuat permintaan ditolak. */
    @Volatile var clockOffset = 0L
    @Volatile var lastFail = 0L
    @Volatile var lastForce = 0L

    private fun ks() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    fun ready(prefs: Prefs) = prefs.attestKeyId.isNotBlank() && prefs.attestUser == (prefs.username ?: "") &&
        runCatching { ks().containsAlias(ALIAS) }.getOrDefault(false)

    /** Buat kunci baru (kunci lama diganti) dengan tantangan server; hasil: rantai sertifikat (base64 DER). */
    fun generate(challenge: ByteArray): List<String> {
        runCatching { ks().deleteEntry(ALIAS) }
        val kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
        kpg.initialize(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setAttestationChallenge(challenge)
                .build(),
        )
        kpg.generateKeyPair()
        val chain = ks().getCertificateChain(ALIAS) ?: throw IllegalStateException("Rantai sertifikat kosong")
        return chain.map { Base64.encodeToString(it.encoded, Base64.NO_WRAP) }
    }

    /** Header tanda tangan untuk satu permintaan; kosong bila kunci belum siap. */
    fun headers(prefs: Prefs, method: String, path: String, body: ByteArray?): Map<String, String> {
        if (!ready(prefs)) return emptyMap()
        return try {
            val key = (ks().getEntry(ALIAS, null) as KeyStore.PrivateKeyEntry).privateKey
            val ts = System.currentTimeMillis() + clockOffset
            val hash = MessageDigest.getInstance("SHA-256").digest(body ?: ByteArray(0)).joinToString("") { "%02x".format(it) }
            val sig = Signature.getInstance("SHA256withECDSA").run {
                initSign(key)
                update("$ts\n${method.uppercase()}\n$path\n$hash".toByteArray(Charsets.UTF_8))
                sign()
            }
            mapOf("X-Att-Key" to prefs.attestKeyId, "X-Att-Ts" to ts.toString(), "X-Att-Sig" to Base64.encodeToString(sig, Base64.NO_WRAP))
        } catch (e: Exception) {
            emptyMap()
        }
    }
}
