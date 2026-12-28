package com.mnwspro.manual

import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File

/**
 * Simpan gambar kampanye ke galeri HP (folder khusus "Pictures/APRO BC") agar bisa dilampirkan dari dalam
 * chat WhatsApp (menu Lampir -> Galeri), bukan lewat layar "Kirim ke..." yang tidak menemukan nomor asing.
 * Folder dikosongkan dulu supaya isinya hanya gambar saat ini, dan namanya unik agar mudah dicocokkan.
 */
object Media {
    const val DIR = "APRO BC"

    /** Tulis [src] ke galeri sebagai JPEG. Mengembalikan nama file (mis. "apro-123.jpg"), atau melempar error. */
    fun saveToGallery(ctx: Context, src: File): String {
        val name = "apro-${System.currentTimeMillis()}.jpg"
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            saveQ(ctx, src, name)
        } else {
            saveLegacy(ctx, src, name)
        }
    }

    /** Android 10+ (scoped storage): tanpa izin penyimpanan. Jalur yang sudah terpakai & berjalan. */
    private fun saveQ(ctx: Context, src: File, name: String): String {
        val resolver = ctx.contentResolver
        val collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        runCatching {
            resolver.delete(collection, "${MediaStore.Images.Media.RELATIVE_PATH} like ?", arrayOf("%Pictures/$DIR%"))
        }
        val now = System.currentTimeMillis()
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, name)
            put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
            put(MediaStore.Images.Media.DATE_ADDED, now / 1000)
            put(MediaStore.Images.Media.DATE_MODIFIED, now / 1000)
            put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/$DIR")
            put(MediaStore.Images.Media.IS_PENDING, 1)
        }
        val uri = resolver.insert(collection, values) ?: error("insert galeri gagal")
        resolver.openOutputStream(uri)?.use { out -> src.inputStream().use { it.copyTo(out) } } ?: error("tulis galeri gagal")
        values.clear()
        values.put(MediaStore.Images.Media.IS_PENDING, 0)
        resolver.update(uri, values, null, null)
        return name
    }

    /**
     * Android 9 ke bawah (HP lama): tulis file ke penyimpanan publik lalu daftarkan ke galeri. Butuh izin
     * penyimpanan (WRITE_EXTERNAL_STORAGE). Hanya dipakai di SDK < 29, jadi tidak mengubah perilaku HP baru.
     */
    private fun saveLegacy(ctx: Context, src: File, name: String): String {
        val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), DIR)
        if (!dir.exists() && !dir.mkdirs()) error("folder galeri tak bisa dibuat (izin penyimpanan?)")
        // Bersihkan gambar APRO lama agar folder hanya berisi gambar sekarang.
        dir.listFiles()?.forEach { if (it.name.startsWith("apro-")) it.delete() }
        val out = File(dir, name)
        src.inputStream().use { input -> out.outputStream().use { input.copyTo(it) } }
        // Daftarkan ke galeri agar muncul di WhatsApp. Catat juga ke MediaStore agar tampil paling baru.
        runCatching {
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, name)
                put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                @Suppress("DEPRECATION")
                put(MediaStore.Images.Media.DATA, out.absolutePath)
                put(MediaStore.Images.Media.DATE_ADDED, System.currentTimeMillis() / 1000)
            }
            ctx.contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
        }
        runCatching { MediaScannerConnection.scanFile(ctx, arrayOf(out.absolutePath), arrayOf("image/jpeg"), null) }
        return name
    }
}
