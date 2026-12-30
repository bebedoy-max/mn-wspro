package com.mnwspro.manual

import android.Manifest
import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.widget.LinearLayout
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

/**
 * Aplikasi worker = halaman /app di server (tampilan sama dengan WS Pro web) di dalam WebView.
 * Blast, izin, dan sesi dijembatani lewat [WebBridge] (window.WSProNative).
 */
class MainActivity : AppCompatActivity() {

    private lateinit var web: WebView
    private lateinit var prefs: Prefs
    private val appUrl get() = "${prefs.serverUrl}/app/"

    /** Jalankan JavaScript di halaman (balasan asinkron dari jembatan, mis. hasil sidik jari). */
    fun runJs(js: String) {
        if (::web.isInitialized) web.evaluateJavascript(js, null)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        web = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#0a2623"))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            // Tanpa zoom: zoom tak sengaja membuat elemen tetap (menu bawah) tampak ikut tergulir.
            settings.setSupportZoom(false)
            settings.builtInZoomControls = false
            settings.displayZoomControls = false
            settings.userAgentString = "${settings.userAgentString} AproBCApp/${BuildConfig.VERSION_NAME}"
            addJavascriptInterface(WebBridge(this@MainActivity, prefs), "WSProNative")
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val url = request.url.toString()
                    // Halaman aplikasi tetap di WebView; unduhan APK, explorer, dsb. dibuka di browser.
                    if (url.startsWith(appUrl) || url == appUrl.trimEnd('/')) return false
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
                    return true
                }

                override fun onPageFinished(view: WebView, url: String?) {
                    view.evaluateJavascript(TRACK_INPUT_JS, null)
                }

                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (request.isForMainFrame) view.loadDataWithBaseURL(appUrl, offlinePage(), "text/html", "utf-8", null)
                }
            }
        }
        // Tata letak: [area status bar berwarna hijau] [WebView] [area navigasi HP].
        // Area atas/bawah adalah view terpisah (bukan padding), sehingga tinggi WebView pas dengan layar
        // dan menu bawah halaman (position: fixed) selalu tetap di tempatnya saat digulir.
        val topBar = View(this).apply { setBackgroundColor(Color.parseColor("#0f4c47")) }
        val bottomBar = View(this).apply { setBackgroundColor(Color.parseColor("#0f2f2b")) }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0a2623"))
            addView(topBar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0))
            addView(web, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
            addView(bottomBar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0))
        }
        setContentView(root)
        // Android 15 (targetSdk 35) selalu edge-to-edge; diterapkan sama di semua versi Android.
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, root).isAppearanceLightStatusBars = false
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, 0, bars.right, 0)
            topBar.layoutParams = topBar.layoutParams.apply { height = bars.top }
            bottomBar.layoutParams = bottomBar.layoutParams.apply { height = maxOf(bars.bottom, ime.bottom) }
            WindowInsetsCompat.CONSUMED
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack() else finish()
            }
        })
        askNotificationPermission()
        askLegacyStoragePermission()
        Updates.schedule(this)
        Events.schedule(this)
        Push.refresh(this)
        val target = if (savedInstanceState == null) handleTap(intent) else null
        if (savedInstanceState == null) web.loadUrl(appUrl + (target ?: "")) else web.restoreState(savedInstanceState)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleTap(intent)?.let { runJs("location.hash = ${org.json.JSONObject.quote(it)}") }
    }

    /**
     * Notifikasi push diketuk. Saat aplikasi tertutup Android menampilkan push sendiri dan membuka aplikasi ini
     * dengan data push sebagai extra: update APK -> langsung unduh APK; kampanye / data baru -> halaman blast; penarikan -> Klaim Dana.
     * Mengembalikan hash halaman tujuan, atau null.
     */
    private fun handleTap(i: Intent?): String? {
        i ?: return null
        // Admin menyertakan link (promosi): ketuk notif -> buka browser ke link tsb.
        val link = i.getStringExtra("link")
        i.removeExtra("link")
        if (!link.isNullOrBlank() && (link.startsWith("http://") || link.startsWith("https://"))) {
            runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            return null
        }
        val type = i.getStringExtra("type") ?: return null
        i.removeExtra("type")
        return when (type) {
            "update" -> { runCatching { startActivity(Events.downloadIntent(this, i.getStringExtra("code"))) }; "#/settings" }
            "campaign", "data" -> "#/blast"
            "withdraw" -> "#/claim"
            else -> null
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
    }

    override fun onPause() {
        web.onPause()
        super.onPause()
    }

    /**
     * Kembali dari Recent Apps / aplikasi lain: kolom isian yang tadi sedang diketik (mis. nomor verifikasi WA)
     * difokuskan lagi, kursor di akhir teks, dan keyboard dimunculkan kembali tanpa perlu mengetuk kolomnya.
     */
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus || !::web.isInitialized) return
        web.postDelayed({
            web.evaluateJavascript(RESTORE_INPUT_JS) { r ->
                if (r == "true") {
                    web.requestFocus()
                    (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).showSoftInput(web, InputMethodManager.SHOW_IMPLICIT)
                }
            }
        }, 250)
    }

    private fun offlinePage() = """
        <html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
        <body style="margin:0;background:#0a2623;color:#e8fffb;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;text-align:center">
        <div style="padding:24px"><h2>Tidak bisa terhubung</h2>
        <p style="color:#8fc9bf">Periksa koneksi internet kamu, lalu coba lagi.</p>
        <button onclick="location.href='$appUrl'" style="background:#f2b33d;color:#1c1604;border:0;border-radius:12px;padding:12px 28px;font-size:16px;font-weight:bold">Coba lagi</button>
        </div></body></html>
    """.trimIndent()

    private var contactsCb: String? = null

    /** Izin baca/tulis kontak untuk pilihan "Simpan kontak"; hasil ke window.__aproContacts(cbId, granted). */
    fun askContactsPermission(cbId: String) {
        if (Contacts.granted(this)) return contactsReply(cbId, true)
        contactsCb = cbId
        requestPermissions(arrayOf(Manifest.permission.READ_CONTACTS, Manifest.permission.WRITE_CONTACTS), REQ_CONTACTS)
    }

    private fun contactsReply(cbId: String, ok: Boolean) =
        runJs("window.__aproContacts && window.__aproContacts(${org.json.JSONObject.quote(cbId)}, $ok)")

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_CONTACTS) {
            contactsCb?.let { contactsReply(it, Contacts.granted(this)) }
            contactsCb = null
        }
    }

    /**
     * Android 9 ke bawah: izin penyimpanan agar gambar bisa disimpan ke galeri (dipakai "Lampirkan dari galeri").
     * Android 10+ tidak perlu izin ini (scoped storage), jadi tidak diminta.
     */
    private fun askLegacyStoragePermission() {
        if (Build.VERSION.SDK_INT < 29 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE), 12)
        }
    }

    private fun askNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 10)
        }
    }

    companion object {
        /** Mencatat kolom isian yang sedang diketik. Tetap tercatat saat jendela aplikasi kehilangan fokus (Recent Apps). */
        private const val TRACK_INPUT_JS = """(function(){if(window.__aproKbTrack)return;window.__aproKbTrack=1;
document.addEventListener('focusin',function(e){var t=e.target;if(t&&(t.tagName==='TEXTAREA'||(t.tagName==='INPUT'&&!/^(checkbox|radio|button|submit|file|range|color|hidden)$/.test(t.type)))&&!t.readOnly&&!t.disabled)window.__aproKb=t;else window.__aproKb=null;},true);
document.addEventListener('focusout',function(e){setTimeout(function(){if(document.hasFocus()&&document.activeElement!==window.__aproKb)window.__aproKb=null;},0);},true);})()"""

        private const val RESTORE_INPUT_JS = """(function(){var t=window.__aproKb;if(!t||!t.isConnected||t.disabled||!t.offsetParent)return false;
t.focus({preventScroll:true});try{var n=t.value.length;t.setSelectionRange(n,n);}catch(e){}return document.activeElement===t;})()"""

        private const val REQ_CONTACTS = 11

        fun isAccessibilityEnabled(ctx: Context): Boolean {
            val enabled = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES)
                ?: return false
            val me = ComponentName(ctx, BlastAccessibilityService::class.java)
            return enabled.split(':').any { ComponentName.unflattenFromString(it) == me }
        }
    }
}
