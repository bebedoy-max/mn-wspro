package com.mnwspro.manual

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

class ApiException(val code: Int, message: String) : Exception(message)

data class Task(
    val id: Long,
    val phone: String,
    val message: String,
    val campaignName: String,
    val reward: Double,
)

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
)

data class ReportResult(val status: String, val rewarded: Double)

class Api(private val prefs: Prefs) {

    private suspend fun request(method: String, path: String, body: JSONObject? = null): JSONObject =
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
                if (body != null) {
                    conn.doOutput = true
                    conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
                }
                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                val json = try {
                    if (text.isBlank()) JSONObject() else JSONObject(text)
                } catch (e: JSONException) {
                    JSONObject()
                }
                if (code !in 200..299) {
                    throw ApiException(code, json.optString("error").ifBlank { "Server error ($code)" })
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
        )
    }

    suspend fun claim(): Claim {
        val r = request("POST", "/tasks/claim")
        return when {
            r.has("task") -> {
                val t = r.getJSONObject("task")
                Claim.Got(
                    Task(
                        id = t.getLong("id"),
                        phone = t.getString("phone"),
                        message = t.getString("message"),
                        campaignName = t.optString("campaign_name"),
                        reward = t.optDouble("reward", 0.0),
                    ),
                )
            }
            r.has("wait") -> Claim.Wait(r.getInt("wait").coerceAtLeast(1))
            else -> Claim.None
        }
    }

    suspend fun report(taskId: Long, status: String, reason: String? = null): ReportResult {
        val body = JSONObject().put("status", status)
        if (reason != null) body.put("reason", reason)
        val r = request("POST", "/tasks/$taskId/report", body)
        return ReportResult(r.optString("status"), r.optDouble("rewarded", 0.0))
    }

    suspend fun withdraw(amount: Long, method: String, account: String) {
        request(
            "POST", "/withdrawals",
            JSONObject().put("amount", amount).put("method", method).put("account", account),
        )
    }

    companion object {
        /** Jarak minimal antar pesan; aplikasi tidak pernah menunggu lebih singkat dari ini. */
        const val MIN_DELAY_SECONDS = 15
    }
}
