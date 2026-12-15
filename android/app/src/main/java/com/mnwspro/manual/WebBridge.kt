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
            .put("contacts", Contacts.granted(activity))
            // Island / profil kerja / Dual Apps / Second Space: pengguna Android selain utama (id 0).
            // Android tidak menjalankan layanan Aksesibilitas dari profil seperti itu.
            .put("otherProfile", android.os.Process.myUserHandle().hashCode() != 0)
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

    /** Deteksi nomor otomatis (Setelan › Profil WhatsApp), lalu verifikasi; hasil lewat getState().verify. */
    @JavascriptInterface
    fun detectNumber(): Boolean {
        val svc = Engine.service ?: return false
        // Langsung "running" agar halaman tidak membaca hasil verifikasi lama.
        Engine.update { it.copy(verifyStatus = "running", verifyPhone = "", verifyMessage = "") }
        main.post { svc.startDetect() }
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
        Push.refresh(activity)
    }

    @JavascriptInterface
    fun clearSession() {
        main.post { Engine.stop() }
        Push.unregister(activity)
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
    fun openUrl(url: String): Boolean {
        val uri = Uri.parse(url)
        val scheme = uri.scheme?.lowercase()
        if (scheme !in setOf("http", "https", "tg")) return false
        val host = uri.host?.lowercase().orEmpty()
        val isTelegram = scheme == "tg" || host == "t.me" || host == "telegram.me" || host == "www.t.me"
        if (!isTelegram) { open(Intent(Intent.ACTION_VIEW, uri)); return true }
        // Link Telegram: buka langsung aplikasi Telegram (bila terpasang), baru browser sebagai cadangan.
        val tg = if (scheme == "tg") uri else telegramDeepLink(uri)
        val tries = buildList {
            for (pkg in TELEGRAM_APPS) {
                add(Intent(Intent.ACTION_VIEW, tg).setPackage(pkg))
                if (scheme != "tg") add(Intent(Intent.ACTION_VIEW, uri).setPackage(pkg))
            }
            add(Intent(Intent.ACTION_VIEW, tg))
            if (scheme != "tg") add(Intent(Intent.ACTION_VIEW, uri))
        }
        for (i in tries) {
            val ok = try {
                activity.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); true
            } catch (e: Exception) { false }
            if (ok) return true
        }
        return false
    }

    /** https://t.me/<bot>?start=<kode> -> tg://resolve?domain=<bot>&start=<kode> */
    private fun telegramDeepLink(uri: Uri): Uri {
        val name = uri.pathSegments.firstOrNull().orEmpty()
        val b = Uri.Builder().scheme("tg").authority("resolve").appendQueryParameter("domain", name)
        uri.getQueryParameter("start")?.let { b.appendQueryParameter("start", it) }
        return b.build()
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
        if (lang in setOf("en", "id", "zh", "hi", "ur") && prefs.lang != lang) {
            prefs.lang = lang
            Push.refresh(activity) // teks push mengikuti bahasa baru
        }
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

    /** Izin kontak (pilihan Simpan kontak) sudah diberikan. */
    @JavascriptInterface
    fun contactsGranted(): Boolean = Contacts.granted(activity)

    /** Minta izin kontak; hasil dikirim ke window.__aproContacts(cbId, granted). */
    @JavascriptInterface
    fun requestContacts(cbId: String) {
        val act = activity as? MainActivity ?: return
        main.post { act.askContactsPermission(cbId) }
    }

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

    private companion object {
        val TELEGRAM_APPS = listOf("org.telegram.messenger", "org.telegram.messenger.web", "org.telegram.plus", "org.thunderdog.challegram")
    }

    private fun open(intent: Intent) {
        main.post {
            runCatching { activity.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
    }
}
