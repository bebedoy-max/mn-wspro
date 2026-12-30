package com.mnwspro.manual

import android.os.Build
import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

class ApiException(val code: Int, message: String, val errCode: String = "") : Exception(message)

data class Task(
    val id: Long,
    val phone: String,
    val message: String,
    val campaignName: String,
    val reward: Double,
    /** Hash gambar kampanye (null = pesan teks biasa). */
    val imageSha: String? = null,
    val imageMime: String? = null,
    /** Percobaan ke-berapa (>1 = dicoba ulang setelah gagal: periksa dulu apakah pesan ternyata sudah terkirim). */
    val attempts: Int = 1,
)

sealed class BatchClaim {
    data class Got(val tasks: List<Task>) : BatchClaim()
    data class Wait(val seconds: Int) : BatchClaim()
    object None : BatchClaim()
}

sealed class Claim {
    data class Got(val task: Task) : Claim()
    data class Wait(val seconds: Int) : Claim()
    object None : Claim()
}

data class Me(
    val username: String,
    val balance: Double,
    val todaySent: Int,
    val todayReward: Double,
    val delayMin: Int,
    val delayMax: Int,
    val rewardOn: String,
    val minWithdraw: Double,
    val maxUnconfirmedStreak: Int,
    /** Ketik pesan huruf demi huruf (Aman Banget, dipilih worker). */
    val typingEffect: Boolean = false,
    /** "normal" atau "batch" (tab yang dipilih worker). */
    val sendMode: String = "normal",
    val batchSize: Int = 10,
    /** Mode Normal: berhenti setelah N pesan terkirim dalam satu sesi; 0 = tanpa batas. */
    val maxMessages: Int = 0,
    /** Istirahat acak: tiap [restEveryMin]-[restEveryMax] pesan, berhenti [restSecMin]-[restSecMax] detik. */
    val restEnabled: Boolean = false,
    val restEveryMin: Int = 5,
    val restEveryMax: Int = 10,
    val restSecMin: Int = 60,
    val restSecMax: Int = 180,
    /** Simpan nomor tujuan ke kontak HP sebelum chat dibuka (diizinkan admin + dinyalakan blaster). */
    val saveContact: Boolean = false,
    /** Tiap kiriman gambar dibuat sedikit unik (anti deteksi media identik massal). */
    val uniqueImage: Boolean = false,
    /** Kirim gambar dengan melampirkan dari galeri di dalam chat (bukan lewat layar "Kirim ke..."). */
    val imageViaGallery: Boolean = false,
    /** Nama / foto profil WhatsApp yang dipasang sebelum blast (diatur admin); null = tidak diubah. */
    val profile: WaProfile? = null,
    val payoutAccount: PayoutAccount?,
    val appRelease: AppRelease?,
)

data class WaProfile(val name: String, val photoSha: String?, val photoMime: String?, val version: String)

data class AppEvent(val id: String, val title: String, val body: String, val type: String = "", val code: String = "", val link: String = "")
data class EventsResult(val now: String, val events: List<AppEvent>)

/** APK terbaru yang diunggah admin. */
data class AppRelease(
    val versionCode: Int,
    val versionName: String,
    val notes: String,
    val sizeBytes: Long,
    val forceUpdate: Boolean,
) {
    val isNewer get() = versionCode > BuildConfig.VERSION_CODE
}

data class PayoutAccount(
    val providerId: Long,
    val provider: String,
    val kind: String,
    val number: String,
    val name: String,
) {
    val label get() = "$provider · $number a.n. $name"
}

data class PayoutProvider(val id: Long, val kind: String, val name: String, val digitsMin: Int, val digitsMax: Int) {
    val digitsLabel get() = if (digitsMin == digitsMax) "$digitsMin" else "$digitsMin-$digitsMax"
    override fun toString() = (if (kind == "ewallet") "E-wallet · " else "Bank · ") + name
}

data class ReportResult(val status: String, val rewarded: Double)

class Api(private val prefs: Prefs) {

    /**
     * Permintaan tugas (/tasks...) ditandatangani kunci APK asli (lihat [Attest]). Kunci dibuat & didaftarkan otomatis;
     * bila server menolak (kunci hilang / akun berganti), kunci dibuat ulang sekali lalu permintaan diulang.
     */
    private suspend fun request(method: String, path: String, body: JSONObject? = null): JSONObject {
        if (!path.startsWith("/tasks")) return send(method, path, body, false)
        ensureAttest(false)
        return try {
            send(method, path, body, true)
        } catch (e: ApiException) {
            if (e.code == 403 && e.errCode == "attest" && System.currentTimeMillis() - Attest.lastForce > 10 * 60_000) {
                Attest.lastForce = System.currentTimeMillis()
                if (ensureAttest(true)) send(method, path, body, true) else throw e
            } else throw e
        }
    }

    /** Daftarkan kunci APK asli ke server (sekali per akun per HP). Gagal = dicoba lagi paling cepat 10 menit kemudian. */
    private suspend fun ensureAttest(force: Boolean): Boolean = Attest.lock.withLock {
        if (!force && Attest.ready(prefs)) return@withLock true
        if (prefs.token == null || System.currentTimeMillis() - Attest.lastFail < 10 * 60_000) return@withLock false
        try {
            val ch = Base64.decode(send("GET", "/attest/challenge", null, false).getString("challenge"), Base64.NO_WRAP)
            val chain = withContext(Dispatchers.IO) { Attest.generate(ch) }
            val r = send("POST", "/attest", JSONObject().put("chain", JSONArray(chain)).put("model", "${Build.MANUFACTURER} ${Build.MODEL}"), false)
            prefs.attestKeyId = r.getString("key_id")
            prefs.attestUser = prefs.username ?: ""
            true
        } catch (e: Exception) {
            Attest.lastFail = System.currentTimeMillis()
            // HP tidak bisa membuat kunci attestation: alasan dikirim agar admin tahu (bukan "APK lama").
            if (e !is ApiException) runCatching {
                send("POST", "/attest", JSONObject().put("chain", JSONArray()).put("error", (e.message ?: e.javaClass.simpleName).take(150)), false)
            }
            false
        }
    }

    private suspend fun send(method: String, path: String, body: JSONObject?, signed: Boolean): JSONObject =
        withContext(Dispatchers.IO) {
            val conn = try {
                URL(prefs.serverUrl + "/api" + path).openConnection() as HttpURLConnection
            } catch (e: Exception) {
                throw ApiException(0, "Alamat server tidak valid")
            }
            try {
                conn.requestMethod = method
                conn.connectTimeout = 15_000
                conn.readTimeout = 20_000
                conn.setRequestProperty("Content-Type", "application/json")
                conn.setRequestProperty("Accept", "application/json")
                conn.setRequestProperty("User-Agent", "ManualWSPro/${BuildConfig.VERSION_NAME}")
                prefs.token?.let { conn.setRequestProperty("Authorization", "Bearer $it") }
                Device.headers(prefs).forEach { (k, v) -> conn.setRequestProperty(k, v) }
                val bytes = body?.toString()?.toByteArray(Charsets.UTF_8)
                if (signed) Attest.headers(prefs, method, "/api$path", bytes).forEach { (k, v) -> conn.setRequestProperty(k, v) }
                if (bytes != null) {
                    conn.doOutput = true
                    conn.outputStream.use { it.write(bytes) }
                }
                val code = conn.responseCode
                conn.getHeaderFieldDate("Date", 0L).takeIf { it > 0 }?.let { d ->
                    val off = d - System.currentTimeMillis()
                    Attest.clockOffset = if (kotlin.math.abs(off) > 60_000) off else 0L
                }
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                val json = try {
                    if (text.isBlank()) JSONObject() else JSONObject(text)
                } catch (e: JSONException) {
                    JSONObject()
                }
                if (code !in 200..299) {
                    throw ApiException(code, json.optString("error").ifBlank { "Server error ($code)" }, json.optString("code"))
                }
                json
            } catch (e: IOException) {
                throw ApiException(0, "Tidak bisa terhubung ke server")
            } finally {
                conn.disconnect()
            }
        }

    suspend fun login(username: String, password: String) = auth("/auth/login", username, password)

    suspend fun register(username: String, password: String) = auth("/auth/register", username, password)

    private suspend fun auth(path: String, username: String, password: String) {
        val res = request("POST", path, JSONObject().put("username", username).put("password", password))
        val user = res.getJSONObject("user")
        if (user.optString("role") != "blaster") {
            throw ApiException(403, "Akun admin tidak bisa dipakai di aplikasi blaster")
        }
        prefs.token = res.getString("token")
        prefs.username = user.optString("username")
    }

    suspend fun me(): Me {
        val r = request("GET", "/me")
        val s = r.getJSONObject("settings")
        val today = r.getJSONObject("today")
        return Me(
            username = r.getJSONObject("user").optString("username"),
            balance = r.optDouble("balance", 0.0),
            todaySent = today.optInt("sent"),
            todayReward = today.optDouble("reward", 0.0),
            delayMin = s.optInt("delay_min", 15).coerceAtLeast(MIN_DELAY_SECONDS),
            delayMax = s.optInt("delay_max", 30),
            rewardOn = s.optString("reward_on", "sent"),
            minWithdraw = s.optDouble("min_withdraw", 0.0),
            maxUnconfirmedStreak = s.optInt("max_unconfirmed_streak", 5),
            typingEffect = s.optBoolean("typing_effect", false),
            sendMode = s.optString("send_mode", "normal"),
            batchSize = s.optInt("batch_size", 10).coerceIn(10, 50),
            maxMessages = s.optInt("max_messages", 0).coerceAtLeast(0),
            restEnabled = s.optBoolean("rest_enabled", false),
            restEveryMin = s.optInt("rest_every_min", 5).coerceAtLeast(1),
            restEveryMax = s.optInt("rest_every_max", 10).coerceAtLeast(s.optInt("rest_every_min", 5).coerceAtLeast(1)),
            restSecMin = s.optInt("rest_sec_min", 60).coerceAtLeast(10),
            restSecMax = s.optInt("rest_sec_max", 180).coerceAtLeast(s.optInt("rest_sec_min", 60).coerceAtLeast(10)),
            saveContact = s.optBoolean("save_contact", false),
            uniqueImage = s.optBoolean("unique_image", false),
            imageViaGallery = s.optBoolean("image_via_gallery", false),
            profile = s.optJSONObject("profile")?.let { p ->
                WaProfile(
                    name = p.optString("name").trim(),
                    photoSha = p.optString("photo_sha").takeIf { it.matches(Regex("^[0-9a-f]{64}$")) },
                    photoMime = p.optString("photo_mime").ifBlank { null },
                    version = p.optString("version"),
                )
            },
            payoutAccount = r.optJSONObject("payout_account")?.let(::parseAccount),
            appRelease = r.optJSONObject("app_release")?.let(::parseRelease),
        )
    }

    private fun parseRelease(o: JSONObject) = AppRelease(
        versionCode = o.optInt("version_code"),
        versionName = o.optString("version_name"),
        notes = o.optString("notes"),
        sizeBytes = o.optLong("size"),
        forceUpdate = o.optBoolean("force_update"),
    )

    /** Versi APK terbaru (tanpa login) untuk pemeriksa latar belakang. */
    /** Kejadian baru untuk notifikasi (penarikan diproses, kampanye baru) sejak [since]. */
    suspend fun events(since: String?, lang: String, push: Boolean = false): EventsResult {
        val q = buildString {
            append("/events?lang=").append(java.net.URLEncoder.encode(lang, "UTF-8"))
            if (push) append("&push=1")
            if (!since.isNullOrBlank()) append("&since=").append(java.net.URLEncoder.encode(since, "UTF-8"))
        }
        val r = request("GET", q)
        val arr = r.optJSONArray("events")
        val list = (0 until (arr?.length() ?: 0)).map { i ->
            arr!!.getJSONObject(i).let { AppEvent(it.optString("id"), it.optString("title"), it.optString("body"), it.optString("type"), it.optString("code"), it.optString("link")) }
        }
        return EventsResult(r.optString("now"), list)
    }

    suspend fun latestRelease(): AppRelease? =
        request("GET", "/app/version").optJSONObject("release")?.let(::parseRelease)

    /** Alamat unduh APK terbaru (dibuka di browser; memasang langsung menimpa versi lama). */
    fun apkUrl(release: AppRelease) = "${prefs.serverUrl}/apk?v=${release.versionCode}"

    private fun parseAccount(a: JSONObject) = PayoutAccount(
        providerId = a.optLong("provider_id"),
        provider = a.optString("provider"),
        kind = a.optString("kind"),
        number = a.optString("account_number"),
        name = a.optString("account_name"),
    )

    suspend fun providers(): List<PayoutProvider> {
        val items = request("GET", "/payout/providers").getJSONArray("items")
        return (0 until items.length()).map { i ->
            val p = items.getJSONObject(i)
            PayoutProvider(p.getLong("id"), p.optString("kind"), p.optString("name"), p.optInt("digits_min"), p.optInt("digits_max"))
        }
    }

    suspend fun saveAccount(providerId: Long, number: String, name: String): PayoutAccount {
        val r = request(
            "PUT", "/payout/account",
            JSONObject().put("provider_id", providerId).put("account_number", number).put("account_name", name),
        )
        return parseAccount(r.getJSONObject("account"))
    }

    private fun parseTask(t: JSONObject) = Task(
        id = t.getLong("id"),
        phone = t.getString("phone"),
        message = t.getString("message"),
        campaignName = t.optString("campaign_name"),
        reward = t.optDouble("reward", 0.0),
        imageSha = if (t.isNull("image_sha")) null else t.optString("image_sha").ifBlank { null },
        imageMime = if (t.isNull("image_mime")) null else t.optString("image_mime").ifBlank { null },
        attempts = t.optInt("attempts", 1),
    )

    /** Mode Batch: ambil hingga [n] nomor sekaligus (hanya teks). */
    suspend fun claimBatch(n: Int): BatchClaim {
        val r = request("POST", "/tasks/claim-batch", JSONObject().put("n", n))
        return when {
            r.has("tasks") -> {
                val arr = r.getJSONArray("tasks")
                BatchClaim.Got((0 until arr.length()).map { parseTask(arr.getJSONObject(it)) })
            }
            r.has("wait") -> BatchClaim.Wait(r.getInt("wait").coerceAtLeast(1))
            else -> BatchClaim.None
        }
    }

    suspend fun claim(): Claim {
        val r = request("POST", "/tasks/claim")
        return when {
            r.has("task") -> Claim.Got(parseTask(r.getJSONObject("task")))
            r.has("wait") -> Claim.Wait(r.getInt("wait").coerceAtLeast(1))
            else -> Claim.None
        }
    }

    /** STOP sebelum pesan terkirim: kembalikan nomor ke antrean. */
    suspend fun release(taskId: Long) {
        request("POST", "/tasks/$taskId/release")
    }

    /** Pesan sendiri yang masih centang 1, untuk dicek ulang di sela jeda kirim: (id, nomor). */
    /** Pesan lama untuk dicek ulang: (id, nomor, tadinya "tanpa centang"). */
    suspend fun recheck(limit: Int = 2): List<Triple<Long, String, Boolean>> {
        val items = request("GET", "/tasks/recheck?limit=$limit").optJSONArray("items") ?: return emptyList()
        return (0 until items.length()).map { i ->
            items.getJSONObject(i).let { Triple(it.getLong("id"), it.getString("phone"), it.optString("status") == "unconfirmed") }
        }
    }

    suspend fun registerPush(token: String, lang: String) {
        request("POST", "/push/token", JSONObject().put("token", token).put("lang", lang))
    }

    suspend fun unregisterPush(token: String) {
        request("DELETE", "/push/token", JSONObject().put("token", token))
    }

    /** Pesan centang 1 / tanpa centang 24 jam terakhir (terbaru dulu), untuk dibaca dari daftar chat WhatsApp. */
    suspend fun watch(limit: Int = 40): List<Triple<Long, String, Boolean>> {
        val items = request("GET", "/tasks/watch?limit=$limit").optJSONArray("items") ?: return emptyList()
        return (0 until items.length()).map { i ->
            items.getJSONObject(i).let { Triple(it.getLong("id"), it.getString("phone"), it.optString("status") == "unconfirmed") }
        }
    }

    /** Catatan diagnosa (isi layar WhatsApp saat gagal) untuk admin. Gagal kirim diabaikan. */
    suspend fun diag(kind: String, detail: String, taskId: Long? = null) {
        val body = JSONObject().put("kind", kind).put("detail", detail.take(4000))
        if (taskId != null) body.put("target_id", taskId)
        runCatching { request("POST", "/diag", body) }
    }

    suspend fun report(taskId: Long, status: String, reason: String? = null): ReportResult {
        val body = JSONObject().put("status", status)
        if (reason != null) body.put("reason", reason)
        val r = request("POST", "/tasks/$taskId/report", body)
        return ReportResult(r.optString("status"), r.optDouble("rewarded", 0.0))
    }

    /**
     * Unduh gambar kampanye ke [dir]/<sha>.<ext>; bila sudah ada, langsung dipakai ulang.
     * Isi diperiksa dengan SHA-256 agar file rusak/terpotong tidak pernah terkirim.
     */
    suspend fun downloadMedia(sha: String, mime: String?, dir: File): File = withContext(Dispatchers.IO) {
        if (!sha.matches(Regex("^[0-9a-f]{64}$"))) throw ApiException(0, "Gambar tidak valid")
        dir.mkdirs()
        // Ekstensi menentukan jenis file di FileProvider: harus sesuai agar WhatsApp mengirimnya sebagai foto.
        val ext = when (mime) {
            "image/png" -> "png"
            "image/webp" -> "webp"
            else -> "jpg"
        }
        val target = File(dir, "$sha.$ext")
        if (target.isFile && target.length() > 0) return@withContext target
        val tmp = File(dir, "$sha.part")
        val conn = try {
            URL(prefs.serverUrl + "/api/media/" + sha).openConnection() as HttpURLConnection
        } catch (e: Exception) {
            throw ApiException(0, "Alamat server tidak valid")
        }
        try {
            conn.connectTimeout = 15_000
            conn.readTimeout = 60_000
            if (conn.responseCode != 200) throw ApiException(conn.responseCode, "Gambar tidak ditemukan (${conn.responseCode})")
            val digest = MessageDigest.getInstance("SHA-256")
            conn.inputStream.use { input ->
                tmp.outputStream().use { out ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        digest.update(buf, 0, n)
                        out.write(buf, 0, n)
                    }
                }
            }
            val got = digest.digest().joinToString("") { "%02x".format(it) }
            if (got != sha) {
                tmp.delete()
                throw ApiException(0, "Gambar rusak saat diunduh")
            }
            // Sisakan beberapa gambar terbaru saja agar cache tidak menumpuk.
            dir.listFiles()?.filter { !it.name.endsWith(".part") }?.sortedByDescending { it.lastModified() }
                ?.drop(4)?.forEach { it.delete() }
            if (!tmp.renameTo(target)) throw ApiException(0, "Gagal menyimpan gambar")
            target
        } catch (e: IOException) {
            tmp.delete()
            throw ApiException(0, "Gagal mengunduh gambar")
        } finally {
            conn.disconnect()
        }
    }

    /** Penarikan ke rekening tersimpan; server memeriksa minimal & saldo. */
    suspend fun withdraw(amount: Long) {
        request("POST", "/withdrawals", JSONObject().put("amount", amount))
    }

    companion object {
        /** Jarak minimal antar pesan; aplikasi tidak pernah menunggu lebih singkat dari ini. */
        const val MIN_DELAY_SECONDS = 7 // kecepatan tercepat (NEKAD 7-15 dtk); server juga menegakkan jeda minimal
    }
}
