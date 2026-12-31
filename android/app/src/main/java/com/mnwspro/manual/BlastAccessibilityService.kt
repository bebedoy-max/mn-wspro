package com.mnwspro.manual

import android.accessibilityservice.AccessibilityService
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Bundle
import android.os.PowerManager
import android.os.SystemClock
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.coroutines.coroutineContext
import java.io.File
import kotlin.random.Random

/**
 * Inti otomatisasi. Layanan aksesibilitas dipakai karena:
 *  1. hanya layanan inilah yang boleh membaca & menekan tombol di aplikasi WhatsApp, dan
 *  2. Android mengizinkannya membuka aplikasi lain dari latar belakang.
 *
 * Siklus per pesan: ambil tugas -> buka chat WhatsApp berisi pesan -> tekan Kirim ->
 * pantau centang selama jeda acak (min-maks dari server, minimal 15 dtk) -> lapor -> ulangi.
 */
class BlastAccessibilityService : AccessibilityService() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var job: Job? = null
    private lateinit var prefs: Prefs
    private lateinit var api: Api
    private var wakeLock: PowerManager.WakeLock? = null

    /** Penutup layar selama blast & verifikasi: WhatsApp tidak terlihat dan tidak bisa disentuh manual. */
    private lateinit var cover: BlastCover
    private var coverStats: Job? = null
    private var coverWatch: Job? = null

    /** Tugas yang sedang dikerjakan; dilepas ke antrean bila STOP sebelum tombol Kirim ditekan. */
    @Volatile private var currentTaskId: Long? = null
    @Volatile private var currentClicked = false
    /** Status centang tugas saat ini sudah dilaporkan ke server. */
    @Volatile private var currentReported = false

    /** Blaster menyentuh WhatsApp saat blast berjalan (mis. ganti akun): nomor diperiksa ulang sebelum pesan berikutnya. */
    @Volatile private var touchedWa = false

    /** Nomor berikutnya yang sudah diambil lebih awal (prefetch) saat pesan sekarang masih diproses. */
    @Volatile private var prefetched: Task? = null

    /** Nomor yang kontaknya sudah disimpan lebih awal (saat prefetch) agar tidak disimpan ulang. */
    private val preSaved = java.util.Collections.synchronizedSet(HashSet<String>())
    private var prefetchJob: Job? = null

    /** Mode Batch: nomor yang tombol Kirim-nya sudah ditekan tapi centangnya belum dilaporkan. */
    private val batchClicked = java.util.Collections.synchronizedSet(LinkedHashSet<Long>())

    /** Mode Batch: nomor batch yang belum dilaporkan (dilepas ke antrean bila STOP). */
    private val batchOpen = java.util.Collections.synchronizedSet(LinkedHashSet<Long>())
    /** Nomor tujuan tiap tugas batch (id -> nomor), untuk membaca centang dari daftar chat saat batch terputus. */
    private val batchPhones = java.util.concurrent.ConcurrentHashMap<Long, String>()

    /** Penghitung beruntun untuk berhenti otomatis (dipakai mode Normal & Batch). */
    private class Streaks { var unconfirmed = 0; var failed = 0 }

    private val stopReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            stopBlast()
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        prefs = Prefs(this)
        api = Api(prefs)
        Engine.service = this
        cover = BlastCover(this) { stopBlast() }
        scope.launch(Dispatchers.IO) { Contacts.cleanup(this@BlastAccessibilityService, force = true) }
        createChannel()
        ContextCompat.registerReceiver(
            this, stopReceiver, IntentFilter(ACTION_STOP), ContextCompat.RECEIVER_NOT_EXPORTED,
        )
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Layar dibaca dengan polling di dalam siklus. Event klik hanya dipakai untuk mengenali sentuhan
        // blaster di WhatsApp selama blast (klik oleh aplikasi ini sendiri diabaikan).
        val e = event ?: return
        if (job?.isActive != true) return
        if (e.eventType != AccessibilityEvent.TYPE_VIEW_CLICKED && e.eventType != AccessibilityEvent.TYPE_VIEW_LONG_CLICKED) return
        if (e.packageName?.toString() != prefs.waPackage) return
        if (SystemClock.elapsedRealtime() - WaScreen.lastClickAt < 2_500) return
        touchedWa = true
    }

    override fun onInterrupt() {}

    override fun onUnbind(intent: Intent?): Boolean {
        stopBlast()
        Engine.service = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        stopBlast()
        if (::cover.isInitialized) cover.hide()
        Engine.service = null
        runCatching { unregisterReceiver(stopReceiver) }
        scope.cancel()
        super.onDestroy()
    }

    fun startBlast() {
        if (job?.isActive == true) return
        job = scope.launch { runLoop() }
    }

    fun stopBlast() {
        job?.cancel()
        job = null
    }

    /**
     * Matikan layanan Aksesibilitas aplikasi ini (sama seperti mematikan tombolnya di Setelan).
     * Aplikasi bank (Livin, BCA, dll.) menolak dibuka selama ada aksesibilitas aplikasi lain yang aktif.
     */
    fun turnOff() {
        stopBlast()
        Engine.service = null
        disableSelf()
    }

    // ---------------------------------------------------------------- siklus utama

    private suspend fun runLoop() {
        Engine.update { it.copy(running = true, sent = 0, delivered = 0, failed = 0, reward = 0.0) }
        Engine.status("Blast dimulai")
        showCover("blast")
        acquireWakeLock()
        notify(tl("Blast berjalan", "Blast running", "群发中", "ब्लास्ट चल रहा है", "بلاسٹ جاری ہے"))
        var unconfirmedStreak = 0
        var failedStreak = 0
        val streaks = Streaks()
        var sessionSent = 0 // pesan yang benar-benar dikirim (tombol Kirim ditekan) dalam sesi ini
        var sinceRest = 0 // pesan terkirim sejak istirahat acak terakhir
        var restAt = -1 // istirahat setelah sekian pesan (diacak ulang tiap istirahat)
        var me: Me? = null
        var tasksSinceRefresh = 0
        var tasksSinceVerify = 0
        var profileChecked = false
        try {
            // Nomor WhatsApp pengirim harus benar-benar login di aplikasi WhatsApp terpilih.
            val expected = prefs.senderPhone
            if (expected.isBlank()) {
                Engine.notice("Isi dan verifikasi nomor WhatsApp kamu dulu di menu WhatsApp.")
                return
            }
            verifySelf(prefs.waPackage, expected)?.let { err ->
                Engine.notice(err)
                return
            }
            touchedWa = false
            while (coroutineContext.isActive) {
                // Cek ulang berkala & setiap kali WhatsApp disentuh blaster: mendeteksi akun WhatsApp
                // yang diganti di tengah sesi (pesan harus terkirim dari nomor yang terverifikasi).
                if (tasksSinceVerify >= REVERIFY_EVERY || touchedWa) {
                    if (touchedWa) {
                        Engine.status("WhatsApp disentuh saat blast: memeriksa ulang nomor pengirim")
                        api.diag("touched", "Event klik WhatsApp terdeteksi saat blast: periksa ulang nomor")
                    }
                    touchedWa = false
                    verifySelf(prefs.waPackage, expected)?.let { err ->
                        Engine.notice(err)
                        return
                    }
                    tasksSinceVerify = 0
                }
                if (me == null || tasksSinceRefresh >= 10) {
                    me = try {
                        api.me()
                    } catch (e: ApiException) {
                        if (e.code == 401 || e.code == 403) {
                            Engine.notice("Blast berhenti: ${e.message}")
                            break
                        }
                        Engine.status("Server: ${e.message}. Coba lagi 15 dtk")
                        countdown(15, kind = "server")
                        continue
                    }
                    tasksSinceRefresh = 0
                    Updates.maybeNotify(this@BlastAccessibilityService, me?.appRelease)
                    if (!profileChecked) {
                        profileChecked = true
                        me?.profile?.let { applyProfile(it) }
                        touchedWa = false
                    }
                }
                val settings = me!!

                if (settings.sendMode == "batch") {
                    val n = settings.batchSize
                    tasksSinceRefresh += n
                    tasksSinceVerify += n
                    if (!runBatch(settings, streaks)) break
                    continue
                }

                // Pakai nomor yang sudah di-prefetch (kontaknya sudah disimpan lebih awal) bila ada.
                val claim = prefetched?.let { prefetched = null; Claim.Got(it) } ?: try {
                    api.claim()
                } catch (e: ApiException) {
                    if (e.code == 401 || e.code == 403) {
                        Engine.status("Berhenti: ${e.message}")
                        break
                    }
                    Engine.status("Server: ${e.message}. Coba lagi 15 dtk")
                    countdown(15, kind = "server")
                    continue
                }

                when (claim) {
                    is Claim.Wait -> countdown(claim.seconds, "Menunggu jeda kirim", kind = "wait")
                    is Claim.None -> {
                        Engine.notice("Tidak ada kampanye aktif saat ini. Blast dihentikan, coba lagi nanti.")
                        break
                    }
                    is Claim.Got -> {
                        tasksSinceRefresh++
                        tasksSinceVerify++
                        // Prefetch nomor berikutnya + simpan kontaknya SELAMA pesan ini dikirim & ditunggu (~jeda
                        // kirim), agar kontaknya sempat tersinkron WhatsApp sebelum gilirannya. Hanya saat Simpan
                        // Kontak aktif dan belum ada prefetch berjalan.
                        if (settings.saveContact && prefetched == null && prefetchJob?.isActive != true) {
                            prefetchJob = scope.launch(Dispatchers.IO) {
                                try {
                                    val next = api.claim()
                                    if (next is Claim.Got) {
                                        if (Contacts.granted(this@BlastAccessibilityService)) {
                                            runCatching { Contacts.ensure(this@BlastAccessibilityService, next.task.phone) }
                                            preSaved.add(next.task.phone)
                                        }
                                        prefetched = next.task
                                    }
                                } catch (_: Exception) {
                                }
                            }
                        }
                        val outcome = sendOne(claim.task, settings)
                        if (outcome == Outcome.SENT || outcome == Outcome.UNCONFIRMED) sessionSent++
                        when (outcome) {
                            Outcome.SENT -> { unconfirmedStreak = 0; failedStreak = 0 }
                            Outcome.UNCONFIRMED -> { unconfirmedStreak++; failedStreak = 0 }
                            Outcome.FAILED -> failedStreak++
                            Outcome.INVALID -> failedStreak = 0
                            else -> {}
                        }
                        if (outcome == Outcome.NO_WHATSAPP) {
                            Engine.notice("Aplikasi WhatsApp tidak ditemukan. Blast dihentikan.")
                            break
                        }
                        val limit = me?.maxMessages ?: 0
                        if (limit > 0 && sessionSent >= limit) {
                            Engine.notice("Maks pesan tercapai: $sessionSent pesan terkirim. Blast berhenti otomatis.")
                            break
                        }
                        // Istirahat acak (anti deteksi): tiap N pesan acak, berhenti X-Y detik acak.
                        val m = me
                        if (m != null && m.restEnabled && (outcome == Outcome.SENT || outcome == Outcome.UNCONFIRMED)) {
                            if (restAt < 0) restAt = Random.nextInt(m.restEveryMin, m.restEveryMax + 1)
                            sinceRest++
                            if (sinceRest >= restAt) {
                                val secs = Random.nextInt(m.restSecMin, m.restSecMax + 1)
                                Engine.status("Istirahat acak $secs dtk setelah $sinceRest pesan")
                                countdown(secs, "Istirahat acak", kind = "rest")
                                sinceRest = 0
                                restAt = Random.nextInt(m.restEveryMin, m.restEveryMax + 1)
                            }
                        }
                        if (outcome == Outcome.WA_NOT_READY) {
                            Engine.notice(
                                "WhatsApp yang dipilih belum terdaftar / belum login di HP ini. Kalau kamu memakai " +
                                    "WhatsApp Business, pilih \"WA Business\" di menu WhatsApp lalu START lagi.",
                            )
                            break
                        }
                        if (outcome == Outcome.BLOCKED) {
                            Engine.notice(
                                "Akun WhatsApp kamu sepertinya dibatasi/diblokir atau keluar (logout). " +
                                    "Blast dihentikan. Buka WhatsApp untuk memeriksanya.",
                            )
                            break
                        }
                        if (unconfirmedStreak >= settings.maxUnconfirmedStreak) {
                            Engine.notice(
                                "Blast berhenti: $unconfirmedStreak pesan beruntun tanpa centang. " +
                                    "Periksa internet / akun WhatsApp kamu (mungkin dibatasi).",
                            )
                            break
                        }
                        if (failedStreak >= MAX_FAILED_STREAK) {
                            Engine.notice(
                                "Blast berhenti: $failedStreak pesan beruntun gagal dikirim. " +
                                    "Periksa WhatsApp kamu (mungkin dibatasi atau logout).",
                            )
                            break
                        }
                    }
                }
            }
        } catch (e: CancellationException) {
            withContext(NonCancellable) { settleBatch() }
            val pending = currentTaskId
            if (pending != null && !currentClicked) {
                withContext(NonCancellable) {
                    runCatching { api.release(pending) }
                    Engine.status("Nomor yang belum terkirim dikembalikan ke antrean")
                }
            } else if (pending != null && !currentReported) {
                // Kirim sudah ditekan tapi centang belum terbaca: jangan dikirim ulang. Cek ulang centang nanti.
                withContext(NonCancellable) {
                    runCatching { api.report(pending, "unconfirmed", "Dihentikan sebelum centang terbaca") }
                }
            }
            Engine.status("Blast dihentikan")
        } catch (e: Exception) {
            Engine.notice("Blast berhenti karena galat: ${e.message}")
        } finally {
            withContext(NonCancellable) {
                // Nomor yang di-prefetch tapi belum sempat dikirim: kembalikan ke antrean agar tidak tertahan.
                prefetchJob?.cancel()
                prefetched?.let { t -> runCatching { api.release(t.id) } }
                prefetched = null
                preSaved.clear()
                releaseWakeLock()
                Engine.update { it.copy(running = false, countdown = 0) }
                cancelNotification()
                hideCover()
                bringAppToFront()
                if (prefs.autoA11yOff && Engine.service === this@BlastAccessibilityService) {
                    Engine.status("Aksesibilitas dimatikan otomatis. Aktifkan lagi sebelum START berikutnya.")
                    turnOff()
                }
            }
        }
    }

    private enum class Outcome { SENT, UNCONFIRMED, FAILED, INVALID, NO_WHATSAPP, BLOCKED, WA_NOT_READY }

    private suspend fun sendOne(task: Task, me: Me): Outcome {
        currentTaskId = task.id
        currentClicked = false
        currentReported = false
        // Tidak memakai finally: saat STOP (pembatalan), id tugas masih dibutuhkan runLoop untuk melepasnya.
        val outcome = sendOneInner(task, me)
        currentTaskId = null
        return outcome
    }

    private suspend fun sendOneInner(task: Task, me: Me): Outcome {
        val pkg = prefs.waPackage
        val screen = WaScreen(pkg)
        Engine.status("[${task.campaignName}] membuka chat ${task.phone}")
        cover.phase("open", task.phone, 10, id = task.id)
        notify(tl("Mengirim ke", "Sending to", "正在发送给", "भेज रहे हैं:", "بھیج رہے ہیں:") + " " + task.phone)

        // Kampanye bergambar: unduh gambar sekali (disimpan di cache aplikasi, dipakai ulang).
        var image: File? = null
        var imageMime = task.imageMime
        if (task.imageSha != null) {
            image = try {
                api.downloadMedia(task.imageSha, task.imageMime, File(cacheDir, MEDIA_DIR))
            } catch (e: ApiException) {
                Engine.status("Gagal mengunduh gambar kampanye: ${e.message}")
                Engine.update { it.copy(failed = it.failed + 1) }
                report(task, "failed", "Gagal mengunduh gambar")
                return Outcome.FAILED
            }
            // Anti deteksi media identik massal: buat salinan yang sedikit berbeda untuk tiap pengiriman.
            if (me.uniqueImage) {
                val unique = image?.let { uniquifyImage(it) }
                if (unique != null) { image = unique; imageMime = "image/jpeg" }
            }
        }

        // Percobaan ulang: periksa dulu apakah pesan ini ternyata sudah terkirim (mis. Kirim sudah ditekan
        // tapi tidak terbaca). Bila sudah ada di chat, cukup laporkan centangnya, jangan kirim lagi.
        if (task.attempts > 1) {
            val already = try { findSentBefore(pkg, screen, task) } catch (e: ActivityNotFoundException) { null }
            if (already != null) return finishAlreadySent(task, already)
        }

        // Simpan kontak: nomor tujuan disimpan dulu ke kontak HP agar chat pertama tidak dianggap nomor asing.
        // Bila nomor ini sudah disimpan lebih awal lewat prefetch (sudah sempat tersinkron), tidak disimpan ulang.
        if (me.saveContact && !preSaved.remove(task.phone)) saveContacts(listOf(task.phone), task)

        try {
            val typed = me.typingEffect
            if (image != null || typed) {
                // Nomor yang belum tersimpan di kontak: WhatsApp mengabaikan nomor tujuan pada
                // berbagi gambar dan membuka layar "Send to...". Buka chat nomor itu dulu lewat link
                // (WhatsApp memeriksa & mengenali nomornya), baru gambar dibagikan ke chat tersebut.
                openChat(pkg, task, withText = false)
                when (val r = waitChatOpen(pkg, screen)) {
                    "ok" -> {}
                    null -> {
                        Engine.status("${task.phone}: chat tidak terbuka")
                        Engine.update { it.copy(failed = it.failed + 1) }
                        report(task, "failed", "Chat tidak terbuka")
                        return Outcome.FAILED
                    }
                    else -> {
                        if (r.startsWith(SELF_PREFIX)) {
                            runCatching { api.release(task.id) }
                            return Outcome.WA_NOT_READY
                        }
                        if (r.startsWith(BLOCKED_PREFIX)) {
                            report(task, "failed", "WhatsApp dibatasi / logout")
                            return Outcome.BLOCKED
                        }
                        Engine.status("${task.phone} tidak terdaftar di WhatsApp")
                        Engine.update { it.copy(failed = it.failed + 1) }
                        report(task, "invalid", r.take(120))
                        return Outcome.INVALID
                    }
                }
                cover.phase("prep", task.phone, 35, id = task.id)
                delay(Random.nextLong(600, 1200))
                if (image != null && me.imageViaGallery) {
                    // Jalan B: lampirkan gambar dari galeri di dalam chat yang sudah terbuka.
                    // null = pratinjau siap (lanjut tekan kirim di bawah); selain itu = sudah dilaporkan & selesai.
                    sendImageViaGallery(pkg, screen, task, image)?.let { return it }
                } else if (image != null) {
                    openImageChat(pkg, task, image, imageMime, withText = !typed)
                    // UI baru WhatsApp membuka layar "Kirim ke..." untuk gambar: pilih nomor target di situ.
                    if (!resolveImagePicker(pkg, screen, task)) {
                        performGlobalAction(GLOBAL_ACTION_BACK)
                        diag("picker", pkg, task.id)
                        Engine.status("${task.phone}: WhatsApp membuka layar pilih kontak, nomor tak ditemukan")
                        Engine.update { it.copy(failed = it.failed + 1) }
                        report(task, "failed", "WhatsApp membuka layar pilih kontak (UI baru)")
                        return Outcome.FAILED
                    }
                    if (typed && !typeCaption(pkg, screen, task)) {
                        performGlobalAction(GLOBAL_ACTION_BACK)
                        Engine.status("${task.phone}: gagal mengetik keterangan gambar")
                        Engine.update { it.copy(failed = it.failed + 1) }
                        report(task, "failed", "Gagal mengetik pesan")
                        return Outcome.FAILED
                    }
                } else if (!typeMessage(pkg, screen, task.message, task)) {
                    Engine.status("${task.phone}: gagal mengetik pesan")
                    Engine.update { it.copy(failed = it.failed + 1) }
                    report(task, "failed", "Gagal mengetik pesan")
                    return Outcome.FAILED
                }
            } else {
                openChat(pkg, task)
            }
        } catch (e: ActivityNotFoundException) {
            Engine.status("Berhenti: aplikasi WhatsApp tidak ditemukan")
            report(task, "failed", "WhatsApp tidak terpasang")
            return Outcome.NO_WHATSAPP
        }

        // 1) Tunggu chat terbuka lalu tekan Kirim (maks 25 dtk).
        cover.phase("send", task.phone, 75, id = task.id)
        var clicked = false
        var picker = false
        var pickerSince = 0L
        var invalidText: String? = null
        // Gelembung lama dengan teks sama (mis. pesan kampanye yang sama ke nomor ini beberapa hari lalu, sudah
        // centang biru) tidak boleh dianggap pesan baru: dihitung saat chat terbuka, sebelum Kirim ditekan.
        var baseline = -1
        val openDeadline = SystemClock.elapsedRealtime() + 25_000
        while (SystemClock.elapsedRealtime() < openDeadline) {
            delay(700)
            if (dismissPopups(pkg, screen)) { delay(500); continue }
            val root = waRoot(pkg) ?: continue
            if (baseline < 0 && screen.findEntry(root) != null) baseline = screen.countBubbleText(root, task.message)
            val send = screen.findSendButton(root)
            if (send == null) {
                // Tanpa tombol Kirim: mungkin dialog "nomor tidak terdaftar". Teks chat/pesan
                // tidak ikut diperiksa di sini, jadi isi pesan tidak bisa memicu salah deteksi.
                val err = screen.findInvalidNumberText(root)
                if (err != null) {
                    invalidText = err
                    screen.dismissDialog(root)
                    break
                }
                if (screen.findEntry(root) == null && screen.findSelfIssueText(root) != null) {
                    screen.dismissDialog(root)
                    runCatching { api.release(task.id) }
                    return Outcome.WA_NOT_READY
                }
                if (screen.findEntry(root) == null && screen.findBlockedText(root) != null) {
                    diag("blocked", pkg, task.id, note = screen.findBlockedText(root) ?: "")
                    report(task, "failed", "WhatsApp dibatasi / logout")
                    return Outcome.BLOCKED
                }
                if (image != null && screen.isContactPicker(root) && waRoots(pkg).none { screen.hasTrustPopup(it) }) {
                    // Layar "Send to..." sering muncul sesaat sebelum pop up "Do you trust this person?" (nomor belum
                    // tersimpan): tunggu 6 dtk dulu. Bila tetap layar pilih kontak, tutup agar tidak terkirim ke orang lain.
                    if (pickerSince == 0L) pickerSince = SystemClock.elapsedRealtime()
                    if (SystemClock.elapsedRealtime() - pickerSince < 6_000) continue
                    diag("picker", pkg, task.id)
                    // Jangan pilih penerima sendiri: tutup layar ini agar tidak terkirim ke orang lain.
                    picker = true
                    performGlobalAction(GLOBAL_ACTION_BACK)
                    break
                }
                continue
            }
            delay(Random.nextLong(500, 1500)) // jeda kecil seperti manusia
            if (baseline < 0) baseline = screen.countBubbleText(root, task.message)
            if (screen.click(send) && confirmSent(pkg, screen, task.message, baseline)) {
                clicked = true
                currentClicked = true
                cover.phase("send", task.phone, 100, id = task.id)
                cover.row(task.id, task.phone, "pending")
                break
            }
        }

        if (invalidText != null) {
            Engine.status("${task.phone} tidak terdaftar di WhatsApp")
            Engine.update { it.copy(failed = it.failed + 1) }
            report(task, "invalid", invalidText?.take(120))
            return Outcome.INVALID
        }
        if (picker) {
            Engine.status("${task.phone}: WhatsApp membuka layar pilih kontak, gambar tidak dikirim")
            Engine.update { it.copy(failed = it.failed + 1) }
            report(task, "failed", "WhatsApp menolak kirim gambar ke nomor ini (layar pilih kontak)")
            return Outcome.FAILED
        }
        if (!clicked) {
            // Tombol Kirim tidak ada: mungkin pesannya sudah terkirim (ditekan blaster / klik tidak terbaca).
            // Hanya bila kolom ketik sudah kosong DAN ada gelembung baru (bukan pesan lama dengan teks sama).
            val already = waRoot(pkg)?.takeIf {
                !screen.entryHolds(it, task.message) && screen.countBubbleText(it, task.message) > maxOf(baseline, 0)
            }?.let { screen.lastOutgoingTick(it) ?: Tick.PENDING }
            if (already != null) {
                currentClicked = true
                return finishAlreadySent(task, already)
            }
            Engine.status("${task.phone}: tombol Kirim tidak ditemukan")
            diag("send_missing", pkg, task.id)
            Engine.update { it.copy(failed = it.failed + 1) }
            report(task, "failed", "Tombol kirim tidak ditemukan")
            return Outcome.FAILED
        }

        // 2) Pantau centang selama jeda acak sebelum pesan berikutnya.
        val minS = me.delayMin.coerceAtLeast(Api.MIN_DELAY_SECONDS)
        val maxS = me.delayMax.coerceAtLeast(minS)
        val waitMs = Random.nextLong(minS * 1000L, maxS * 1000L + 1)
        val end = SystemClock.elapsedRealtime() + waitMs
        var best: Tick? = null
        // Beri waktu pesan baru tampil di paling bawah, agar centang pesan lama di chat yang sama tidak terbaca.
        delay(1500)
        Engine.status("Terkirim ke ${task.phone}, memantau centang (jeda ${waitMs / 1000} dtk)")
        val watching = { cover.phase("watch", task.phone, id = task.id) }
        watching()
        // Pantau chat ini sebentar; sisa jeda dipakai mengecek ulang pesan lama yang masih centang 1.
        val watchUntil = SystemClock.elapsedRealtime() + WATCH_CURRENT_MS
        var leftChat = false
        while (true) {
            val left = end - SystemClock.elapsedRealtime()
            if (left <= 0) break
            if (!leftChat && SystemClock.elapsedRealtime() > watchUntil && left >= RECHECK_MIN_LEFT_MS &&
                best != null && best.rank >= Tick.SENT.rank
            ) {
                // Setelah ini layar menampilkan chat lain: centang pesan ini tidak dibaca lagi
                // (bila masih centang 1, pesan ini ikut dicek ulang nanti).
                leftChat = true
                recheckOld(pkg, screen, end, watching)
                continue
            }
            val tick = if (leftChat) null else waRoot(pkg)?.let { screen.lastOutgoingTick(it) }
            if (tick != null && (best == null || tick.rank > best.rank)) {
                val first = best == null || best.rank < Tick.SENT.rank
                best = tick
                tick.apiStatus?.let { status ->
                    val r = report(task, status)
                    if (first && tick.rank >= Tick.SENT.rank) Engine.update { it.copy(sent = it.sent + 1) }
                    if (tick.rank >= Tick.DELIVERED.rank && r?.status in setOf("delivered", "read")) {
                        Engine.update { it.copy(delivered = it.delivered + 1) }
                    }
                    if ((r?.rewarded ?: 0.0) > 0) Engine.update { it.copy(reward = it.reward + r!!.rewarded) }
                }
            }
            Engine.update { it.copy(countdown = ((left + 999) / 1000).toInt()) }
            delay(1000)
        }
        Engine.update { it.copy(countdown = 0) }

        // Centang belum terbaca (mis. blaster membuka aplikasi lain selama jeda): buka lagi chatnya sebentar.
        if (best == null || best.rank < Tick.SENT.rank) {
            cover.phase("check", task.phone, id = task.id)
            val again = try { openChatTo(pkg, task.phone, null); readTick(pkg, screen, 5_000) } catch (e: ActivityNotFoundException) { null }
            if (again != null && again.rank >= Tick.SENT.rank) {
                best = again
                val r = report(task, again.apiStatus!!)
                Engine.update { it.copy(sent = it.sent + 1, delivered = it.delivered + if (again.rank >= Tick.DELIVERED.rank) 1 else 0, reward = it.reward + (r?.rewarded ?: 0.0)) }
            }
        }

        return if (best != null && best.rank >= Tick.SENT.rank) {
            Engine.status("${task.phone}: ${tickLabel(best)}")
            Outcome.SENT
        } else {
            val why = if (best == Tick.PENDING) "Masih ikon jam (tertunda)" else "Centang tidak terbaca"
            Engine.status("${task.phone}: $why")
            Engine.update { it.copy(failed = it.failed + 1) }
            report(task, "unconfirmed", why)
            Outcome.UNCONFIRMED
        }
    }

    /**
     * Buka chat pesan lama yang masih centang 1 (tanpa mengirim apa pun), baca centangnya, laporkan
     * bila sudah centang 2 / dibaca. Berhenti sebelum [end] agar jeda kirim tidak bertambah.
     */
    private suspend fun recheckOld(pkg: String, screen: WaScreen, end: Long, after: () -> Unit) {
        // Daftar chat WhatsApp dulu: centang banyak pesan terbaca sekaligus tanpa membuka chat satu per satu.
        if (end - SystemClock.elapsedRealtime() >= LIST_SCAN_MIN_LEFT_MS && SystemClock.elapsedRealtime() - lastListScan > LIST_SCAN_EVERY_MS) {
            scanChatList(pkg, screen, end)
        }
        val items = if (end - SystemClock.elapsedRealtime() < RECHECK_MIN_LEFT_MS) emptyList()
            else try { api.recheck(2) } catch (e: ApiException) { emptyList() }
        if (items.isEmpty()) {
            after()
            // Tidak ada yang perlu dicek: tunggu sisa jeda saja.
            while (end - SystemClock.elapsedRealtime() > 0) {
                Engine.update { it.copy(countdown = ((end - SystemClock.elapsedRealtime() + 999) / 1000).toInt()) }
                delay(1000)
            }
            return
        }
        for ((id, phone, wasUnconfirmed) in items) {
            if (end - SystemClock.elapsedRealtime() < RECHECK_MIN_LEFT_MS) break
            cover.phase("check", phone)
            try { openChatTo(pkg, phone, null) } catch (e: ActivityNotFoundException) { after(); return }
            var tick: Tick? = null
            val deadline = minOf(end, SystemClock.elapsedRealtime() + 7_000)
            var entrySeen = 0L
            while (SystemClock.elapsedRealtime() < deadline) {
                delay(600)
                Engine.update { it.copy(countdown = ((end - SystemClock.elapsedRealtime() + 999) / 1000).coerceAtLeast(0).toInt()) }
                val root = waRoot(pkg) ?: continue
                if (screen.findEntry(root) == null) continue
                if (entrySeen == 0L) entrySeen = SystemClock.elapsedRealtime()
                tick = screen.lastOutgoingTick(root)
                if (tick != null && SystemClock.elapsedRealtime() - entrySeen > 1_200) break
            }
            // Centang 2 / dibaca dilaporkan; centang 1 juga dilaporkan untuk pesan yang tadinya "tanpa centang"
            // (mis. masih ikon jam saat jeda kirim habis karena sinyal lambat).
            applyRecheck(id, phone, wasUnconfirmed, tick)
        }
        after()
    }

    /**
     * Laporkan centang hasil cek ulang bila naik: centang 2 / dibaca; centang 1 juga untuk pesan yang tadinya
     * "tanpa centang" (mis. masih ikon jam saat jeda kirim habis karena sinyal lambat). True bila dilaporkan.
     */
    private suspend fun applyRecheck(id: Long, phone: String, wasUnconfirmed: Boolean, tick: Tick?): Boolean {
        val minRank = if (wasUnconfirmed) Tick.SENT.rank else Tick.DELIVERED.rank
        val status = tick?.takeIf { it.rank >= minRank }?.apiStatus ?: return false
        return try {
            val r = api.report(id, status)
            cover.row(id, phone, status, r.rewarded)
            Engine.update {
                it.copy(
                    sent = it.sent + if (wasUnconfirmed) 1 else 0,
                    failed = (it.failed - if (wasUnconfirmed) 1 else 0).coerceAtLeast(0),
                    delivered = it.delivered + if (r.status in setOf("delivered", "read")) 1 else 0,
                    reward = it.reward + r.rewarded,
                )
            }
            Engine.status("Cek ulang $phone: ${tickLabel(tick)}")
            true
        } catch (e: ApiException) { false /* dicoba lagi pada cek berikutnya */ }
    }

    private var lastListScan = 0L
    private var listDiagSent = false

    /**
     * Buka layar utama WhatsApp (daftar chat) dan baca centang pesan terakhir tiap chat yang tampil (sampai 3 layar).
     * Pesan centang 1 di APRO yang di WhatsApp sudah centang 2 / dibaca langsung dilaporkan.
     */
    private suspend fun scanChatList(pkg: String, screen: WaScreen, end: Long) {
        lastListScan = SystemClock.elapsedRealtime()
        val items = try { api.watch(40) } catch (e: ApiException) { return }
        if (items.isEmpty()) return
        val launch = packageManager.getLaunchIntentForPackage(pkg) ?: return
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        cover.phase("list", n = "${items.size}")
        Engine.status("Cek centang dari daftar chat WhatsApp (${items.size} pesan)")
        try { startActivity(launch) } catch (e: Exception) { return }
        val pending = items.toMutableList()
        var seen = false
        var page = 0
        var updated = 0
        while (page < 3 && pending.isNotEmpty() && end - SystemClock.elapsedRealtime() > 3_000) {
            var rows: List<Pair<String, Tick?>> = emptyList()
            var root: AccessibilityNodeInfo? = null
            val until = minOf(end - 1_000, SystemClock.elapsedRealtime() + if (page == 0) 6_000 else 2_500)
            delay(if (page == 0) 900 else 700)
            while (SystemClock.elapsedRealtime() < until) {
                root = waRoot(pkg)
                rows = root?.let { screen.chatListRows(it) } ?: emptyList()
                if (rows.isNotEmpty()) break
                delay(500)
            }
            if (rows.isEmpty()) break
            seen = true
            for ((title, tick) in rows) {
                if (tick == null) continue
                val t = matchTitle(title, pending) ?: continue
                pending.remove(t)
                if (applyRecheck(t.first, t.second, t.third, tick)) updated++
            }
            page++
            if (page >= 3 || pending.isEmpty() || root == null || !screen.scrollList(root)) break
        }
        if (updated > 0) Engine.status("Daftar chat: $updated pesan naik centang")
        if (!seen && !listDiagSent) { listDiagSent = true; diag("chatlist", pkg) }
    }

    /** Cocokkan judul baris chat (nomor, atau nama kontak buatan APRO "APRO xxxxxx") dengan pesan yang dipantau. */
    private fun matchTitle(title: String, list: List<Triple<Long, String, Boolean>>): Triple<Long, String, Boolean>? {
        val digits = title.filter { it.isDigit() }
        val hits = when {
            title.startsWith(Contacts.PREFIX) && digits.length >= 6 -> list.filter { it.second.endsWith(digits.takeLast(6)) }
            digits.length >= 8 -> list.filter { it.second == digits || it.second.endsWith(digits) || digits.endsWith(it.second) }
            else -> emptyList()
        }
        // Beberapa pesan ke nomor sama: yang terbaru (urutan dari server) yang tampil sebagai pesan terakhir.
        return hits.firstOrNull()?.takeIf { h -> hits.all { it.second == h.second } }
    }

    /** Buka chat [task] tanpa mengetik apa pun; centang pesan itu bila ternyata sudah pernah terkirim, atau null. */
    private suspend fun findSentBefore(pkg: String, screen: WaScreen, task: Task): Tick? {
        Engine.status("${task.phone}: memeriksa apakah pesan sudah pernah terkirim")
        cover.phase("check", task.phone, id = task.id)
        openChatTo(pkg, task.phone, null)
        val deadline = SystemClock.elapsedRealtime() + 8_000
        var entrySeen = 0L
        while (SystemClock.elapsedRealtime() < deadline) {
            delay(600)
            val root = waRoot(pkg) ?: continue
            if (screen.findEntry(root) == null) continue
            if (entrySeen == 0L) entrySeen = SystemClock.elapsedRealtime()
            if (screen.hasBubbleText(root, task.message)) {
                delay(800)
                return waRoot(pkg)?.let { screen.lastOutgoingTick(it) } ?: Tick.PENDING
            }
            if (SystemClock.elapsedRealtime() - entrySeen > 1_800) break
        }
        return null
    }

    /**
     * Kirim benar-benar terjadi: kolom ketik kosong atau gelembung pesan bertambah (maks 4 dtk). Bila tidak (klik
     * tidak berpengaruh, mis. tertutup pop up WhatsApp), centang yang terbaca nanti milik pesan lama: jangan dilapor.
     */
    private suspend fun confirmSent(pkg: String, screen: WaScreen, message: String, baseline: Int): Boolean {
        val end = SystemClock.elapsedRealtime() + 4_000
        while (SystemClock.elapsedRealtime() < end) {
            delay(400)
            val root = waRoot(pkg) ?: continue
            if (!screen.entryHolds(root, message) || screen.countBubbleText(root, message) > maxOf(baseline, 0)) return true
        }
        return false
    }

    /** Pesan ternyata sudah ada di chat: laporkan centangnya tanpa mengirim lagi. */
    private suspend fun finishAlreadySent(task: Task, tick: Tick): Outcome {
        currentClicked = true
        Engine.status("${task.phone}: pesan sudah terkirim sebelumnya, tidak dikirim ulang (${tickLabel(tick)})")
        if (tick.rank >= Tick.SENT.rank) {
            val r = report(task, tick.apiStatus!!)
            Engine.update { it.copy(sent = it.sent + 1, delivered = it.delivered + if (tick.rank >= Tick.DELIVERED.rank) 1 else 0, reward = it.reward + (r?.rewarded ?: 0.0)) }
            delay(Random.nextLong(1500, 3000))
            return Outcome.SENT
        }
        report(task, "unconfirmed", "Masih ikon jam (tertunda)")
        Engine.update { it.copy(failed = it.failed + 1) }
        return Outcome.UNCONFIRMED
    }

    private fun tickLabel(t: Tick) = when (t) {
        Tick.READ -> "dibaca (centang biru)"
        Tick.DELIVERED -> "centang 2"
        Tick.SENT -> "centang 1"
        Tick.PENDING -> "tertunda"
    }

    /**
     * Pesan bergambar: kirim gambar + caption langsung ke chat nomor tujuan lewat extra "jid"
     * WhatsApp. Gambar dibagikan lewat FileProvider (izin baca sementara, tanpa izin penyimpanan).
     * Bila versi WhatsApp mengabaikan "jid", yang terbuka adalah layar pilih kontak tanpa tombol
     * Kirim, sehingga tugas berakhir gagal (tidak pernah terkirim ke orang yang salah).
     */
    /**
     * Efek mengetik untuk kampanye bergambar: gambar dibagikan tanpa teks, lalu keterangan (caption) diketik
     * di layar pratinjau gambar. Mengembalikan false bila kolom keterangan tidak muncul / gagal diketik.
     */
    private suspend fun typeCaption(pkg: String, screen: WaScreen, task: Task): Boolean {
        val deadline = SystemClock.elapsedRealtime() + 15_000
        while (SystemClock.elapsedRealtime() < deadline) {
            delay(700)
            if (dismissPopups(pkg, screen)) { delay(500); continue }
            val root = waRoot(pkg) ?: continue
            if (screen.isContactPicker(root)) continue
            if (screen.findEntry(root) != null && screen.findSendButton(root) != null) {
                delay(Random.nextLong(400, 900))
                return typeMessage(pkg, screen, task.message, task)
            }
        }
        return false
    }

    /**
     * UI baru WhatsApp: berbagi gambar (ACTION_SEND) tidak lagi langsung membuka chat tujuan, tapi layar
     * "Kirim ke..." (contact picker). Pilih baris nomor target di situ (lewat pencarian bila perlu) agar gambar
     * masuk ke chat yang benar. Mengembalikan true bila sudah di pratinjau gambar; false bila nomor tak
     * ditemukan (gambar TIDAK dikirim ke siapa pun — aman).
     */
    private suspend fun resolveImagePicker(pkg: String, screen: WaScreen, task: Task): Boolean {
        val digits = task.phone.filter { it.isDigit() }
        val tail = digits.takeLast(10)
        var searched = false
        var sawPicker = false
        val start = SystemClock.elapsedRealtime()
        val deadline = start + 16_000
        while (SystemClock.elapsedRealtime() < deadline) {
            delay(600)
            if (dismissPopups(pkg, screen)) continue
            val root = waRoot(pkg) ?: continue
            val picker = screen.isContactPicker(root)
            if (!picker) {
                // Terima pratinjau gambar hanya setelah picker sempat muncul (UI baru) atau 3,5 dtk berlalu tanpa
                // picker (UI lama langsung ke pratinjau), agar chat lama yang sekejap masih tampil tidak salah dikira.
                val preview = screen.findSendButton(root) != null || screen.findEntry(root) != null
                if (preview && (sawPicker || SystemClock.elapsedRealtime() - start > 3_500)) return true
                continue
            }
            sawPicker = true
            val row = screen.findPickerRow(root, tail)
            if (row != null) {
                if (!screen.click(row)) tapNode(row)
                delay(1000)
                continue // putaran berikut memastikan sudah pindah ke pratinjau
            }
            // Belum tampak: buka pencarian, ketik nomor sekali, lalu tunggu barisnya muncul.
            if (!searched) {
                val search = screen.findPickerSearch(root)
                if (search != null) {
                    if (!screen.click(search)) tapNode(search)
                    delay(800)
                    val input = waRoot(pkg)?.let { screen.findPickerInput(it) }
                    if (input != null) {
                        val args = Bundle().apply {
                            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, digits)
                        }
                        if (input.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) searched = true
                    }
                }
            }
        }
        return false
    }

    private suspend fun waitNode(ms: Long, find: () -> AccessibilityNodeInfo?): AccessibilityNodeInfo? {
        val deadline = SystemClock.elapsedRealtime() + ms
        while (SystemClock.elapsedRealtime() < deadline) { find()?.let { return it }; delay(500) }
        return null
    }

    /**
     * Dialog izin "Izinkan WhatsApp mengakses foto & media" (dialog sistem) sering muncul saat lampir galeri.
     * Tekan "Izinkan" otomatis agar galeri bisa dipakai. Mengembalikan true bila tombol izin ditekan.
     */
    private fun grantMediaPermission(): Boolean {
        val screen = WaScreen(prefs.waPackage)
        val roots = ArrayList<AccessibilityNodeInfo>()
        rootInActiveWindow?.let { roots.add(it) }
        runCatching { windows }.getOrNull()?.forEach { w -> w.root?.let { r -> if (roots.none { it == r }) roots.add(r) } }
        for (r in roots) {
            val p = r.packageName?.toString() ?: ""
            if (p.contains("permissioncontroller") || p.contains("packageinstaller")) {
                // Dialog sistem: tekan "Izinkan".
                screen.findAllowButton(r)?.let { btn ->
                    if (!screen.click(btn)) tapNode(btn)
                    Engine.status("Izin foto/media WhatsApp diberikan otomatis", log = false)
                    return true
                }
            } else if (p.startsWith("com.whatsapp")) {
                // Penjelasan izin milik WhatsApp: tekan "Lanjut" agar dialog sistem muncul.
                screen.findWaPermissionContinue(r)?.let { btn ->
                    if (!screen.click(btn)) tapNode(btn)
                    return true
                }
            }
        }
        return false
    }

    /**
     * Jalan B (UI baru WhatsApp): simpan gambar ke galeri (folder khusus APRO), lalu lampirkan dari DALAM chat
     * yang sudah terbuka (tombol Lampir -> Galeri -> pilih gambar kita -> ketik keterangan). Tidak lewat layar
     * "Kirim ke..." yang tak menemukan nomor asing. Mengembalikan true bila sudah di pratinjau (keterangan terisi,
     * tombol kirim ada) — pemanggil menekan kirim. False bila gagal (gambar TIDAK terkirim — aman, tiap langkah
     * gagal dicatat di diagnosa agar bisa disesuaikan dengan UI WhatsApp).
     */
    private suspend fun sendImageViaGallery(pkg: String, screen: WaScreen, task: Task, file: File): Outcome? {
        val name = try {
            withContext(Dispatchers.IO) { Media.saveToGallery(this@BlastAccessibilityService, file) }
        } catch (e: Throwable) {
            diag("gallery_save_fail", pkg, task.id, note = "Gagal simpan galeri: ${e.message}")
            Engine.update { it.copy(failed = it.failed + 1) }
            report(task, "failed", "Gagal simpan gambar ke galeri")
            return Outcome.FAILED
        }
        delay(2_000) // beri waktu galeri terindeks (gambar kita jadi yang terbaru)
        cover.phase("prep", task.phone, 40, id = task.id)
        // 1) Tombol lampir (klip) di dalam chat.
        val attach = waitNode(8_000) { waRoot(pkg)?.let { screen.findAttachButton(it) } }
        if (attach == null) {
            // Chat tak terbuka: nomor tidak terdaftar / akun dibatasi -> label yang benar (bukan "gagal" biasa).
            val root = waRoot(pkg)
            root?.let { screen.findInvalidNumberText(it) }?.let { err ->
                screen.dismissDialog(root)
                Engine.status("${task.phone} tidak terdaftar di WhatsApp")
                Engine.update { it.copy(failed = it.failed + 1) }
                report(task, "invalid", err.take(120))
                return Outcome.INVALID
            }
            if (root?.let { screen.findBlockedText(it) } != null) {
                report(task, "failed", "WhatsApp dibatasi / logout")
                return Outcome.BLOCKED
            }
            diag("attach_fail", pkg, task.id)
            Engine.update { it.copy(failed = it.failed + 1) }
            report(task, "failed", "Tombol lampir tidak ditemukan")
            return Outcome.FAILED
        }
        if (!screen.click(attach)) tapNode(attach)
        delay(1_200)
        dismissPopups(pkg, screen)
        // 2) WhatsApp menaruh foto di menu Lampir (#media_item_view). Beri izin akses foto/media bila diminta,
        //    buka "Galeri" bila perlu, lalu pilih foto terbaru (= gambar kita yang baru disimpan).
        var thumb: AccessibilityNodeInfo? = null
        var galleryTapped = false
        val pickDeadline = SystemClock.elapsedRealtime() + 16_000
        while (SystemClock.elapsedRealtime() < pickDeadline && thumb == null) {
            delay(500)
            if (grantMediaPermission()) { delay(900); continue }
            dismissPopups(pkg, screen)
            val root = waRoot(pkg) ?: continue
            thumb = screen.findMediaThumb(root, name)
            if (thumb == null && !galleryTapped) {
                screen.findGalleryOption(root)?.let { g -> if (!screen.click(g)) tapNode(g); galleryTapped = true; delay(1_200) }
            }
        }
        if (thumb == null) {
            diag("gallery_pick_fail", pkg, task.id)
            performGlobalAction(GLOBAL_ACTION_BACK)
            Engine.update { it.copy(failed = it.failed + 1) }
            report(task, "failed", "Gagal memilih gambar di galeri")
            return Outcome.FAILED
        }
        if (!screen.click(thumb)) tapNode(thumb)
        delay(1_500)
        // 4) Layar pratinjau: isi keterangan (pesan kampanye), pastikan tombol kirim ada.
        val deadline = SystemClock.elapsedRealtime() + 12_000
        while (SystemClock.elapsedRealtime() < deadline) {
            delay(600)
            if (grantMediaPermission()) { delay(800); continue }
            dismissPopups(pkg, screen)
            val root = waRoot(pkg) ?: continue
            val caption = screen.findCaption(root)
            val send = screen.findSendButton(root)
            if (caption != null && send != null) {
                val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, task.message) }
                caption.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
                caption.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
                delay(600)
                return null // pratinjau siap; pemanggil menekan kirim
            }
        }
        diag("gallery_preview_fail", pkg, task.id)
        performGlobalAction(GLOBAL_ACTION_BACK)
        Engine.update { it.copy(failed = it.failed + 1) }
        report(task, "failed", "Gagal membuka pratinjau gambar")
        return Outcome.FAILED
    }

    private fun openImageChat(pkg: String, task: Task, file: File, mime: String?, withText: Boolean = true) {
        val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
        grantUriPermission(pkg, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = mime ?: "image/jpeg"
            setPackage(pkg)
            putExtra(Intent.EXTRA_STREAM, uri)
            if (withText) putExtra(Intent.EXTRA_TEXT, task.message)
            putExtra("jid", "${task.phone}@s.whatsapp.net")
            clipData = ClipData.newRawUri("", uri)
            addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TASK,
            )
        }
        startActivity(intent)
    }

    /**
     * Anti deteksi media identik massal: buat salinan gambar yang sedikit berbeda (ubah blok piksel kecil
     * acak, tak terlihat mata) agar WhatsApp menilainya sebagai gambar berbeda tiap kirim. Mengembalikan file
     * JPEG baru, atau null bila gagal (pemanggil memakai gambar asli). Ukuran dibatasi ~1920px (sama seperti
     * WhatsApp mengompres gambar) agar hemat memori.
     */
    private suspend fun uniquifyImage(src: File): File? = withContext(Dispatchers.Default) {
        try {
            File(cacheDir, MEDIA_DIR).listFiles()?.forEach {
                if (it.name.startsWith("u-") && System.currentTimeMillis() - it.lastModified() > 600_000) it.delete()
            }
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(src.absolutePath, bounds)
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@withContext null
            var sample = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 1920) sample *= 2
            val opts = BitmapFactory.Options().apply {
                inSampleSize = sample
                inMutable = true
                inPreferredConfig = Bitmap.Config.ARGB_8888
            }
            val bmp = BitmapFactory.decodeFile(src.absolutePath, opts) ?: return@withContext null
            val bx = Random.nextInt(bmp.width)
            val by = Random.nextInt(bmp.height)
            for (dx in 0 until minOf(4, bmp.width - bx)) {
                for (dy in 0 until minOf(4, bmp.height - by)) {
                    val c = bmp.getPixel(bx + dx, by + dy)
                    val ng = (android.graphics.Color.green(c) + Random.nextInt(-5, 6)).coerceIn(0, 255)
                    val nb = (android.graphics.Color.blue(c) + Random.nextInt(-5, 6)).coerceIn(0, 255)
                    bmp.setPixel(bx + dx, by + dy, android.graphics.Color.rgb(android.graphics.Color.red(c), ng, nb))
                }
            }
            val out = File(cacheDir, "$MEDIA_DIR/u-${System.nanoTime()}.jpg")
            out.outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 90, it) }
            bmp.recycle()
            if (out.length() > 0) out else null
        } catch (e: Throwable) {
            null
        }
    }

    // ---------------------------------------------------------------- mode Batch

    /**
     * Mode Batch: ambil N nomor, buat draft di WhatsApp satu per satu (pesan terisi lalu chat ditinggal),
     * kirim beruntun dengan jeda 2-3 dtk sambil membaca centang, cek ulang yang belum bercentang, lalu
     * istirahat 45-90 dtk (dipakai cek ulang centang 2). Mengembalikan false bila blast harus berhenti.
     */
    private suspend fun runBatch(me: Me, streaks: Streaks): Boolean {
        val pkg = prefs.waPackage
        val screen = WaScreen(pkg)
        val tasks = when (val c = try { api.claimBatch(me.batchSize) } catch (e: ApiException) {
            if (e.code == 401 || e.code == 403) { Engine.notice("Blast berhenti: ${e.message}"); return false }
            Engine.status("Server: ${e.message}. Coba lagi 15 dtk"); countdown(15, kind = "server"); return true
        }) {
            is BatchClaim.None -> { Engine.notice("Tidak ada kampanye aktif saat ini. Blast dihentikan, coba lagi nanti."); return false }
            is BatchClaim.Wait -> { countdown(c.seconds, "Menunggu jeda batch", kind = "wait"); return true }
            is BatchClaim.Got -> c.tasks
        }
        batchOpen.addAll(tasks.map { it.id })
        batchPhones.clear()
        tasks.forEach { batchPhones[it.id] = it.phone }
        val releaseRest = suspend { settleBatch() }
        notify("Batch · ${tasks.size} " + tl("nomor", "numbers", "个号码", "नंबर", "نمبر"))

        // Simpan kontak: semua nomor batch disimpan dulu, lalu satu jeda agar WhatsApp sempat sinkron.
        if (me.saveContact) saveContacts(tasks.map { it.phone }, tasks.first())

        // 1) Draft
        val drafted = mutableListOf<Task>()
        for ((i, t) in tasks.withIndex()) {
            Engine.status("[Batch] draft ${i + 1}/${tasks.size} · ${t.phone}")
            cover.phase("draft", t.phone, i * 100 / tasks.size, n = "${i + 1}/${tasks.size}", id = t.id)
            try { openChat(pkg, t, withText = true) } catch (e: ActivityNotFoundException) {
                releaseRest(); Engine.notice("Aplikasi WhatsApp tidak ditemukan. Blast dihentikan."); return false
            }
            when (val r = waitChatOpen(pkg, screen)) {
                "ok" -> {
                    delay(Random.nextLong(500, 900))
                    performGlobalAction(GLOBAL_ACTION_BACK) // tinggalkan chat: WhatsApp menyimpan pesan sebagai draft
                    delay(Random.nextLong(400, 700))
                    drafted.add(t)
                }
                null -> { batchDone(t); report(t, "failed", "Chat tidak terbuka"); Engine.update { it.copy(failed = it.failed + 1) } }
                else -> when {
                    r.startsWith(SELF_PREFIX) -> {
                        releaseRest()
                        Engine.notice("WhatsApp yang dipilih belum terdaftar / belum login di HP ini. Kalau kamu memakai WhatsApp Business, pilih \"WA Business\" di menu WhatsApp lalu START lagi.")
                        return false
                    }
                    r.startsWith(BLOCKED_PREFIX) -> {
                        batchDone(t); report(t, "failed", "WhatsApp dibatasi / logout"); releaseRest()
                        Engine.notice("Akun WhatsApp kamu sepertinya dibatasi/diblokir atau keluar (logout). Blast dihentikan. Buka WhatsApp untuk memeriksanya.")
                        return false
                    }
                    else -> { batchDone(t); report(t, "invalid", r.take(120)); Engine.update { it.copy(failed = it.failed + 1) } }
                }
            }
        }

        // 2) Kirim beruntun, jeda 2-3 dtk sambil membaca centang
        val pending = mutableListOf<Task>()
        for ((i, t) in drafted.withIndex()) {
            Engine.status("[Batch] kirim ${i + 1}/${drafted.size} · ${t.phone}")
            cover.phase("send", t.phone, i * 100 / drafted.size, id = t.id)
            val res = sendDraft(pkg, screen, t)
            when (res) {
                is SendRes.Tick -> { batchDone(t); reportTick(t, res.tick); streaks.unconfirmed = 0; streaks.failed = 0 }
                SendRes.Pending -> pending.add(t)
                is SendRes.Failed -> {
                    batchDone(t); report(t, "failed", res.reason); Engine.update { it.copy(failed = it.failed + 1) }
                    Engine.status("[Batch] ${t.phone}: gagal (${res.reason})")
                    if (++streaks.failed >= MAX_FAILED_STREAK) {
                        releaseRest()
                        Engine.notice("Blast berhenti: ${streaks.failed} pesan beruntun gagal dikirim (${res.reason}). Coba START lagi; bila terulang, buka WhatsApp untuk memeriksanya.")
                        return false
                    }
                }
                SendRes.Blocked -> {
                    batchDone(t); report(t, "failed", "WhatsApp dibatasi / logout"); releaseRest()
                    Engine.notice("Akun WhatsApp kamu sepertinya dibatasi/diblokir atau keluar (logout). Blast dihentikan. Buka WhatsApp untuk memeriksanya.")
                    return false
                }
            }
        }

        // 3) Cek ulang yang belum bercentang
        for (t in pending) {
            Engine.status("[Batch] cek centang · ${t.phone}")
            cover.phase("check", t.phone, id = t.id)
            val tick = try { openChatTo(pkg, t.phone, null); readTick(pkg, screen, 3500) } catch (e: ActivityNotFoundException) { null }
            batchDone(t)
            if (tick != null && tick.rank >= Tick.SENT.rank) {
                reportTick(t, tick); streaks.unconfirmed = 0
            } else {
                val why = if (tick == Tick.PENDING) "Masih ikon jam (tertunda)" else "Centang tidak terbaca"
                report(t, "unconfirmed", why); Engine.update { it.copy(failed = it.failed + 1) }
                if (++streaks.unconfirmed >= me.maxUnconfirmedStreak) {
                    releaseRest()
                    Engine.notice("Blast berhenti: ${streaks.unconfirmed} pesan beruntun tanpa centang. Periksa internet / akun WhatsApp kamu (mungkin dibatasi).")
                    return false
                }
            }
        }
        releaseRest()

        // 4) Istirahat antar batch (sekalian cek ulang centang 2 pesan lama)
        val restEnd = SystemClock.elapsedRealtime() + Random.nextLong(45_000, 90_001)
        Engine.status("[Batch] selesai ${tasks.size} nomor. Istirahat sebelum batch berikutnya")
        notify(tl("Istirahat batch", "Batch rest", "批次休息", "बैच आराम", "بیچ وقفہ"))
        val resting = { cover.phase("brest") }
        resting()
        while (SystemClock.elapsedRealtime() < restEnd - 1000) recheckOld(pkg, screen, restEnd, resting)
        Engine.update { it.copy(countdown = 0) }
        return true
    }

    private fun batchDone(t: Task) { batchOpen.remove(t.id) }

    /**
     * Akhiri batch yang terputus: nomor yang belum dikirim dikembalikan ke antrean; nomor yang tombol
     * Kirim-nya sudah ditekan dilaporkan tanpa centang (dicek ulang nanti), TIDAK dikirim ulang.
     */
    private suspend fun settleBatch() {
        val open = synchronized(batchOpen) { batchOpen.toList().also { batchOpen.clear() } }
        val clicked = synchronized(batchClicked) { batchClicked.toSet().also { batchClicked.clear() } }
        // Sudah ditekan Kirim tapi centang belum dibaca: baca sekali dari daftar chat WhatsApp sebelum berhenti,
        // agar pesan yang ternyata sudah ✓/✓✓ langsung dapat reward (bukan "tanpa centang").
        val sent = open.filter { it in clicked }.mapNotNull { id -> batchPhones[id]?.let { Triple(id, it, true) } }
        val ticks = if (sent.isNotEmpty()) runCatching { listTicks(prefs.waPackage, sent) }.getOrDefault(emptyMap()) else emptyMap()
        var back = 0
        var saved = 0
        for (id in open) {
            if (id in clicked) {
                val t = sent.firstOrNull { it.first == id }
                if (t != null && applyRecheck(id, t.second, true, ticks[id])) saved++
                else runCatching { api.report(id, "unconfirmed", "Dihentikan sebelum centang terbaca") }
            } else if (runCatching { api.release(id) }.isSuccess) back++
        }
        batchPhones.clear()
        if (saved > 0) Engine.status("$saved pesan batch terbaca centangnya dari daftar chat")
        if (back > 0) Engine.status("$back nomor batch yang belum terkirim dikembalikan ke antrean")
    }

    /** Baca centang [items] dari daftar chat WhatsApp (maks 3 layar, ~10 dtk). id -> centang. */
    private suspend fun listTicks(pkg: String, items: List<Triple<Long, String, Boolean>>): Map<Long, Tick> {
        val screen = WaScreen(pkg)
        val launch = packageManager.getLaunchIntentForPackage(pkg) ?: return emptyMap()
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        Engine.status("Membaca centang ${items.size} pesan terakhir sebelum berhenti")
        cover.phase("list", n = "${items.size}")
        startActivity(launch)
        val out = HashMap<Long, Tick>()
        val pending = items.toMutableList()
        var page = 0
        while (page < 3 && pending.isNotEmpty()) {
            var rows: List<Pair<String, Tick?>> = emptyList()
            var root: AccessibilityNodeInfo? = null
            val until = SystemClock.elapsedRealtime() + if (page == 0) 5_000 else 2_500
            delay(if (page == 0) 900 else 700)
            while (SystemClock.elapsedRealtime() < until) {
                root = waRoot(pkg)
                rows = root?.let { screen.chatListRows(it) } ?: emptyList()
                if (rows.isNotEmpty()) break
                delay(400)
            }
            if (rows.isEmpty()) break
            for ((title, tick) in rows) {
                if (tick == null) continue
                val t = matchTitle(title, pending) ?: continue
                pending.remove(t)
                out[t.first] = tick
            }
            page++
            if (pending.isEmpty() || root == null || !screen.scrollList(root)) break
        }
        return out
    }

    private sealed class SendRes {
        data class Tick(val tick: com.mnwspro.manual.Tick) : SendRes()
        object Pending : SendRes()
        data class Failed(val reason: String) : SendRes()
        object Blocked : SendRes()
    }

    /** Buka lagi chat draft, pastikan pesan terisi, tekan Kirim, baca centang 2-3 dtk. Gagal dicoba sekali lagi. */
    private suspend fun sendDraft(pkg: String, screen: WaScreen, t: Task): SendRes {
        val first = sendDraftOnce(pkg, screen, t)
        if (first !is SendRes.Failed) return first
        Engine.status("[Batch] ${t.phone}: ${first.reason}, dicoba sekali lagi")
        delay(Random.nextLong(1_500, 2_500))
        return sendDraftOnce(pkg, screen, t)
    }

    private suspend fun sendDraftOnce(pkg: String, screen: WaScreen, t: Task): SendRes {
        try { openChatTo(pkg, t.phone, null) } catch (e: ActivityNotFoundException) { return SendRes.Failed("WhatsApp tidak terpasang") }
        when (val r = waitChatOpen(pkg, screen)) {
            "ok" -> {}
            null -> return SendRes.Failed("Chat tidak terbuka")
            else -> return if (r.startsWith(BLOCKED_PREFIX) || r.startsWith(SELF_PREFIX)) SendRes.Blocked else SendRes.Failed(r.take(80))
        }
        // Draft dimuat WhatsApp sesaat setelah chat terbuka: tunggu sebentar sebelum dianggap hilang.
        var entry: AccessibilityNodeInfo? = null
        val draftWait = SystemClock.elapsedRealtime() + 2_500
        while (SystemClock.elapsedRealtime() < draftWait) {
            entry = waRoot(pkg)?.let { screen.findEntry(it) }
            if (entry != null && !entry.isShowingHintText && !entry.text.isNullOrBlank()) break
            delay(300)
        }
        if (entry == null) return SendRes.Failed("Kolom ketik tidak ditemukan")
        val baseline = waRoot(pkg)?.let { screen.countBubbleText(it, t.message) } ?: 0
        if (entry.isShowingHintText || entry.text.isNullOrBlank()) {
            // Draft hilang: isi ulang pesannya.
            val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, t.message) }
            if (!entry.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) {
                waRoot(pkg)?.let { screen.findEntry(it) }?.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
            }
            delay(600)
        }
        var clicked = false
        val deadline = SystemClock.elapsedRealtime() + 10_000
        while (SystemClock.elapsedRealtime() < deadline) {
            if (dismissPopups(pkg, screen)) { delay(500); continue }
            val root = waRoot(pkg)
            val send = root?.let { screen.findSendButton(it) }
            if (send != null && screen.click(send) && confirmSent(pkg, screen, t.message, baseline)) {
                clicked = true; batchClicked.add(t.id); cover.row(t.id, t.phone, "pending"); break
            }
            delay(300)
        }
        if (!clicked) {
            // Mungkin sudah terkirim (pesan sudah ada di chat dan kolom ketik kosong): jangan dianggap gagal.
            val root = waRoot(pkg)
            val left = root?.let { screen.findEntry(it) }
            if (root != null && !screen.entryHolds(root, t.message) && screen.countBubbleText(root, t.message) > baseline) {
                batchClicked.add(t.id)
                return SendRes.Pending
            }
            // Jangan tinggalkan draft siap kirim di WhatsApp blaster (nomor ini kembali ke antrean).
            diag("send_missing_batch", pkg, t.id)
            left?.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, "") })
            return SendRes.Failed("Tombol kirim tidak ditemukan")
        }
        val tick = readTick(pkg, screen, Random.nextLong(2_000, 3_001))
        return if (tick != null && tick.rank >= Tick.SENT.rank) SendRes.Tick(tick) else SendRes.Pending
    }

    /** Baca centang pesan keluar terakhir di chat yang terbuka selama [ms]; mengembalikan yang tertinggi. */
    private suspend fun readTick(pkg: String, screen: WaScreen, ms: Long): Tick? {
        val end = SystemClock.elapsedRealtime() + ms
        var best: Tick? = null
        while (SystemClock.elapsedRealtime() < end) {
            delay(350)
            val tick = waRoot(pkg)?.let { screen.lastOutgoingTick(it) }
            if (tick != null && (best == null || tick.rank > best.rank)) best = tick
            if (best != null && best.rank >= Tick.DELIVERED.rank) break
        }
        return best
    }

    private suspend fun reportTick(t: Task, tick: Tick) {
        val status = tick.apiStatus ?: return
        val r = report(t, status)
        Engine.update {
            it.copy(
                sent = it.sent + 1,
                delivered = it.delivered + if (tick.rank >= Tick.DELIVERED.rank) 1 else 0,
                reward = it.reward + (r?.rewarded ?: 0.0),
            )
        }
    }

    /**
     * Efek mengetik: isi kolom ketik WhatsApp huruf demi huruf (bukan tempel sekaligus), dengan jeda acak
     * antar huruf dan jeda lebih lama setelah tanda baca / baris baru. Penerima melihat "sedang mengetik".
     */
    private suspend fun typeMessage(pkg: String, screen: WaScreen, message: String, task: Task): Boolean {
        Engine.status("Mengetik pesan (${message.length} karakter)")
        var entry = waRoot(pkg)?.let { screen.findEntry(it) } ?: return false
        WaScreen.lastClickAt = SystemClock.elapsedRealtime()
        entry.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        delay(Random.nextLong(400, 900))
        val typed = StringBuilder()
        var i = 0
        while (i < message.length) {
            val cp = message.codePointAt(i)
            val ch = String(Character.toChars(cp))
            i += Character.charCount(cp)
            typed.append(ch)
            if (typed.length % 8 == 1) cover.phase("type", task.phone, 35 + 35 * i / message.length, id = task.id)
            val args = Bundle().apply {
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, typed.toString())
            }
            if (!entry.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) {
                // Node lama tidak berlaku lagi (layar dirender ulang): cari ulang kolom ketik.
                entry = waRoot(pkg)?.let { screen.findEntry(it) } ?: return false
                if (!entry.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) return false
            }
            delay(
                when {
                    ch == "\n" -> Random.nextLong(350, 800)
                    ch in listOf(".", ",", "!", "?", ":") -> Random.nextLong(220, 600)
                    ch == " " && Random.nextInt(5) == 0 -> Random.nextLong(150, 420)
                    else -> Random.nextLong(55, 170)
                },
            )
        }
        delay(Random.nextLong(500, 1200))
        return true
    }

    /** Tunggu layar chat terbuka: "ok", teks galat nomor tidak terdaftar, atau null bila habis waktu. */
    private suspend fun waitChatOpen(pkg: String, screen: WaScreen): String? {
        val deadline = SystemClock.elapsedRealtime() + 25_000
        while (SystemClock.elapsedRealtime() < deadline) {
            delay(700)
            dismissPopups(pkg, screen)
            val root = waRoot(pkg) ?: continue
            if (screen.findEntry(root) == null) {
                screen.findSelfIssueText(root)?.let { screen.dismissDialog(root); return SELF_PREFIX + it }
                screen.findBlockedText(root)?.let { return BLOCKED_PREFIX + it }
            }
            screen.findInvalidNumberText(root)?.let { err ->
                screen.dismissDialog(root)
                return err
            }
            if (screen.findEntry(root) != null) return "ok"
        }
        return null
    }

    /**
     * Pastikan [phone] adalah akun yang login di WhatsApp [pkg]: buka chat ke nomor itu; bila itu
     * nomor sendiri, WhatsApp menampilkannya sebagai "(Anda)" / "Kirim pesan ke diri sendiri".
     * Mengembalikan null bila cocok, atau pesan galat. Tidak ada pesan yang dikirim.
     */
    private suspend fun verifySelf(pkg: String, phone: String): String? {
        Engine.update { it.copy(verifyStatus = "running", verifyPhone = phone, verifyMessage = "") }
        Engine.status("Memeriksa nomor WhatsApp $phone")
        cover.phase("verify", phone)
        val screen = WaScreen(pkg)
        val err: String? = try {
            openChatTo(pkg, phone, null)
            var entrySince = 0L
            var noCallSince = 0L
            var result: String? = "WhatsApp tidak terbuka. Pastikan WhatsApp sudah login di HP ini."
            val deadline = SystemClock.elapsedRealtime() + 24_000
            while (SystemClock.elapsedRealtime() < deadline) {
                delay(600)
                val root = waRoot(pkg) ?: continue
                val entry = screen.findEntry(root)
                if (entry == null) {
                    // Nomor tidak valid dicek dulu: biasanya kode negara salah (mis. nomor Laos diberi 62).
                    if (screen.findInvalidNumberText(root) != null) {
                        screen.dismissDialog(root)
                        result = "Nomor +$phone tidak valid / tidak terdaftar di WhatsApp. Periksa kode negara di menu WhatsApp, lalu verifikasi ulang."
                        break
                    }
                    if (screen.findSelfIssueText(root) != null) {
                        screen.dismissDialog(root)
                        result = "WhatsApp yang dipilih belum terdaftar / belum login di HP ini. Pakai WA Business? Pilih \"WA Business\"."
                        break
                    }
                    if (screen.findBlockedText(root) != null) {
                        result = "Akun WhatsApp di HP ini dibatasi/diblokir atau belum login."
                        break
                    }
                    if (screen.findInvalidNumberText(root) != null) {
                        screen.dismissDialog(root)
                        result = "Nomor $phone tidak terdaftar di WhatsApp."
                        break
                    }
                    continue
                }
                if (entrySince == 0L) entrySince = SystemClock.elapsedRealtime()
                val shown = SystemClock.elapsedRealtime() - entrySince
                // 1) Sinyal kuat: label "(Anda)"/"(You)" dan tanpa tombol panggilan. Tunggu bilah atas
                //    selesai digambar (tombol panggilan muncul belakangan), lalu pastikan dua kali.
                if (shown >= 1_200 && screen.isSelfChat(root)) {
                    delay(700)
                    if (waRoot(pkg)?.let { screen.isSelfChat(it) } == true) { result = null; break }
                }
                // 2) Cadangan: chat 1:1 ke nomor ini sama sekali tanpa tombol telepon/video = nomor sendiri
                //    (chat ke kontak lain selalu punya tombol panggilan). Label "(Anda)" kadang tidak tampil
                //    bila nomor sendiri belum tersimpan sebagai kontak, atau beda bahasa/versi WhatsApp.
                //    Dipastikan setelah bilah atas benar-benar tergambar, stabil, lalu dicek ulang.
                if (shown >= 3_000 && !screen.hasCallButton(root)) {
                    if (noCallSince == 0L) noCallSince = SystemClock.elapsedRealtime()
                    else if (SystemClock.elapsedRealtime() - noCallSince >= 1_500) {
                        delay(600)
                        if (waRoot(pkg)?.let { screen.findEntry(it) != null && !screen.hasCallButton(it) } == true) { result = null; break }
                    }
                } else {
                    noCallSince = 0L
                }
                if (shown > 9_000) {
                    result = "Nomor $phone bukan akun WhatsApp yang login di HP ini. Isi nomor WhatsApp kamu sendiri."
                    break
                }
            }
            if (result != null) diag("verify_fail", pkg, note = result)
            result
        } catch (e: ActivityNotFoundException) {
            "Aplikasi WhatsApp tidak ditemukan."
        }
        Engine.update { it.copy(verifyStatus = if (err == null) "ok" else "fail", verifyMessage = err ?: "Nomor terverifikasi") }
        Engine.status(if (err == null) "Nomor WhatsApp $phone terverifikasi" else err)
        bringAppToFront()
        return err
    }

    /**
     * Baca nomor akun yang login di WhatsApp [pkg]: buka WhatsApp, menu titik tiga › Setelan › baris profil,
     * lalu ambil nomor "+.." di layar Profil. Null bila tidak terbaca (blaster isi manual).
     */
    private suspend fun detectSelf(pkg: String): String? {
        val screen = WaScreen(pkg)
        // UI me-tab baru menyembunyikan nomor di layar Setelan: buka area "switch account" (panah ˅) yang memuat nomor.
        return onProfileScreen(pkg, "detect_fail", "Deteksi nomor gagal", opener = { s, r -> s.findMeTabNumberOpener(r) }) { roots ->
            roots.firstNotNullOfOrNull { screen.findOwnPhone(it) }
        }
    }

    /**
     * Buka WhatsApp › titik tiga › Setelan › Profil, lalu kembalikan hasil [find] begitu ada di layar Profil
     * (null bila tidak tercapai dalam 2 percobaan; kejadiannya dikirim ke diagnosa [kind]).
     */
    private suspend fun <T> onProfileScreen(
        pkg: String, kind: String, label: String,
        opener: ((WaScreen, AccessibilityNodeInfo) -> AccessibilityNodeInfo?)? = null,
        find: (List<AccessibilityNodeInfo>) -> T?,
    ): T? {
        val screen = WaScreen(pkg)
        // Cara membuka layar yang memuat yang dicari. Default: baris profil (UI lama). UI me-tab baru pakai opener khusus.
        val openRow: (AccessibilityNodeInfo) -> AccessibilityNodeInfo? = { r -> (opener?.invoke(screen, r)) ?: screen.findProfileRow(r) }
        val launch = packageManager.getLaunchIntentForPackage(pkg) ?: return null
        var step = ""
        // Dua percobaan: bila percobaan pertama tersesat (menu / layar lain), WhatsApp dibuka ulang dari awal.
        for (attempt in 1..2) {
            startActivity(Intent(launch).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
            var settingsAt = 0L
            var profileAt = 0L
            var lastTap = 0L
            var scrolls = 0
            var profileTaps = 0
            var overflowTaps = 0
            val deadline = SystemClock.elapsedRealtime() + 25_000
            while (SystemClock.elapsedRealtime() < deadline) {
                delay(600)
                dismissPopups(pkg, screen)
                val roots = waRoots(pkg)
                if (roots.isEmpty()) continue
                val now = SystemClock.elapsedRealtime()
                // Nomor hanya diambil dari layar Profil (daftar chat bisa berisi nomor orang lain).
                if (profileAt > 0) {
                    find(roots)?.let { return it }
                    if (now - lastTap < 1_500) continue
                    // Masih di layar Setelan (ketukan tidak berpindah layar): ketuk baris profil sekali lagi.
                    val row = if (profileTaps < 2) roots.firstNotNullOfOrNull { screen.findProfileRowById(it) } else null
                    if (row != null && now - profileAt > 2_500) {
                        tapNode(row); profileTaps++; profileAt = now; lastTap = now; continue
                    }
                    // HP layar kecil: baris nomor di bawah foto besar, gulir dulu.
                    if (row == null && scrolls < 3 && roots.any { screen.scrollDown(it) }) { scrolls++; lastTap = now; continue }
                    if (now - profileAt > 7_000) { step = "layar profil tanpa yang dicari"; break }
                    continue
                }
                if (now - lastTap < 1_300) continue
                if (settingsAt > 0 && now - settingsAt > 1_000) {
                    roots.firstNotNullOfOrNull { openRow(it) }?.let { row ->
                        if (!screen.click(row)) tapNode(row)
                        profileAt = now; lastTap = now; profileTaps++
                    }
                    if (profileAt == 0L && now - settingsAt > 7_000) { step = "baris profil tidak ada"; break }
                    continue
                }
                val item = roots.firstNotNullOfOrNull { screen.findSettingsItem(it) }
                if (item != null) {
                    if (!screen.click(item)) tapNode(item)
                    settingsAt = now; lastTap = now
                    continue
                }
                if (overflowTaps >= 4) { step = "menu Setelan tidak ada"; break }
                roots.firstNotNullOfOrNull { screen.findOverflow(it) }?.let { b ->
                    if (!screen.click(b)) tapNode(b); lastTap = now; overflowTaps++
                }
            }
            if (step.isEmpty()) step = "waktu habis (settings=${settingsAt > 0}, profile=${profileAt > 0})"
            diag(kind, pkg, note = "$label, percobaan $attempt: $step")
            step = ""
        }
        return null
    }

    // ---------------------------------------------------------------- ganti profil WhatsApp (diatur admin)

    /**
     * Pasang nama / foto profil WhatsApp dari admin sekali per versi (per akun WhatsApp). Gagal tidak
     * menghentikan blast: dicoba lagi di START berikutnya, maksimal [PROFILE_MAX_TRIES] kali per versi.
     */
    private suspend fun applyProfile(p: WaProfile) {
        val pkg = prefs.waPackage
        val key = "$pkg:${prefs.senderPhone}"
        val state = prefs.profileApplied(key)
        if (state == p.version) return
        val tries = if (state.startsWith("${p.version}#")) state.substringAfterLast('#').toIntOrNull() ?: 0 else 0
        if (tries >= PROFILE_MAX_TRIES) return
        Engine.status("Mengganti profil WhatsApp sesuai ketentuan admin")
        var ok = true
        try {
            if (p.photoSha != null) ok = setProfilePhoto(pkg, p.photoSha, p.photoMime) && ok
            if (p.name.isNotBlank()) ok = setProfileName(pkg, p.name) && ok
        } catch (e: ActivityNotFoundException) {
            ok = false
        } catch (e: ApiException) {
            Engine.status("Gagal mengunduh foto profil: ${e.message}")
            ok = false
        }
        if (ok) {
            prefs.setProfileApplied(key, p.version)
            Engine.status("Profil WhatsApp sudah diganti")
            api.diag("profile_ok", "Profil WhatsApp terpasang: ${p.version}")
        } else {
            prefs.setProfileApplied(key, "${p.version}#${tries + 1}")
            Engine.status("Profil WhatsApp belum bisa diganti, blast tetap lanjut")
        }
        performGlobalAction(GLOBAL_ACTION_BACK)
        delay(600)
    }

    /** Foto profil lewat "Setel sebagai" (ACTION_ATTACH_DATA) WhatsApp, lalu tekan Selesai di layar potong. */
    private suspend fun setProfilePhoto(pkg: String, sha: String, mime: String?): Boolean {
        val screen = WaScreen(pkg)
        val file = api.downloadMedia(sha, mime, File(cacheDir, MEDIA_DIR))
        val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
        grantUriPermission(pkg, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        val type = mime ?: "image/jpeg"
        val intent = Intent(Intent.ACTION_ATTACH_DATA).apply {
            setDataAndType(uri, type)
            putExtra("mimeType", type)
            setPackage(pkg)
            clipData = ClipData.newRawUri("", uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        }
        if (packageManager.queryIntentActivities(intent, 0).isEmpty()) {
            diag("profile_fail", pkg, note = "Foto profil: WhatsApp tidak menyediakan \"Setel sebagai\"")
            return false
        }
        Engine.status("Memasang foto profil WhatsApp")
        startActivity(intent)
        var choseTarget = false
        var doneAt = 0L
        val deadline = SystemClock.elapsedRealtime() + 25_000
        while (SystemClock.elapsedRealtime() < deadline) {
            delay(800)
            if (dismissPopups(pkg, screen)) continue
            val roots = waRoots(pkg)
            if (doneAt > 0) {
                // Layar potong sudah tertutup: foto sedang / sudah diunggah WhatsApp.
                if (roots.none { screen.findCropDone(it) != null }) { delay(2_500); return true }
                if (SystemClock.elapsedRealtime() - doneAt < 3_000) continue
            }
            val done = roots.firstNotNullOfOrNull { screen.findCropDone(it) }
            if (done != null) {
                delay(Random.nextLong(500, 900))
                if (!screen.click(done)) tapNode(done)
                doneAt = SystemClock.elapsedRealtime()
                continue
            }
            if (!choseTarget) {
                roots.firstNotNullOfOrNull { screen.findProfilePhotoTarget(it) }?.let { t ->
                    if (screen.click(t)) choseTarget = true
                }
            }
        }
        diag("profile_fail", pkg, note = "Foto profil: layar potong / tombol Selesai tidak ditemukan")
        return false
    }

    /** Nama profil: Setelan › Profil › Nama, isi nama baru lalu Simpan. */
    private suspend fun setProfileName(pkg: String, name: String): Boolean {
        val screen = WaScreen(pkg)
        Engine.status("Mengganti nama profil WhatsApp")
        val row = try {
            onProfileScreen(pkg, "profile_fail", "Nama profil: layar profil tidak terbuka", opener = { s, r -> s.findMeTabEditProfile(r) }) { roots ->
                roots.firstNotNullOfOrNull { screen.findNameRow(it) }
            }
        } catch (e: ActivityNotFoundException) { null } ?: return false
        if (!screen.click(row)) tapNode(row)
        var saved = 0L
        val deadline = SystemClock.elapsedRealtime() + 20_000
        while (SystemClock.elapsedRealtime() < deadline) {
            delay(800)
            dismissPopups(pkg, screen)
            val roots = waRoots(pkg)
            val edit = roots.firstNotNullOfOrNull { screen.findNameEdit(it) }
            if (saved > 0) {
                if (edit == null) return true
                if (SystemClock.elapsedRealtime() - saved < 3_000) continue
                diag("profile_fail", pkg, note = "Nama profil: tombol Simpan tidak menutup kolom nama")
                return false
            }
            edit ?: continue
            val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, name) }
            WaScreen.lastClickAt = SystemClock.elapsedRealtime()
            edit.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
            if (!edit.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) continue
            delay(Random.nextLong(500, 900))
            val save = roots.firstNotNullOfOrNull { screen.findSaveButton(it) }
            if (save == null) { diag("profile_fail", pkg, note = "Nama profil: tombol Simpan tidak ditemukan"); return false }
            if (!screen.click(save)) tapNode(save)
            saved = SystemClock.elapsedRealtime()
        }
        diag("profile_fail", pkg, note = "Nama profil: kolom nama tidak muncul")
        return false
    }

    /** Deteksi nomor otomatis dari tombol di aplikasi, lalu verifikasi "(Anda)" untuk nomor itu. */
    fun startDetect(): Boolean {
        if (job?.isActive == true) return false
        job = scope.launch {
            val pkg = prefs.waPackage
            Engine.update { it.copy(verifyStatus = "running", verifyPhone = "", verifyMessage = "") }
            Engine.status("Mendeteksi nomor WhatsApp di HP ini")
            showCover("verify")
            try {
                val digits = try { detectSelf(pkg) } catch (e: ActivityNotFoundException) { null }
                if (digits == null) {
                    val msg = "Nomor tidak terbaca otomatis. Isi nomor manual lalu tekan Verifikasi."
                    Engine.update { it.copy(verifyStatus = "fail", verifyMessage = msg) }
                    Engine.status(msg)
                    bringAppToFront()
                } else {
                    prefs.senderPhone = digits
                    verifySelf(pkg, digits)
                }
            } finally { hideCover() }
        }
        return true
    }

    /** Verifikasi dari tombol di aplikasi (saat blast tidak berjalan). */
    fun startVerify(phone: String): Boolean {
        if (job?.isActive == true) return false
        val digits = phone.filter { it.isDigit() }
        job = scope.launch {
            showCover("verify", digits)
            try { verifySelf(prefs.waPackage, digits) } finally { hideCover() }
        }
        return true
    }

    /**
     * Simpan nomor ke kontak HP (yang belum ada saja), lalu tunggu WhatsApp menyinkronkan kontak baru.
     * Kontak buatan APRO yang sudah 24 jam dihapus otomatis.
     */
    @Volatile private var coverHold = false

    private suspend fun saveContacts(phones: List<String>, task: Task) {
        coverHold = true
        try { saveContactsInner(phones, task) } finally { coverHold = false }
    }

    private suspend fun saveContactsInner(phones: List<String>, task: Task) {
        Contacts.cleanup(this)
        if (!Contacts.granted(this)) {
            Engine.status("Simpan kontak dilewati: izin kontak belum diberikan")
            return
        }
        cover.phase("contact", task.phone, 5, id = task.id)
        val made = withContext(Dispatchers.IO) { phones.count { Contacts.ensure(this@BlastAccessibilityService, it) } }
        if (made > 0) {
            Engine.status("Kontak disimpan: $made nomor, menunggu sinkron WhatsApp")
            delay(Random.nextLong(3_000, 4_500) + (made - 1).coerceAtMost(20) * 150L)
        }
    }

    private fun openChat(pkg: String, task: Task, withText: Boolean = true) =
        openChatTo(pkg, task.phone, if (withText) task.message else null)

    private fun openChatTo(pkg: String, phone: String, message: String?) {
        val text = if (message != null) "&text=${Uri.encode(message)}" else ""
        val uri = Uri.parse("https://api.whatsapp.com/send?phone=$phone$text")
        val intent = Intent(Intent.ACTION_VIEW, uri).apply {
            setPackage(pkg)
            // Bersihkan tumpukan WhatsApp agar setiap pesan membuka chat baru yang bersih.
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        }
        startActivity(intent)
    }

    /** Tutup pop up informasi WhatsApp di atas chat (semua jendela WhatsApp). True bila ada yang ditutup. */
    private var popupDismissed = 0L

    private var trustAccepted = 0L

    /** Ketuk titik tengah node lewat gerakan (untuk tombol yang tidak bisa diklik lewat aksesibilitas). */
    private fun tapNode(node: AccessibilityNodeInfo) {
        val r = android.graphics.Rect()
        node.getBoundsInScreen(r)
        if (r.isEmpty) return
        val path = android.graphics.Path().apply { moveTo(r.exactCenterX(), r.exactCenterY()) }
        val stroke = android.accessibilityservice.GestureDescription.StrokeDescription(path, 0, 60)
        runCatching { dispatchGesture(android.accessibilityservice.GestureDescription.Builder().addStroke(stroke).build(), null, null) }
    }

    private fun dismissPopups(pkg: String, screen: WaScreen): Boolean {
        // Layar izin WhatsApp / dialog sistem (foto, media, kontak): tekan "Lanjut" / "Izinkan" otomatis agar
        // navigasi (deteksi nomor) & lampir galeri tidak nyangkut.
        if (grantMediaPermission()) return true
        // "Do you trust this person?" (nomor belum tersimpan): tekan "Continue to chat" agar chat / gambar lanjut.
        if (SystemClock.elapsedRealtime() - trustAccepted > 1_500) {
            for (r in waRoots(pkg)) {
                val btn = screen.findTrustContinue(r) ?: continue
                // Tombol Compose kadang tidak menerima klik aksesibilitas: cadangan ketuk di tengah tombol.
                if (!screen.click(btn)) tapNode(btn)
                trustAccepted = SystemClock.elapsedRealtime()
                Engine.status("Pop up \"Do you trust this person?\" dilanjutkan otomatis", log = false)
                return true
            }
        }
        // Bottom sheet promosi WhatsApp (mis. tautkan ke Facebook) yang menghalangi: tutup lewat "Nanti".
        for (r in waRoots(pkg)) {
            val promo = screen.findPromoDismiss(r) ?: continue
            if (!screen.click(promo)) tapNode(promo)
            Engine.status("Promo WhatsApp ditutup otomatis", log = false)
            return true
        }
        // Maks sekali per 3 dtk: bila tombolnya ternyata tidak menutup apa pun, siklus kirim tetap berjalan.
        if (SystemClock.elapsedRealtime() - popupDismissed < 3_000) return false
        var any = false
        for (r in waRoots(pkg)) if (screen.dismissInfoPopup(r)) any = true
        if (any) {
            popupDismissed = SystemClock.elapsedRealtime()
            Engine.status("Pop up WhatsApp ditutup otomatis", log = false)
        }
        return any
    }

    /** Semua jendela WhatsApp yang tampil (jendela aktif dulu): chat + pop up / dialog di atasnya. */
    private fun waRoots(pkg: String): List<AccessibilityNodeInfo> {
        val out = ArrayList<AccessibilityNodeInfo>()
        rootInActiveWindow?.let { if (it.packageName?.toString() == pkg) out.add(it) }
        runCatching { windows }.getOrNull()?.forEach { w ->
            val r = w.root ?: return@forEach
            if (r.packageName?.toString() == pkg && out.none { it == r }) out.add(r)
        }
        return out
    }

    /**
     * Akar layar WhatsApp yang dibaca. Bila WhatsApp menampilkan pop up di atas chat (mis. info akun bisnis),
     * jendela aktifnya adalah pop up itu: tombol Kirim & centang ada di jendela chat di bawahnya, jadi jendela
     * yang punya kolom ketik didahulukan. Null bila yang tampil aplikasi lain.
     */
    private fun waRoot(pkg: String): AccessibilityNodeInfo? {
        val roots = waRoots(pkg)
        if (roots.size > 1) {
            val screen = WaScreen(pkg)
            roots.firstOrNull { screen.findEntry(it) != null }?.let { return it }
        }
        return roots.firstOrNull()
    }

    /** Daftar jendela yang tampil (paket & judul), untuk diagnosa. */
    private fun windowSummary(): String = runCatching {
        windows.joinToString(" ; ") { w -> "${w.root?.packageName ?: "?"}:${w.title ?: ""}:t${w.type}" + if (w.isActive) "*" else "" }
    }.getOrDefault("?")

    /** Kirim isi semua jendela WhatsApp ke server untuk diagnosa. */
    private suspend fun diag(kind: String, pkg: String, taskId: Long? = null, note: String = "") {
        val screen = WaScreen(pkg)
        val text = waRoots(pkg).mapIndexed { i, r -> "[w$i] " + screen.dump(r) }.joinToString("\n")
            .ifBlank { "(WhatsApp tidak tampil) jendela: " + windowSummary() }
        api.diag(kind, (if (note.isNotBlank()) "$note\n" else "") + text, taskId)
    }

    /** Lapor ke server, coba ulang sampai 3 kali bila jaringan bermasalah. */
    private suspend fun report(task: Task, status: String, reason: String? = null): ReportResult? {
        repeat(3) { attempt ->
            try {
                return api.report(task.id, status, reason).also {
                    if (task.id == currentTaskId) currentReported = true
                    batchClicked.remove(task.id)
                    cover.row(task.id, task.phone, status, it.rewarded)
                }
            } catch (e: ApiException) {
                if (e.code in 400..499) {
                    Engine.status("Lapor $status ditolak: ${e.message}")
                    return null
                }
                if (attempt < 2) delay(2000L * (attempt + 1))
            }
        }
        Engine.status("Gagal melapor status $status untuk ${task.phone}")
        return null
    }

    private fun showCover(mode: String, phone: String = "") {
        cover.show(mode, prefs.lang, phone)
        coverStats?.cancel()
        coverStats = scope.launch {
            Engine.state.map { listOf(it.sent, it.delivered, it.reward, it.countdown) }.distinctUntilChanged()
                .collect { cover.stats(Engine.state.value) }
        }
        // WhatsApp tidak tampil > 3 dtk (mis. HP menahan dengan dialog izin buka aplikasi): penutup minggir sementara.
        coverWatch?.cancel()
        coverWatch = scope.launch {
            var missing = 0
            var reported = false
            while (isActive) {
                delay(700)
                // Saat menyimpan kontak WhatsApp memang belum dibuka: penutup jangan minggir.
                val wa = coverHold || waRoots(prefs.waPackage).isNotEmpty()
                missing = if (wa) 0 else missing + 1
                cover.setPassThrough(missing >= 5)
                // Catat hanya bila benar-benar tersembunyi lama (~15 dtk): jendela sistem sesaat (navbar, tooltip,
                // "Buka dengan") sering menutup WhatsApp sebentar tanpa menggagalkan kirim, jadi tidak perlu dicatat.
                if (missing >= 22 && !reported) {
                    reported = true
                    api.diag("wa_hidden", "WhatsApp tidak tampil saat ditutup penutup. Jendela: " + windowSummary())
                }
                if (wa) reported = false
            }
        }
    }

    private fun hideCover() {
        coverStats?.cancel()
        coverStats = null
        coverWatch?.cancel()
        coverWatch = null
        cover.hide()
    }

    private suspend fun countdown(seconds: Int, label: String? = null, kind: String = "wait") {
        if (label != null) Engine.status(label, log = false)
        cover.phase(kind)
        for (s in seconds downTo 1) {
            Engine.update { it.copy(countdown = s) }
            delay(1000)
        }
        Engine.update { it.copy(countdown = 0) }
    }

    // ---------------------------------------------------------------- layar & notifikasi

    @SuppressLint("WakelockTimeout")
    @Suppress("DEPRECATION")
    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(
            PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
            "mnwspro:blast",
        ).apply {
            setReferenceCounted(false)
            acquire(6 * 60 * 60 * 1000L)
        }
    }

    private fun releaseWakeLock() {
        runCatching { if (wakeLock?.isHeld == true) wakeLock?.release() }
        wakeLock = null
    }

    private fun bringAppToFront() {
        runCatching {
            startActivity(
                Intent(this, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT),
            )
        }
    }

    private fun createChannel() {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, tl("Status blast", "Blast status", "群发状态", "ब्लास्ट स्थिति", "بلاسٹ کی صورتحال"), NotificationManager.IMPORTANCE_LOW),
        )
    }

    /** Teks notifikasi sesuai bahasa aplikasi (dipilih di halaman, disimpan lewat WebBridge.setLanguage). */
    private fun tl(id: String, en: String, zh: String, hi: String, ur: String) =
        when (prefs.lang) { "en" -> en; "zh" -> zh; "hi" -> hi; "ur" -> ur; else -> id }

    private fun notify(text: String) {
        val stop = PendingIntent.getBroadcast(
            this, 1, Intent(ACTION_STOP).setPackage(packageName),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val open = PendingIntent.getActivity(
            this, 2, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val n = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_apro)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(open)
            .addAction(0, "STOP", stop)
            .build()
        runCatching { getSystemService(NotificationManager::class.java).notify(NOTIF_ID, n) }
    }

    private fun cancelNotification() {
        getSystemService(NotificationManager::class.java).cancel(NOTIF_ID)
    }

    companion object {
        const val ACTION_STOP = "com.mnwspro.manual.STOP"
        private const val REVERIFY_EVERY = 15
        private const val WATCH_CURRENT_MS = 10_000L
        private const val RECHECK_MIN_LEFT_MS = 8_000L
        private const val LIST_SCAN_MIN_LEFT_MS = 9_000L
        private const val LIST_SCAN_EVERY_MS = 40_000L
        private const val MAX_FAILED_STREAK = 3
        private const val BLOCKED_PREFIX = "BLOCKED:"
        private const val SELF_PREFIX = "SELF:"
        private const val MEDIA_DIR = "media"
        private const val PROFILE_MAX_TRIES = 3
        private const val CHANNEL = "blast"
        private const val NOTIF_ID = 7
    }
}
