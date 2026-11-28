package com.mnwspro.manual

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.mnwspro.manual.databinding.ActivityMainBinding
import kotlinx.coroutines.launch
import java.text.NumberFormat
import java.util.Locale

class MainActivity : AppCompatActivity() {

    private lateinit var b: ActivityMainBinding
    private lateinit var prefs: Prefs
    private lateinit var api: Api
    private var me: Me? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        b = ActivityMainBinding.inflate(layoutInflater)
        setContentView(b.root)
        prefs = Prefs(this)
        api = Api(prefs)

        b.serverInput.setText(prefs.serverUrl)
        // Kolom alamat server disembunyikan untuk blaster; tekan lama logo untuk menampilkannya.
        b.logo.setOnLongClickListener {
            b.serverInput.visibility = if (b.serverInput.visibility == View.VISIBLE) View.GONE else View.VISIBLE
            true
        }
        b.loginButton.setOnClickListener { doAuth(register = false) }
        b.registerButton.setOnClickListener { doAuth(register = true) }

        b.waGroup.check(if (prefs.waPackage == Prefs.WA_BUSINESS) R.id.waBusiness else R.id.waNormal)
        b.waGroup.setOnCheckedChangeListener { _, id ->
            prefs.waPackage = if (id == R.id.waBusiness) Prefs.WA_BUSINESS else Prefs.WA_PACKAGE
        }
        b.a11yButton.setOnClickListener {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            Toast.makeText(this, getString(R.string.a11y_hint_toast), Toast.LENGTH_LONG).show()
        }
        b.startButton.setOnClickListener { toggleBlast() }
        b.refreshButton.setOnClickListener { refreshMe() }
        b.withdrawButton.setOnClickListener { showWithdrawDialog() }
        b.logoutButton.setOnClickListener {
            Engine.stop()
            prefs.clearSession()
            me = null
            render()
        }

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                Engine.state.collect { renderEngine(it) }
            }
        }
        askNotificationPermission()
        render()
    }

    override fun onResume() {
        super.onResume()
        render()
        if (prefs.token != null) refreshMe()
    }

    // ---------------------------------------------------------------- login

    private fun doAuth(register: Boolean) {
        val server = b.serverInput.text.toString().trim()
        val user = b.usernameInput.text.toString().trim()
        val pass = b.passwordInput.text.toString()
        if (server.isEmpty() || user.isEmpty() || pass.isEmpty()) {
            if (server.isEmpty()) b.serverInput.visibility = View.VISIBLE
            b.loginError.text = getString(R.string.fill_all)
            return
        }
        prefs.serverUrl = server
        b.loginError.text = ""
        b.loginButton.isEnabled = false
        b.registerButton.isEnabled = false
        lifecycleScope.launch {
            try {
                if (register) api.register(user, pass) else api.login(user, pass)
                b.passwordInput.setText("")
                render()
                refreshMe()
            } catch (e: ApiException) {
                prefs.clearSession()
                b.loginError.text = e.message
            } finally {
                b.loginButton.isEnabled = true
                b.registerButton.isEnabled = true
            }
        }
    }

    private fun refreshMe() {
        lifecycleScope.launch {
            try {
                me = api.me()
                renderMe()
            } catch (e: ApiException) {
                if (e.code == 401 || e.code == 403) {
                    Engine.stop()
                    prefs.clearSession()
                    render()
                    b.loginError.text = e.message
                } else {
                    Toast.makeText(this@MainActivity, e.message, Toast.LENGTH_SHORT).show()
                }
            }
        }
    }

    // ---------------------------------------------------------------- blast

    private fun toggleBlast() {
        if (Engine.state.value.running) {
            Engine.stop()
            return
        }
        if (!isWhatsAppInstalled(prefs.waPackage)) {
            alert(getString(R.string.wa_missing))
            return
        }
        if (!isAccessibilityEnabled(this) || Engine.service == null) {
            alert(getString(R.string.a11y_needed)) {
                startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            }
            return
        }
        if (!Engine.start()) {
            alert(getString(R.string.a11y_needed))
        }
    }

    private fun isWhatsAppInstalled(pkg: String): Boolean = try {
        packageManager.getPackageInfo(pkg, 0)
        true
    } catch (e: PackageManager.NameNotFoundException) {
        false
    }

    // ---------------------------------------------------------------- tampilan

    private fun render() {
        val loggedIn = prefs.token != null
        b.loginGroup.visibility = if (loggedIn) View.GONE else View.VISIBLE
        b.homeGroup.visibility = if (loggedIn) View.VISIBLE else View.GONE
        if (!loggedIn) return
        b.helloText.text = getString(R.string.hello, prefs.username ?: "")
        val a11y = isAccessibilityEnabled(this)
        b.a11yStatus.text = getString(if (a11y) R.string.a11y_on else R.string.a11y_off)
        b.a11yStatus.setTextColor(ContextCompat.getColor(this, if (a11y) R.color.ok else R.color.danger))
        b.a11yButton.visibility = if (a11y) View.GONE else View.VISIBLE
        renderMe()
    }

    private fun renderMe() {
        val m = me ?: return
        b.balanceText.text = rupiah(m.balance)
        b.todayText.text = getString(R.string.today_stats, m.todaySent, rupiah(m.todayReward))
        val rewardLabel = when (m.rewardOn) {
            "delivered" -> getString(R.string.reward_on_delivered)
            "read" -> getString(R.string.reward_on_read)
            else -> getString(R.string.reward_on_sent)
        }
        b.delayText.text = getString(R.string.delay_info, m.delayMin, m.delayMax, rewardLabel)
    }

    private fun renderEngine(s: Engine.State) {
        b.startButton.text = getString(if (s.running) R.string.stop else R.string.start)
        b.startButton.backgroundTintList =
            ContextCompat.getColorStateList(this, if (s.running) R.color.danger else R.color.brand)
        b.startButton.setTextColor(
            ContextCompat.getColor(this, if (s.running) R.color.on_danger else R.color.on_brand),
        )
        b.statusText.text = if (s.countdown > 0) "${s.status} · ${s.countdown} dtk" else s.status
        b.sessionText.text = getString(R.string.session_stats, s.sent, s.delivered, s.failed, rupiah(s.reward))
        b.logText.text = s.log.joinToString("\n")
        if (!s.running && me != null && s.sent > 0) refreshMeQuietly()
    }

    private var lastQuietRefresh = 0L
    private fun refreshMeQuietly() {
        val now = System.currentTimeMillis()
        if (now - lastQuietRefresh < 5000) return
        lastQuietRefresh = now
        refreshMe()
    }

    private fun showWithdrawDialog() {
        val m = me
        val pad = (16 * resources.displayMetrics.density).toInt()
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, 0)
        }
        val amount = EditText(this).apply {
            hint = getString(R.string.wd_amount_hint, rupiah(m?.minWithdraw ?: 0.0))
            inputType = InputType.TYPE_CLASS_NUMBER
        }
        val method = EditText(this).apply { hint = getString(R.string.wd_method_hint) }
        val account = EditText(this).apply { hint = getString(R.string.wd_account_hint) }
        box.addView(amount)
        box.addView(method)
        box.addView(account)
        AlertDialog.Builder(this)
            .setTitle(getString(R.string.wd_title, rupiah(m?.balance ?: 0.0)))
            .setView(box)
            .setNegativeButton(R.string.cancel, null)
            .setPositiveButton(R.string.wd_submit) { _, _ ->
                val value = amount.text.toString().toLongOrNull() ?: 0L
                lifecycleScope.launch {
                    try {
                        api.withdraw(value, method.text.toString().trim(), account.text.toString().trim())
                        Toast.makeText(this@MainActivity, R.string.wd_sent, Toast.LENGTH_LONG).show()
                        refreshMe()
                    } catch (e: ApiException) {
                        alert(e.message ?: "Gagal")
                    }
                }
            }
            .show()
    }

    private fun alert(message: String, onOk: (() -> Unit)? = null) {
        AlertDialog.Builder(this)
            .setMessage(message)
            .setPositiveButton(android.R.string.ok) { _, _ -> onOk?.invoke() }
            .show()
    }

    private fun askNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 10)
        }
    }

    companion object {
        private val rupiahFmt: NumberFormat = NumberFormat.getIntegerInstance(Locale("id", "ID"))
        fun rupiah(v: Double) = "Rp" + rupiahFmt.format(Math.round(v))

        fun isAccessibilityEnabled(ctx: Context): Boolean {
            val enabled = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES)
                ?: return false
            val me = ComponentName(ctx, BlastAccessibilityService::class.java)
            return enabled.split(':').any { ComponentName.unflattenFromString(it) == me }
        }
    }
}
