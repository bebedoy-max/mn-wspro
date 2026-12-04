package com.mnwspro.manual

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.webkit.JavascriptInterface
import androidx.fragment.app.FragmentActivity
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/**
 * Jembatan JavaScript `window.WSProNative` untuk aplikasi worker (/app) di WebView.
 * Tampilan ada di server; mesin blast, izin HP, dan sesi tetap di sisi Android.
 */
class WebBridge(private val activity: Activity, private val prefs: Prefs) {
    private val main = Handler(Looper.getMainLooper())

    private fun installed(pkg: String) = try {
        activity.packageManager.getPackageInfo(pkg, 0); true
    } catch (e: PackageManager.NameNotFoundException) {
        false
    }

    @JavascriptInterface
    fun getState(): String {
        val s = Engine.state.value
        return JSONObject()
            .put("running", s.running)
            .put("status", s.status)
            .put("countdown", s.countdown)
            .put("sent", s.sent)
            .put("delivered", s.delivered)
            .put("failed", s.failed)
            .put("reward", s.reward)
            .put("log", JSONArray(Engine.formatLog(s.log).split("\n").filter { it.isNotBlank() }.take(10)))
            .put("a11y", MainActivity.isAccessibilityEnabled(activity) && Engine.service != null)
            .put("waPackage", prefs.waPackage)
            .put("autoA11yOff", prefs.autoA11yOff)
            .put("notice", s.notice ?: JSONObject.NULL)
            .put("noticeId", s.noticeId)
            .put("verify", JSONObject().put("status", s.verifyStatus).put("phone", s.verifyPhone).put("message", s.verifyMessage))
            .put("senderPhone", prefs.senderPhone)
            .put("waInstalled", JSONObject().put("normal", installed(Prefs.WA_PACKAGE)).put("business", installed(Prefs.WA_BUSINESS)))
            .toString()
    }

    /** Mulai blast; mengembalikan {ok} atau {ok:false, error, need}. */
    @JavascriptInterface
    fun start(): String {
        val err = when {
            prefs.token.isNullOrBlank() -> "Silakan login dulu" to "login"
            !installed(prefs.waPackage) -> "Aplikasi WhatsApp yang dipilih belum terpasang di HP ini" to "whatsapp"
            !MainActivity.isAccessibilityEnabled(activity) || Engine.service == null ->
                "Aksesibilitas APRO BC belum aktif" to "accessibility"
            else -> null
        }
        if (err != null) return JSONObject().put("ok", false).put("error", err.first).put("need", err.second).toString()
        main.post { Engine.start() }
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun stop() {
        main.post { Engine.stop() }
    }

    @JavascriptInterface
    fun setWaPackage(pkg: String) {
        if (pkg == Prefs.WA_PACKAGE || pkg == Prefs.WA_BUSINESS) prefs.waPackage = pkg
    }

    /** Nomor WhatsApp pengirim yang diverifikasi setiap START. */
    @JavascriptInterface
    fun setSenderPhone(phone: String) {
        prefs.senderPhone = phone
    }

    /** Verifikasi nomor: WhatsApp dibuka sebentar ke chat nomor itu, hasil dibaca lewat getState().verify. */
    @JavascriptInterface
    fun verifyNumber(phone: String): Boolean {
        val svc = Engine.service ?: return false
        prefs.senderPhone = phone
        main.post { svc.startVerify(phone) }
        return true
    }

    @JavascriptInterface
    fun setAutoA11yOff(on: Boolean) {
        prefs.autoA11yOff = on
    }

    /** Matikan Aksesibilitas sekarang (mis. sebelum membuka aplikasi bank). */
    @JavascriptInterface
    fun disableAccessibility(): Boolean {
        val svc = Engine.service ?: return false
        main.post { svc.turnOff() }
        return true
    }

    @JavascriptInterface
    fun setSession(token: String, username: String) {
        prefs.token = token
        prefs.username = username
    }

    @JavascriptInterface
    fun clearSession() {
        main.post { Engine.stop() }
        prefs.clearSession()
    }

    @JavascriptInterface
    fun getToken(): String = prefs.token.orEmpty()

    @JavascriptInterface
    fun getVersion(): String =
        JSONObject().put("versionName", BuildConfig.VERSION_NAME).put("versionCode", BuildConfig.VERSION_CODE).toString()

    @JavascriptInterface
    fun openAccessibility() = open(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))

    @JavascriptInterface
    fun openAppInfo() =
        open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${activity.packageName}")))

    /** Pengaturan baterai ada di Info aplikasi (Baterai -> Tanpa batasan). */
    @JavascriptInterface
    fun openBatterySettings() = openAppInfo()

    @JavascriptInterface
    fun openUrl(url: String) {
        if (url.startsWith("http://") || url.startsWith("https://")) open(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
    }

    @JavascriptInterface
    fun share(text: String) {
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
        open(Intent.createChooser(send, "Bagikan kode referal"))
    }

    // ---------- Bahasa & notifikasi bersuara ----------

    /** Bahasa aplikasi dari halaman (en, id, zh, hi, ur): teks notifikasi & status blast. */
    @JavascriptInterface
    fun setLanguage(lang: String) {
        if (lang in setOf("en", "id", "zh", "hi", "ur")) prefs.lang = lang
    }

    /** Cek penarikan diproses / kampanye baru sekarang (dipanggil halaman tiap ~30 detik). */
    @JavascriptInterface
    fun checkEvents() {
        val ctx = activity.applicationContext
        kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.IO).launch { Events.check(ctx) }
    }

    // ---------- Sidik jari (verifikasi penarikan / ganti sandi / ganti Telegram) ----------

    /** {available, keyId}: available = HP punya sidik jari kuat yang terdaftar. */
    @JavascriptInterface
    fun bioStatus(): String =
        JSONObject().put("available", Bio.available(activity)).put("keyId", Bio.keyId() ?: JSONObject.NULL).toString()

    /** Tanda tangani nonce dengan sidik jari; hasil dikirim ke window.__aproBio(cbId, hasil). */
    @JavascriptInterface
    fun bioSign(nonce: String, title: String, cbId: String) = bio(nonce, title, cbId, false)

    /** Buat kunci sidik jari baru lalu tanda tangani nonce (hasil berisi publicKey untuk didaftarkan ke server). */
    @JavascriptInterface
    fun bioEnroll(nonce: String, title: String, cbId: String) = bio(nonce, title, cbId, true)

    @JavascriptInterface
    fun bioReset() = Bio.reset()

    private fun bio(nonce: String, title: String, cbId: String, enroll: Boolean) {
        val act = activity as? FragmentActivity ?: return reply(cbId, JSONObject().put("ok", false).put("error", "Tidak didukung"))
        main.post {
            runCatching { Bio.sign(act, nonce, title, enroll) { reply(cbId, it) } }
                .onFailure { reply(cbId, JSONObject().put("ok", false).put("error", it.message ?: "Gagal")) }
        }
    }

    private fun reply(cbId: String, result: JSONObject) {
        main.post {
            val js = "window.__aproBio && window.__aproBio(${JSONObject.quote(cbId)}, ${result})"
            (activity as? MainActivity)?.runJs(js)
        }
    }

    private fun open(intent: Intent) {
        main.post {
            runCatching { activity.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
    }
}
