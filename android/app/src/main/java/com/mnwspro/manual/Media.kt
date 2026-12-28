package com.mnwspro.manual

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.provider.MediaStore
import java.io.File

/**
 * Simpan gambar kampanye ke galeri HP (folder khusus "Pictures/APRO BC") agar bisa dilampirkan dari dalam
 * chat WhatsApp (menu Lampir -> Galeri), bukan lewat layar "Kirim ke..." yang tidak menemukan nomor asing.
 * Folder dikosongkan dulu supaya isinya hanya gambar saat ini, dan namanya unik agar mudah dicocokkan.
 */
object Media {
    const val DIR = "APRO BC"

    /** Tulis [src] ke galeri sebagai JPEG. Mengembalikan nama file (mis. "apro-123.jpg") atau null bila gagal. */
    fun saveToGallery(ctx: Context, src: File): String? {
        return try {
            val resolver = ctx.contentResolver
            val collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            // Hapus gambar APRO lama agar folder hanya berisi satu gambar (yang sekarang).
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    resolver.delete(
                        collection,
                        "${MediaStore.Images.Media.RELATIVE_PATH} like ?",
                        arrayOf("%Pictures/$DIR%"),
                    )
                }
            }
            val name = "apro-${System.currentTimeMillis()}.jpg"
            val now = System.currentTimeMillis()
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, name)
                put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                put(MediaStore.Images.Media.DATE_ADDED, now / 1000)
                put(MediaStore.Images.Media.DATE_MODIFIED, now / 1000)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/$DIR")
                    put(MediaStore.Images.Media.IS_PENDING, 1)
                }
            }
            val uri = resolver.insert(collection, values) ?: return null
            resolver.openOutputStream(uri)?.use { out -> src.inputStream().use { it.copyTo(out) } } ?: return null
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                values.clear()
                values.put(MediaStore.Images.Media.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
            }
            name
        } catch (e: Throwable) {
            null
        }
    }
}
