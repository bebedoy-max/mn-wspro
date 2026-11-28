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
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.google.android.material.dialog.MaterialAlertDialogBuilder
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
        b.withdrawButton.setOnClickListener { startWithdraw() }
        // Kotak log setinggi 10 baris; sisanya di-scroll.
        b.logText.post {
            b.logScroll.layoutParams = b.logScroll.layoutParams.apply {
                height = b.logText.lineHeight * 10 + b.logScroll.paddingTop + b.logScroll.paddingBottom
            }
        }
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
        Updates.schedule(this)
        b.versionText.text = getString(R.string.app_version, BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE)
        b.updateButton.setOnClickListener { me?.appRelease?.let { startUpdate(it) } }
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
        me?.appRelease?.let { r ->
            if (r.isNewer && r.forceUpdate) {
                alert(getString(R.string.update_required_start)) { startUpdate(r) }
                return
            }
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

    private var forceDialog: AlertDialog? = null

    private fun renderUpdate(release: AppRelease?) {
        val show = release != null && release.isNewer
        b.updateCard.visibility = if (show) View.VISIBLE else View.GONE
        if (!show || release == null) {
            forceDialog?.dismiss()
            forceDialog = null
            return
        }
        val size = if (release.sizeBytes > 0) "%.1f MB".format(release.sizeBytes / 1_048_576.0) else ""
        b.updateText.text = getString(R.string.update_card, release.versionName, size)
        b.updateNotes.text = listOf(release.notes, getString(R.string.update_howto)).filter { it.isNotBlank() }.joinToString("\n\n")
        Updates.maybeNotify(this, release)
        if (release.forceUpdate && forceDialog?.isShowing != true) {
            if (Engine.state.value.running) Engine.stop()
            forceDialog = MaterialAlertDialogBuilder(this)
                .setTitle(R.string.update_notif_title)
                .setMessage(getString(R.string.update_force, release.versionName) + "\n\n" + getString(R.string.update_howto))
                .setCancelable(false)
                .setPositiveButton(R.string.update_now, null)
                .create()
                .also { d ->
                    d.setOnShowListener {
                        // Tombol tidak menutup dialog: blaster tetap harus update.
                        d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener { startUpdate(release) }
                    }
                    d.show()
                }
        }
    }

    private fun startUpdate(release: AppRelease) {
        if (Engine.state.value.running) Engine.stop()
        try {
            Updates.openDownload(this, release)
        } catch (e: Exception) {
            alert("Buka di browser: ${api.apkUrl(release)}")
        }
    }

    private fun renderMe() {
        val m = me ?: return
        renderUpdate(m.appRelease)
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
        b.logText.text = Engine.formatLog(s.log)
        if (!s.running && me != null && s.sent > 0) refreshMeQuietly()
    }

    private var lastQuietRefresh = 0L
    private fun refreshMeQuietly() {
        val now = System.currentTimeMillis()
        if (now - lastQuietRefresh < 5000) return
        lastQuietRefresh = now
        refreshMe()
    }

    // ---------------------------------------------------------------- penarikan

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun dialogBox() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(20), dp(8), dp(20), 0)
    }

    private fun label(text: String, color: Int = R.color.muted) = TextView(this).apply {
        this.text = text
        setTextColor(ContextCompat.getColor(this@MainActivity, color))
        textSize = 13f
        setPadding(0, dp(6), 0, dp(2))
    }

    /** Tarik saldo: wajib punya rekening dulu, lalu jumlah antara minimal admin dan saldo. */
    private fun startWithdraw() {
        val m = me ?: run { refreshMe(); return }
        if (m.payoutAccount == null) showAccountDialog { showWithdrawDialog() } else showWithdrawDialog()
    }

    private fun showAccountDialog(onSaved: () -> Unit) {
        lifecycleScope.launch {
            val providers = try {
                api.providers()
            } catch (e: ApiException) {
                alert(e.message ?: "Gagal memuat daftar bank")
                return@launch
            }
            if (providers.isEmpty()) {
                alert("Belum ada bank / e-wallet yang tersedia. Hubungi admin.")
                return@launch
            }
            val current = me?.payoutAccount
            val box = dialogBox()
            box.addView(label(getString(R.string.acc_intro)))
            box.addView(label(getString(R.string.acc_provider)))
            val spinner = Spinner(this@MainActivity).apply {
                adapter = ArrayAdapter(this@MainActivity, android.R.layout.simple_spinner_dropdown_item, providers)
                val idx = providers.indexOfFirst { it.id == current?.providerId }
                if (idx >= 0) setSelection(idx)
            }
            box.addView(spinner)
            val digits = label("")
            val number = EditText(this@MainActivity).apply {
                hint = getString(R.string.acc_number_hint)
                inputType = InputType.TYPE_CLASS_NUMBER
                setText(current?.number ?: "")
            }
            val name = EditText(this@MainActivity).apply {
                hint = getString(R.string.acc_name_hint)
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PERSON_NAME or
                    InputType.TYPE_TEXT_FLAG_CAP_WORDS
                setText(current?.name ?: "")
            }
            box.addView(number)
            box.addView(digits)
            box.addView(name)
            fun selected() = providers[spinner.selectedItemPosition.coerceAtLeast(0)]
            fun updateDigits() {
                digits.text = getString(R.string.acc_number_digits, selected().digitsLabel)
            }
            spinner.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                override fun onItemSelected(p: AdapterView<*>?, v: View?, pos: Int, id: Long) = updateDigits()
                override fun onNothingSelected(p: AdapterView<*>?) = Unit
            }
            updateDigits()

            val dialog = MaterialAlertDialogBuilder(this@MainActivity)
                .setTitle(R.string.acc_title)
                .setView(box)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.acc_save, null)
                .create()
            dialog.setOnShowListener {
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener { btn ->
                    val p = selected()
                    val num = number.text.toString().filter { it.isDigit() }
                    val nm = name.text.toString().trim().replace(Regex("\\s+"), " ")
                    if (num.length < p.digitsMin || num.length > p.digitsMax) {
                        number.error = getString(R.string.acc_err_number, p.name, p.digitsLabel)
                        return@setOnClickListener
                    }
                    if (!nm.matches(Regex("^[A-Za-z .,'-]{3,60}$"))) {
                        name.error = getString(R.string.acc_err_name)
                        return@setOnClickListener
                    }
                    btn.isEnabled = false
                    lifecycleScope.launch {
                        try {
                            val acc = api.saveAccount(p.id, num, nm)
                            me = me?.copy(payoutAccount = acc)
                            dialog.dismiss()
                            Toast.makeText(this@MainActivity, R.string.acc_saved, Toast.LENGTH_SHORT).show()
                            onSaved()
                        } catch (e: ApiException) {
                            btn.isEnabled = true
                            alert(e.message ?: "Gagal menyimpan rekening")
                        }
                    }
                }
            }
            dialog.show()
        }
    }

    private fun showWithdrawDialog() {
        val m = me ?: return
        val acc = m.payoutAccount ?: return showAccountDialog { showWithdrawDialog() }
        val min = m.minWithdraw
        val max = kotlin.math.floor(m.balance)
        if (max < min || max <= 0) {
            alert(getString(R.string.wd_not_enough, rupiah(min), rupiah(m.balance)))
            return
        }
        val box = dialogBox()
        box.addView(label(getString(R.string.wd_to, acc.label), R.color.text))
        val change = label(getString(R.string.wd_change_account), R.color.brand).apply { setPadding(0, dp(2), 0, dp(10)) }
        box.addView(change)
        val amount = EditText(this).apply {
            hint = getString(R.string.wd_amount_hint, rupiah(min))
            inputType = InputType.TYPE_CLASS_NUMBER
        }
        box.addView(amount)
        box.addView(label(getString(R.string.wd_limits, rupiah(min), rupiah(max))))
        val all = label(getString(R.string.wd_all), R.color.brand).apply { setPadding(0, dp(4), 0, dp(8)) }
        all.setOnClickListener { amount.setText(max.toLong().toString()) }
        box.addView(all)

        val dialog = MaterialAlertDialogBuilder(this)
            .setTitle(getString(R.string.wd_title, rupiah(m.balance)))
            .setView(box)
            .setNegativeButton(R.string.cancel, null)
            .setPositiveButton(R.string.wd_submit, null)
            .create()
        change.setOnClickListener {
            dialog.dismiss()
            showAccountDialog { showWithdrawDialog() }
        }
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener { btn ->
                val value = amount.text.toString().toLongOrNull() ?: 0L
                when {
                    value < min -> { amount.error = getString(R.string.wd_err_min, rupiah(min)); return@setOnClickListener }
                    value > max -> { amount.error = getString(R.string.wd_err_max, rupiah(max)); return@setOnClickListener }
                }
                btn.isEnabled = false
                lifecycleScope.launch {
                    try {
                        api.withdraw(value)
                        dialog.dismiss()
                        Toast.makeText(this@MainActivity, R.string.wd_sent, Toast.LENGTH_LONG).show()
                        refreshMe()
                    } catch (e: ApiException) {
                        btn.isEnabled = true
                        alert(e.message ?: "Gagal")
                    }
                }
            }
        }
        dialog.show()
    }

    private fun alert(message: String, onOk: (() -> Unit)? = null) {
        MaterialAlertDialogBuilder(this)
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
