package com.mnwspro.manual

import android.Manifest
import android.content.ContentProviderOperation
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.ContactsContract
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.provider.ContactsContract.CommonDataKinds.StructuredName
import android.provider.ContactsContract.RawContacts
import org.json.JSONObject

/**
 * Simpan nomor tujuan ke kontak HP sebelum chat WhatsApp dibuka (pilihan blaster, diizinkan admin).
 * Kontak dibuat sebagai kontak lokal HP (tanpa akun Google), ditandai nama berawalan [PREFIX],
 * dan dicatat di Prefs. Hanya kontak buatan APRO yang dihapus otomatis setelah [TTL_MS];
 * nomor yang sudah ada di kontak blaster tidak disentuh.
 */
object Contacts {
    const val PREFIX = "APRO "
    private const val TTL_MS = 24L * 60 * 60 * 1000
    private const val KEY = "apro_contacts"
    private var lastCleanup = 0L

    fun granted(ctx: Context): Boolean =
        ctx.checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED &&
            ctx.checkSelfPermission(Manifest.permission.WRITE_CONTACTS) == PackageManager.PERMISSION_GRANTED

    private fun store(ctx: Context) = ctx.getSharedPreferences("mnw", Context.MODE_PRIVATE)

    private fun load(ctx: Context): JSONObject =
        runCatching { JSONObject(store(ctx).getString(KEY, null) ?: "{}") }.getOrDefault(JSONObject())

    private fun save(ctx: Context, o: JSONObject) = store(ctx).edit().putString(KEY, o.toString()).apply()

    /** Nomor sudah ada di kontak HP (milik blaster atau buatan APRO sebelumnya). */
    fun exists(ctx: Context, phone: String): Boolean = runCatching {
        val uri = Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode("+$phone"))
        ctx.contentResolver.query(uri, arrayOf(ContactsContract.PhoneLookup._ID), null, null, null)?.use { it.count > 0 } ?: false
    }.getOrDefault(false)

    /**
     * Simpan [phone] (angka saja, dengan kode negara) sebagai kontak baru bila belum ada.
     * True bila kontak baru dibuat (perlu jeda agar WhatsApp sempat sinkron kontak).
     */
    fun ensure(ctx: Context, phone: String): Boolean {
        if (!granted(ctx) || phone.isBlank() || exists(ctx, phone)) return false
        return runCatching {
            val ops = arrayListOf(
                ContentProviderOperation.newInsert(RawContacts.CONTENT_URI)
                    .withValue(RawContacts.ACCOUNT_TYPE, null)
                    .withValue(RawContacts.ACCOUNT_NAME, null)
                    .build(),
                ContentProviderOperation.newInsert(ContactsContract.Data.CONTENT_URI)
                    .withValueBackReference(ContactsContract.Data.RAW_CONTACT_ID, 0)
                    .withValue(ContactsContract.Data.MIMETYPE, StructuredName.CONTENT_ITEM_TYPE)
                    .withValue(StructuredName.DISPLAY_NAME, PREFIX + phone.takeLast(6))
                    .build(),
                ContentProviderOperation.newInsert(ContactsContract.Data.CONTENT_URI)
                    .withValueBackReference(ContactsContract.Data.RAW_CONTACT_ID, 0)
                    .withValue(ContactsContract.Data.MIMETYPE, Phone.CONTENT_ITEM_TYPE)
                    .withValue(Phone.NUMBER, "+$phone")
                    .withValue(Phone.TYPE, Phone.TYPE_MOBILE)
                    .build(),
            )
            val res = ctx.contentResolver.applyBatch(ContactsContract.AUTHORITY, ops)
            val id = res.firstOrNull()?.uri?.let { ContentUris.parseId(it) } ?: return false
            val o = load(ctx)
            o.put(id.toString(), System.currentTimeMillis())
            save(ctx, o)
            true
        }.getOrDefault(false)
    }

    /** Hapus kontak buatan APRO yang sudah lebih dari 24 jam (dibatasi sekali per 10 menit kecuali [force]). */
    fun cleanup(ctx: Context, force: Boolean = false) {
        val now = System.currentTimeMillis()
        if (!force && now - lastCleanup < 10 * 60 * 1000) return
        lastCleanup = now
        if (!granted(ctx)) return
        val o = load(ctx)
        val keys = o.keys().asSequence().toList()
        if (keys.isEmpty()) return
        var changed = false
        for (k in keys) {
            if (now - o.optLong(k, 0) < TTL_MS) continue
            val id = k.toLongOrNull()
            if (id != null) runCatching {
                val uri = ContentUris.withAppendedId(RawContacts.CONTENT_URI, id)
                // Pastikan baris itu masih kontak buatan APRO (nama berawalan PREFIX) sebelum dihapus.
                val ours = ctx.contentResolver.query(uri, arrayOf(RawContacts.DISPLAY_NAME_PRIMARY), null, null, null)
                    ?.use { c -> c.moveToFirst() && (c.getString(0) ?: "").startsWith(PREFIX) } ?: false
                if (ours) {
                    ctx.contentResolver.delete(
                        uri.buildUpon().appendQueryParameter(ContactsContract.CALLER_IS_SYNCADAPTER, "true").build(), null, null,
                    )
                }
            }
            o.remove(k)
            changed = true
        }
        if (changed) save(ctx, o)
    }
}
