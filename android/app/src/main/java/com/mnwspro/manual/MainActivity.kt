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
import android.widget.FrameLayout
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

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        web = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#0a2623"))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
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

                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (request.isForMainFrame) view.loadDataWithBaseURL(appUrl, offlinePage(), "text/html", "utf-8", null)
                }
            }
        }
        // WebView dibungkus FrameLayout: padding pada WebView sendiri tidak menggeser isi halaman
        // (konten tetap tergambar di bawah status bar), jadi jaraknya dipasang di pembungkus.
        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#0a2623"))
            addView(web, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        }
        setContentView(root)
        // Android 15 (targetSdk 35) selalu edge-to-edge: beri jarak sebesar status bar, navigasi, dan keyboard
        // agar isi halaman tidak tertutup. Diterapkan sama di semua versi Android.
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, root).isAppearanceLightStatusBars = false
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack() else finish()
            }
        })
        askNotificationPermission()
        Updates.schedule(this)
        if (savedInstanceState == null) web.loadUrl(appUrl) else web.restoreState(savedInstanceState)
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

    private fun offlinePage() = """
        <html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
        <body style="margin:0;background:#0a2623;color:#e8fffb;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;text-align:center">
        <div style="padding:24px"><h2>Tidak bisa terhubung</h2>
        <p style="color:#8fc9bf">Periksa koneksi internet kamu, lalu coba lagi.</p>
        <button onclick="location.href='$appUrl'" style="background:#f2b33d;color:#1c1604;border:0;border-radius:12px;padding:12px 28px;font-size:16px;font-weight:bold">Coba lagi</button>
        </div></body></html>
    """.trimIndent()

    private fun askNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 10)
        }
    }

    companion object {
        fun isAccessibilityEnabled(ctx: Context): Boolean {
            val enabled = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES)
                ?: return false
            val me = ComponentName(ctx, BlastAccessibilityService::class.java)
            return enabled.split(':').any { ComponentName.unflattenFromString(it) == me }
        }
    }
}
