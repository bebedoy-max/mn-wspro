package com.mnwspro.manual

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import org.json.JSONObject
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/**
 * Verifikasi sidik jari untuk penarikan / ganti sandi / ganti Telegram.
 * Kunci EC dibuat di Android Keystore dan hanya bisa dipakai setelah sidik jari cocok; server
 * menyimpan kunci publiknya dan memeriksa tanda tangan atas tantangan (nonce) dari server.
 * HP tanpa sidik jari kuat (emulator, dll.) memakai OTP Telegram.
 */
object Bio {
    private const val ALIAS = "apro_bc_bio"
    private const val KS = "AndroidKeyStore"

    fun available(ctx: Context): Boolean =
        BiometricManager.from(ctx).canAuthenticate(BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS

    private fun store() = KeyStore.getInstance(KS).apply { load(null) }

    /** Sidik kunci publik (16 hex) bila HP ini sudah punya kunci; null bila belum. */
    fun keyId(): String? = runCatching {
        val cert = store().getCertificate(ALIAS) ?: return null
        idOf(cert.publicKey.encoded)
    }.getOrNull()

    private fun idOf(der: ByteArray) =
        MessageDigest.getInstance("SHA-256").digest(der).take(8).joinToString("") { "%02x".format(it) }

    fun reset() {
        runCatching { store().deleteEntry(ALIAS) }
    }

    private fun createKey() {
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)
            .apply {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
                }
            }
            .build()
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KS).apply { initialize(spec) }.generateKeyPair()
    }

    /** Signature siap pakai, atau null bila kunci tidak ada / tidak berlaku (sidik jari baru ditambahkan). */
    private fun signer(): Signature? {
        val key = store().getKey(ALIAS, null) as? PrivateKey ?: return null
        return try {
            Signature.getInstance("SHA256withECDSA").apply { initSign(key) }
        } catch (e: KeyPermanentlyInvalidatedException) {
            reset()
            null
        }
    }

    /**
     * Tampilkan pemindai sidik jari lalu tanda tangani [nonce].
     * enroll = true: buat kunci baru dulu (kunci lama diganti) dan sertakan kunci publiknya.
     * Hasil JSON: {ok, signature, keyId, publicKey?} | {ok:false, cancelled?, invalidated?, error}
     */
    fun sign(activity: FragmentActivity, nonce: String, title: String, enroll: Boolean, done: (JSONObject) -> Unit) {
        val fail = { msg: String -> done(JSONObject().put("ok", false).put("error", msg)) }
        if (!available(activity)) return fail("Sidik jari tidak tersedia di HP ini")
        val sig = try {
            if (enroll) { reset(); createKey() }
            signer()
        } catch (e: Exception) {
            return fail("Kunci sidik jari gagal dibuat: ${e.message}")
        }
        if (sig == null) {
            return done(JSONObject().put("ok", false).put("invalidated", true).put("error", "Sidik jari di HP berubah, aktifkan ulang"))
        }
        val prompt = BiometricPrompt(
            activity,
            ContextCompat.getMainExecutor(activity),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    try {
                        val s = result.cryptoObject?.signature ?: return fail("Tanda tangan tidak tersedia")
                        s.update(nonce.toByteArray(Charsets.UTF_8))
                        val out = JSONObject().put("ok", true)
                            .put("signature", Base64.encodeToString(s.sign(), Base64.NO_WRAP))
                            .put("keyId", keyId())
                        if (enroll) {
                            val pub = store().getCertificate(ALIAS).publicKey.encoded
                            out.put("publicKey", Base64.encodeToString(pub, Base64.NO_WRAP))
                        }
                        done(out)
                    } catch (e: Exception) {
                        fail("Tanda tangan gagal: ${e.message}")
                    }
                }

                override fun onAuthenticationError(code: Int, msg: CharSequence) {
                    val cancelled = code == BiometricPrompt.ERROR_NEGATIVE_BUTTON ||
                        code == BiometricPrompt.ERROR_USER_CANCELED || code == BiometricPrompt.ERROR_CANCELED
                    if (enroll) reset()
                    done(JSONObject().put("ok", false).put("cancelled", cancelled).put("error", msg.toString()))
                }
            },
        )
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle(title)
            .setSubtitle("Tempelkan sidik jari untuk melanjutkan")
            .setNegativeButtonText("Pakai kode Telegram")
            .setAllowedAuthenticators(BIOMETRIC_STRONG)
            .build()
        prompt.authenticate(info, BiometricPrompt.CryptoObject(sig))
    }
}
