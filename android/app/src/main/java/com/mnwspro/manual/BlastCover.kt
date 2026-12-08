package com.mnwspro.manual

import android.accessibilityservice.AccessibilityService
import android.annotation.SuppressLint
import android.graphics.Color
import android.graphics.PixelFormat
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject

/**
 * Penutup layar selama blast & verifikasi nomor: jendela overlay aksesibilitas di atas WhatsApp yang
 * menampilkan log aktivitas (assets/cover, tampilan "Reaktor") dan menahan semua sentuhan, sehingga
 * blaster tidak bisa melihat atau menekan WhatsApp secara manual. Layanan tetap bisa membaca & menekan
 * tombol WhatsApp lewat aksesibilitas (bukan sentuhan), jadi blast tidak terganggu.
 *
 * Jendela tidak bisa difokus (FLAG_NOT_FOCUSABLE): WhatsApp tetap jendela aktif yang dibaca layanan.
 * Semua pemanggilan aman dari thread mana pun.
 */
class BlastCover(private val svc: AccessibilityService, private val onStop: () -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private val wm get() = svc.getSystemService(WindowManager::class.java)
    private var web: WebView? = null
    private var ready = false
    private val pending = ArrayList<String>()

    val showing get() = web != null
    private var lp: WindowManager.LayoutParams? = null
    private var passThrough = false

    /**
     * Minggir sementara (tidak terlihat & tidak menahan sentuhan) selama WhatsApp tidak tampil: dialog sistem HP
     * (mis. "Izinkan membuka WhatsApp?" di Oppo/Realme/Vivo) harus bisa dilihat & ditekan blaster. Begitu
     * WhatsApp tampil lagi, penutup kembali.
     */
    fun setPassThrough(on: Boolean) = main.post {
        val w = web ?: return@post
        val p = lp ?: return@post
        if (passThrough == on) return@post
        passThrough = on
        p.flags = if (on) p.flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE else p.flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE.inv()
        p.alpha = if (on) 0f else 1f
        runCatching { wm.updateViewLayout(w, p) }
    }

    /** Tampilkan penutup. [mode] "blast" atau "verify"; [phone] nomor yang diverifikasi. */
    fun show(mode: String, lang: String, phone: String = "") = main.post {
        val init = JSONObject().put("mode", mode).put("lang", lang).put("phone", mask(phone))
            .put("top", dp(dimen("status_bar_height"))).put("bottom", dp(dimen("navigation_bar_height")))
        if (web != null) { js("cover.init($init)"); return@post }
        runCatching { attach() }.onFailure { web = null; return@post }
        js("cover.init($init)")
    }

    fun hide() = main.post {
        val w = web ?: return@post
        web = null
        lp = null
        passThrough = false
        ready = false
        pending.clear()
        runCatching { wm.removeView(w) }
        runCatching { w.destroy() }
    }

    /** Tahap yang sedang dikerjakan: open, prep, type, send, watch, check, draft, verify, wait, rest, brest, server. */
    fun phase(kind: String, phone: String? = null, pct: Int = -1, n: String? = null, id: Long? = null) {
        val o = JSONObject().put("k", kind).put("p", pct)
        if (phone != null) o.put("ph", mask(phone))
        if (n != null) o.put("n", n)
        if (id != null) o.put("id", id)
        post("cover.phase($o)")
    }

    /** Baris hasil per nomor (diperbarui bila centang naik). [tick]: read, delivered, sent, pending, failed, invalid, unconfirmed. */
    fun row(id: Long, phone: String, tick: String, reward: Double = 0.0) {
        post("cover.row(${JSONObject().put("id", id).put("ph", mask(phone)).put("tk", tick).put("rw", reward)})")
    }

    fun stats(s: Engine.State) {
        post("cover.stats(${JSONObject().put("sent", s.sent).put("c2", s.delivered).put("rw", s.reward).put("cd", s.countdown)})")
    }

    private fun post(script: String) = main.post { if (web != null) js(script) }

    private fun js(script: String) {
        val w = web ?: return
        if (!ready) { pending.add(script); return }
        w.evaluateJavascript(script, null)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun attach() {
        val w = WebView(svc).apply {
            setBackgroundColor(Color.parseColor("#04110f"))
            settings.javaScriptEnabled = true
            settings.allowFileAccess = true
            settings.setSupportZoom(false)
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            overScrollMode = WebView.OVER_SCROLL_NEVER
            isLongClickable = false
            setOnLongClickListener { true }
            addJavascriptInterface(Bridge(), "AproCover")
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String?) {
                    if (view !== web) return
                    ready = true
                    pending.forEach { view.evaluateJavascript(it, null) }
                    pending.clear()
                }
            }
        }
        @Suppress("DEPRECATION")
        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
            PixelFormat.OPAQUE,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            if (android.os.Build.VERSION.SDK_INT >= 28) {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        web = w
        this.lp = lp
        passThrough = false
        ready = false
        wm.addView(w, lp)
        w.loadUrl("file:///android_asset/cover/index.html")
    }

    private inner class Bridge {
        @JavascriptInterface
        fun stop() { main.post { onStop() } }
    }

    private fun dimen(name: String): Int {
        val id = svc.resources.getIdentifier(name, "dimen", "android")
        return if (id > 0) svc.resources.getDimensionPixelSize(id) else 0
    }

    private fun dp(px: Int) = (px / svc.resources.displayMetrics.density).toInt()

    companion object {
        /** Hanya 4 digit terakhir: kode negara tidak tampil, jadi nomor pantau tidak bisa dikenali. */
        fun mask(phone: String): String {
            val d = phone.filter { it.isDigit() }
            return if (d.isEmpty()) "" else "••••" + d.takeLast(4)
        }
    }
}
