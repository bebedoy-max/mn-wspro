package com.mnwspro.manual

import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeInfo

/** Tingkat centang pesan di WhatsApp. */
enum class Tick(val rank: Int, val apiStatus: String?) {
    PENDING(0, null),   // ikon jam: belum keluar dari HP
    SENT(1, "sent"),    // centang 1
    DELIVERED(2, "delivered"), // centang 2
    READ(3, "read"),    // centang 2 biru
}

/**
 * Membaca dan menekan elemen layar WhatsApp lewat pohon aksesibilitas.
 * ID elemen WhatsApp bisa berubah antar versi, jadi setiap pencarian punya cadangan
 * berdasarkan deskripsi teks (beberapa bahasa).
 */
class WaScreen(private val pkg: String) {

    fun findSendButton(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        byId(root, "send").firstOrNull { it.isVisibleToUser }?.let { return it }
        // Tombol kirim di layar pilih/pratinjau gambar (galeri) WhatsApp UI baru.
        byId(root, "send_media_btn").firstOrNull { it.isVisibleToUser }?.let { return it }
        return findFirst(root) { n ->
            val d = n.contentDescription?.toString()?.trim()?.lowercase() ?: return@findFirst false
            n.isVisibleToUser && (d in SEND_WORDS || SEND_WORDS.any { d.startsWith("$it ") && d.endsWith(" media") })
        }
    }

    /** Kolom ketik pesan di layar chat (tanda chat sudah terbuka). */
    fun findEntry(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        byId(root, "entry").firstOrNull { it.isVisibleToUser }?.let { return it }
        // Cadangan: kolom ketik lain, tapi bukan kolom cari di daftar chat (mis. "Tanya Meta AI atau cari"),
        // yang tampil sesaat sebelum chat terbuka dan membuat chat dikira sudah terbuka.
        return findFirst(root) { n ->
            n.className?.toString() == "android.widget.EditText" && n.isVisibleToUser && !isSearchField(n)
        }
    }

    private fun isSearchField(n: AccessibilityNodeInfo): Boolean {
        if (n.viewIdResourceName?.lowercase()?.contains("search") == true) return true
        val label = listOfNotNull(n.hintText?.toString(), n.contentDescription?.toString(), n.text?.toString())
            .joinToString(" ").lowercase()
        return SEARCH_WORDS.any { label.contains(it) }
    }

    /** Layar pilih penerima "Send to..." (muncul bila WhatsApp mengabaikan nomor tujuan). */
    fun isContactPicker(root: AccessibilityNodeInfo): Boolean {
        // UI baru WhatsApp: layar "Kirim ke..." memakai id contactpicker_row_*.
        if (byId(root, "contactpicker_row_container").any { it.isVisibleToUser } ||
            byId(root, "contactpicker_row_name").any { it.isVisibleToUser }
        ) return true
        return findFirst(root) { n ->
            val t = n.text?.toString()?.trim()?.lowercase() ?: return@findFirst false
            t.length <= 20 && PICKER_WORDS.any { t.startsWith(it) }
        } != null
    }

    /** Tombol/ikon cari di layar "Kirim ke...". */
    fun findPickerSearch(root: AccessibilityNodeInfo): AccessibilityNodeInfo? =
        byId(root, "menuitem_search").firstOrNull { it.isVisibleToUser }
            ?: findFirst(root) { n ->
                val d = n.contentDescription?.toString()?.let(::menuText) ?: ""
                n.isVisibleToUser && SEARCH_WORDS.any { d == it }
            }

    /** Kolom ketik pencarian (setelah ikon cari ditekan). */
    fun findPickerInput(root: AccessibilityNodeInfo): AccessibilityNodeInfo? =
        findFirst(root) { n -> n.isEditable && n.isVisibleToUser }

    /**
     * Baris di layar "Kirim ke..." yang nomornya cocok dengan [tailDigits] (ekor digit nomor target).
     * Melewati "Status saya", "(Anda)"/"diri sendiri". Mengembalikan baris yang bisa diklik.
     */
    fun findPickerRow(root: AccessibilityNodeInfo, tailDigits: String): AccessibilityNodeInfo? {
        if (tailDigits.length < 6) return null
        val name = findFirst(root) { n ->
            if ((n.viewIdResourceName ?: "").substringAfterLast('/') != "contactpicker_row_name" || !n.isVisibleToUser) return@findFirst false
            val t = n.text?.toString() ?: return@findFirst false
            val low = t.lowercase()
            if (low.contains("(anda)") || low.contains("(you)") || low.contains("diri sendiri") ||
                low.contains("status saya") || low.contains("my status")
            ) return@findFirst false
            t.filter { it.isDigit() }.contains(tailDigits)
        } ?: return null
        var p: AccessibilityNodeInfo? = name
        var depth = 0
        while (p != null && depth < 6) { if (p.isClickable && p.isEnabled) return p; p = p.parent; depth++ }
        return name
    }

    /**
     * Chat ke nomor sendiri: WhatsApp menandainya "(Anda)" / "(You)" / "Kirim pesan ke diri sendiri".
     * Label itu bisa dipalsukan dengan menyimpan kontak bernama mis. "Budi (Anda)", jadi chat juga harus
     * tanpa tombol telepon / video call: chat ke diri sendiri tidak punya tombol panggilan, chat kontak punya.
     */
    fun isSelfChat(root: AccessibilityNodeInfo): Boolean {
        val label = findFirst(root) { n ->
            val t = listOfNotNull(n.text?.toString(), n.contentDescription?.toString()).joinToString(" ").lowercase()
            t.length <= 80 && SELF_WORDS.any { t.contains(it) }
        } != null
        return label && !hasCallButton(root)
    }

    /** Tombol telepon / video call di bilah atas chat. */
    fun hasCallButton(root: AccessibilityNodeInfo): Boolean {
        if (CALL_IDS.any { id -> byId(root, id).any { it.isVisibleToUser } }) return true
        val screen = Rect().also { root.getBoundsInScreen(it) }
        val topLimit = screen.top + (screen.height() * 0.22f).toInt()
        val r = Rect()
        return findFirst(root) { n ->
            val d = n.contentDescription?.toString()?.trim()?.lowercase() ?: return@findFirst false
            // Tombol ikon saja: tanpa teks, deskripsi pendek, bukan judul chat / foto profil (nama bisa berisi "call").
            if (d.isEmpty() || d.length > 30 || !n.isVisibleToUser || !n.text.isNullOrBlank()) return@findFirst false
            if (SELF_WORDS.any { d.contains(it) }) return@findFirst false
            n.getBoundsInScreen(r)
            if (r.bottom > topLimit) return@findFirst false
            val tokens = d.split(' ', '-', ',', '.').filter { it.isNotEmpty() }
            CALL_WORDS.any { w -> if (w.contains(' ') || w.any { it.code > 0x2FF }) d.contains(w) else tokens.contains(w) }
        } != null
    }

    /** Layar/dialog WhatsApp yang menandakan akun dibatasi, diblokir, atau keluar. */
    fun findBlockedText(root: AccessibilityNodeInfo): String? {
        var found: String? = null
        walk(root) { n ->
            val t = n.text?.toString() ?: return@walk true
            val low = t.lowercase()
            if (low.length <= 300 && BLOCKED_WORDS.any { low.contains(it) }) {
                found = t
                false
            } else {
                true
            }
        }
        return found
    }

    /**
     * Dialog tentang akun WhatsApp di HP ini sendiri, mis. "Nomor telepon Anda tidak terdaftar di WhatsApp
     * Messenger. Anda bisa membuka tautan dengan aplikasi WhatsApp Business." (aplikasi yang dipilih salah).
     */
    fun findSelfIssueText(root: AccessibilityNodeInfo): String? {
        var found: String? = null
        walk(root) { n ->
            val t = n.text?.toString() ?: return@walk true
            if (SELF_ISSUE_WORDS.any { t.lowercase().contains(it) }) { found = t; false } else true
        }
        return found
    }

    /** Pesan galat WhatsApp: nomor tujuan tidak valid / tidak terdaftar. */
    fun findInvalidNumberText(root: AccessibilityNodeInfo): String? {
        var found: String? = null
        walk(root) { n ->
            val t = n.text?.toString() ?: return@walk true
            val low = t.lowercase()
            if (SELF_ISSUE_WORDS.none { low.contains(it) } && INVALID_WORDS.any { low.contains(it) }) {
                found = t
                false
            } else {
                true
            }
        }
        return found
    }

    /**
     * Pop up informasi WhatsApp di atas chat (mis. "Pesan sementara dinyalakan di chat ini", info akun bisnis):
     * tekan tombol tanda mengerti ("Oke" / "OK" / "Mengerti"). Hanya pop up yang dikenal, agar tidak menekan
     * tombol lain sembarangan. Mengembalikan true bila ada yang ditekan.
     */
    fun dismissInfoPopup(root: AccessibilityNodeInfo): Boolean {
        val isInfo = findFirst(root) { n ->
            val t = n.text?.toString()?.lowercase() ?: return@findFirst false
            t.length <= 200 && INFO_POPUP_WORDS.any { t.contains(it) }
        } != null
        if (!isInfo) return false
        // Di jendela chat sendiri, kata "Oke" bisa berupa isi pesan: hanya tombol sungguhan yang ditekan.
        val inChat = findEntry(root) != null
        val ack = findFirst(root) { n ->
            val t = (n.text ?: n.contentDescription)?.toString()?.trim()?.lowercase() ?: return@findFirst false
            t in ACK_WORDS && n.isVisibleToUser && (!inChat || n.className?.toString()?.contains("Button") == true)
        } ?: return false
        return click(ack)
    }

    /** Pop up "Do you trust this person?" (nomor belum tersimpan): ada di layar? */
    fun hasTrustPopup(root: AccessibilityNodeInfo): Boolean = findFirst(root) { n ->
        val t = (n.text ?: n.contentDescription)?.toString()?.lowercase() ?: return@findFirst false
        t.length <= 160 && TRUST_WORDS.any { t.contains(it) }
    } != null

    /** Tombol "Continue to chat" pada pop up kepercayaan WhatsApp (null bila pop up tidak ada). */
    fun findTrustContinue(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        if (!hasTrustPopup(root)) return null
        return findFirst(root) { n ->
            val t = (n.text ?: n.contentDescription)?.toString()?.trim()?.lowercase() ?: return@findFirst false
            t.length <= 40 && CONTINUE_WORDS.any { t == it || t.startsWith(it) }
        }
    }

    /**
     * Bottom sheet promosi WhatsApp (mis. "tautkan profil Bisnis ke Facebook") yang menghalangi navigasi:
     * ada gagang (#wds_bottom_sheet_handle_view) + tombol sekunder "Nanti" / "Not now" (#secondary_button).
     * Mengembalikan tombol sekunder untuk ditutup. Bukan layar izin (ditangani terpisah).
     */
    fun findPromoDismiss(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        if (byId(root, "wds_bottom_sheet_handle_view").none { it.isVisibleToUser }) return null
        if (byId(root, "permission_message").any { it.isVisibleToUser }) return null
        return byId(root, "secondary_button").firstOrNull { it.isVisibleToUser && it.isEnabled }
    }

    fun dismissDialog(root: AccessibilityNodeInfo) {
        val ok = root.findAccessibilityNodeInfosByViewId("android:id/button1").firstOrNull()
            ?: findFirst(root) { n ->
                val t = n.text?.toString()?.trim()?.lowercase()
                t != null && t in OK_WORDS
            }
        ok?.let { click(it) }
    }

    /** Status centang dari pesan keluar paling bawah (pesan yang baru dikirim). */
    fun lastOutgoingTick(root: AccessibilityNodeInfo): Tick? {
        val candidates = byId(root, "status").toMutableList()
        if (candidates.isEmpty()) {
            walk(root) { n ->
                if (tickFromDescription(n.contentDescription?.toString()) != null) candidates.add(n)
                true
            }
        }
        val rect = Rect()
        val last = candidates.maxByOrNull { n -> n.getBoundsInScreen(rect); rect.bottom } ?: return null
        return tickFromDescription(last.contentDescription?.toString())
    }

    /**
     * Daftar chat WhatsApp (layar utama): judul tiap baris (nomor / nama kontak) dan centang pesan terakhirnya
     * (null bila pesan terakhir bukan dari kita / ikon tidak terbaca). Satu layar = banyak chat sekaligus,
     * tanpa membuka chatnya satu per satu.
     */
    fun chatListRows(root: AccessibilityNodeInfo): List<Pair<String, Tick?>> {
        var titles = byId(root, "conversations_row_contact_name")
        if (titles.isEmpty()) {
            val found = ArrayList<AccessibilityNodeInfo>()
            walk(root) { n ->
                val t = n.text?.toString()?.trim()
                if (t != null && !n.isEditable && (PHONE_TITLE.matches(t) || t.startsWith(Contacts.PREFIX))) found.add(n)
                true
            }
            titles = found
        }
        if (titles.isEmpty()) return emptyList()
        val rects = titles.map { Rect().also(it::getBoundsInScreen) }
        val r = Rect()
        return titles.mapIndexedNotNull { i, title ->
            val name = title.text?.toString()?.trim() ?: return@mapIndexedNotNull null
            // Naik ke induk selama hanya berisi satu judul (baris chat ini, bukan seluruh daftar).
            var row: AccessibilityNodeInfo = title
            var p = title.parent
            var depth = 0
            while (p != null && depth < 6) {
                p.getBoundsInScreen(r)
                if (rects.count { r.contains(it) } > 1) break
                row = p
                p = p.parent
                depth++
            }
            var tick: Tick? = null
            walk(row) { n ->
                // Hanya ikon (deskripsi pendek tanpa teks): teks pratinjau pesan bisa memuat kata "enviado", dsb.
                val d = n.contentDescription?.toString()
                if (n !== row && n.text.isNullOrEmpty() && d != null && d.length <= 40) tick = tickFromDescription(d)
                tick == null
            }
            name to tick
        }
    }

    /** Gulir daftar (chat) satu layar ke bawah. False bila tidak ada daftar yang bisa digulir. */
    fun scrollList(root: AccessibilityNodeInfo): Boolean {
        val list = findFirst(root) { it.isScrollable && it.className?.toString()?.contains("Recycler") == true }
            ?: findFirst(root) { it.isScrollable } ?: return false
        return list.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)
    }

    /**
     * Pesan [message] sudah ada sebagai gelembung chat di layar (bukan di kolom ketik)? Dipakai sebelum
     * mengirim ulang, agar penerima tidak dapat pesan yang sama dua kali. Dicocokkan dengan awal pesan
     * (WhatsApp memotong pesan panjang dan menghapus tanda format *_~).
     */
    fun hasBubbleText(root: AccessibilityNodeInfo, message: String): Boolean {
        val want = normText(message).take(40)
        if (want.length < 6) return false
        return findFirst(root) { n ->
            if (n.className?.toString() == "android.widget.EditText" || n.isEditable) return@findFirst false
            val t = n.text?.toString() ?: return@findFirst false
            t.length >= 6 && normText(t).startsWith(want)
        } != null
    }

    /** Jumlah gelembung chat berisi [message] (pesan lama dengan teks sama di chat yang sama ikut terhitung). */
    fun countBubbleText(root: AccessibilityNodeInfo, message: String): Int {
        val want = normText(message).take(40)
        if (want.length < 6) return 0
        var n = 0
        walk(root) { node ->
            if (node.className?.toString() != "android.widget.EditText" && !node.isEditable) {
                val t = node.text?.toString()
                if (t != null && t.length >= 6 && normText(t).startsWith(want)) n++
            }
            true
        }
        return n
    }

    /** Kolom ketik masih berisi [message] = pesan belum terkirim (masih draft). */
    fun entryHolds(root: AccessibilityNodeInfo, message: String): Boolean {
        val e = findEntry(root) ?: return false
        if (e.isShowingHintText) return false
        val t = e.text?.toString() ?: return false
        val want = normText(message).take(20)
        return want.length >= 6 && normText(t).startsWith(want)
    }

    fun click(node: AccessibilityNodeInfo): Boolean {
        lastClickAt = android.os.SystemClock.elapsedRealtime()
        var n: AccessibilityNodeInfo? = node
        var depth = 0
        while (n != null && depth < 6) {
            if (n.isClickable && n.isEnabled) return n.performAction(AccessibilityNodeInfo.ACTION_CLICK)
            n = n.parent
            depth++
        }
        return false
    }

    // ---------------------------------------------------------------- deteksi nomor sendiri (Setelan › Profil)

    /** Tombol titik tiga (menu) di bilah atas layar utama WhatsApp. */
    fun findOverflow(root: AccessibilityNodeInfo): AccessibilityNodeInfo? =
        byId(root, "menuitem_overflow").firstOrNull() ?: findFirst(root) { n ->
            val d = n.contentDescription?.toString()?.let(::normText) ?: ""
            (d.isNotEmpty() && OVERFLOW_WORDS.any { d == it || d.startsWith(it) }) ||
                n.className?.toString()?.contains("OverflowMenuButton") == true
        }

    /** Item "Setelan" di menu titik tiga. */
    fun findSettingsItem(root: AccessibilityNodeInfo): AccessibilityNodeInfo? = findFirst(root) { n ->
        // Tanda / lencana di belakang teks (mis. "Settings ●" saat ada pemberitahuan baru) diabaikan.
        val t = n.text?.toString()?.let(::menuText) ?: ""
        val d = n.contentDescription?.toString()?.let(::menuText) ?: ""
        SETTINGS_WORDS.any { w -> t == w || d == w || d.startsWith("$w ") }
    }

    /** Baris profil di layar Setelan menurut id-nya saja (tanda masih di layar Setelan). */
    fun findProfileRowById(root: AccessibilityNodeInfo): AccessibilityNodeInfo? =
        PROFILE_IDS.firstNotNullOfOrNull { byId(root, it).firstOrNull() }

    /** Baris profil (foto + nama) paling atas di layar Setelan. */
    fun findProfileRow(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        findProfileRowById(root)?.let { return it }
        // Cadangan: baris bisa diklik paling atas yang berisi teks & cukup tinggi (>= 56dp, bukan tombol bilah atas).
        // Batas dalam dp, bukan piksel: di HP layar kecil (hdpi) baris profil hanya ~100 px.
        val minH = (56 * android.content.res.Resources.getSystem().displayMetrics.density).toInt()
        var best: AccessibilityNodeInfo? = null
        var bestTop = Int.MAX_VALUE
        val r = android.graphics.Rect()
        walk(root) { n ->
            if (n.isClickable && n.contentDescription.isNullOrBlank() && !n.isEditable) {
                n.getBoundsInScreen(r)
                if (r.height() >= minH && r.top < bestTop && hasText(n)) { best = n; bestTop = r.top }
            }
            true
        }
        return best
    }

    /**
     * me-tab WhatsApp baru (satu layar Setelan+Profil): area nama "…, switch account" (panah ˅). Diketuk untuk
     * membuka daftar akun yang memuat nomor telepon — di UI baru nomor tidak tampil di layar Setelan.
     */
    fun findMeTabNumberOpener(root: AccessibilityNodeInfo): AccessibilityNodeInfo? =
        ME_TAB_SWITCH_IDS.firstNotNullOfOrNull { byId(root, it).firstOrNull { n -> n.isVisibleToUser } }

    /** me-tab WhatsApp baru: tombol "Edit profile" (buka editor profil untuk ubah nama/foto). */
    fun findMeTabEditProfile(root: AccessibilityNodeInfo): AccessibilityNodeInfo? =
        ME_TAB_EDIT_IDS.firstNotNullOfOrNull { byId(root, it).firstOrNull { n -> n.isVisibleToUser } }

    // ---------------------------------------------------------------- ganti profil (nama & foto)

    /** Baris "Nama" di layar Profil (diketuk untuk mengubah nama). */
    fun findNameRow(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        NAME_ROW_IDS.firstNotNullOfOrNull { byId(root, it).firstOrNull { n -> n.isVisibleToUser } }?.let { return it }
        // 1) Baris berlabel "Nama" / "Edit name" (WhatsApp biasa).
        findFirst(root) { n ->
            if (n.isEditable || !n.isVisibleToUser) return@findFirst false
            val t = n.text?.toString()?.let(::menuText) ?: ""
            val d = n.contentDescription?.toString()?.let(::menuText) ?: ""
            NAME_WORDS.any { t == it } || EDIT_NAME_WORDS.any { d == it || d.startsWith("$it ") }
        }?.let { return it }
        // 2) WhatsApp Business "Edit profile": barisnya hanya menampilkan nama (mis. "Hanif Shop"), tanpa
        // label "Nama". Ambil baris bisa diklik paling atas yang teksnya mirip nama (bukan judul bagian,
        // username, nomor, atau jam buka).
        val dens = android.content.res.Resources.getSystem().displayMetrics.density
        val minH = (40 * dens).toInt()
        val maxH = (112 * dens).toInt() // lewati blok foto profil besar di atas (biasanya > 120dp)
        var best: AccessibilityNodeInfo? = null
        var bestTop = Int.MAX_VALUE
        val r = android.graphics.Rect()
        walk(root) { n ->
            if (n.isClickable && !n.isEditable && n.isVisibleToUser) {
                n.getBoundsInScreen(r)
                if (r.height() in minH..maxH && r.top < bestTop && looksLikeNameRow(n)) { best = n; bestTop = r.top }
            }
            true
        }
        return best
    }

    /** Baris yang isinya satu teks mirip nama profil (bukan judul bagian, username, nomor, atau "about"). */
    private fun looksLikeNameRow(row: AccessibilityNodeInfo): Boolean {
        val texts = ArrayList<String>()
        findFirst(row) { c -> c.text?.toString()?.takeIf { it.isNotBlank() }?.let { texts.add(it.trim()) }; false }
        val main = texts.firstOrNull { it.length in 2..26 } ?: return false
        val low = normText(main)
        if (low.contains('@') || PHONE_TITLE.matches(main)) return false
        if (NAME_SKIP_WORDS.any { low == it || low.startsWith("$it ") }) return false
        // Harus mengandung huruf (nama), bukan sekadar simbol / "open 24 hours".
        if (main.none { it.isLetter() } || low.contains("open ") || low.contains("buka ")) return false
        return true
    }

    /** Kolom ketik nama (layar / lembar "Nama" setelah baris Nama diketuk). */
    fun findNameEdit(root: AccessibilityNodeInfo): AccessibilityNodeInfo? = findFirst(root) { n ->
        n.isEditable && n.isVisibleToUser && !isSearchField(n)
    }

    /** Tombol Simpan pada layar / lembar ubah nama. */
    fun findSaveButton(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        SAVE_IDS.firstNotNullOfOrNull { byId(root, it).firstOrNull { n -> n.isVisibleToUser && n.isEnabled } }?.let { return it }
        return findFirst(root) { n ->
            if (n.isEditable || !n.isVisibleToUser) return@findFirst false
            val t = n.text?.toString()?.let(::menuText) ?: ""
            val d = n.contentDescription?.toString()?.let(::menuText) ?: ""
            SAVE_WORDS.any { t == it || d == it } || DONE_WORDS.any { t == it || d == it }
        }
    }

    /** Tombol Selesai di layar potong foto profil. */
    fun findCropDone(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        CROP_DONE_IDS.firstNotNullOfOrNull { byId(root, it).firstOrNull { n -> n.isVisibleToUser } }?.let { return it }
        return findFirst(root) { n ->
            if (n.isEditable || !n.isVisibleToUser) return@findFirst false
            val t = n.text?.toString()?.let(::menuText) ?: ""
            val d = n.contentDescription?.toString()?.let(::menuText) ?: ""
            DONE_WORDS.any { t == it || d == it }
        }
    }

    /** Pilihan "Foto profil" bila WhatsApp menanyakan gambar dipasang sebagai apa. */
    fun findProfilePhotoTarget(root: AccessibilityNodeInfo): AccessibilityNodeInfo? = findFirst(root) { n ->
        val t = n.text?.toString()?.let(::menuText) ?: ""
        n.isVisibleToUser && PROFILE_PHOTO_WORDS.any { t == it }
    }

    // ---------------------------------------------------------------- lampirkan gambar dari dalam chat (galeri)

    /** Tombol lampir (klip) di dalam chat. */
    fun findAttachButton(root: AccessibilityNodeInfo): AccessibilityNodeInfo? =
        byId(root, "input_attach_button").firstOrNull { it.isVisibleToUser }
            ?: findFirst(root) { n ->
                val d = n.contentDescription?.toString()?.let(::menuText) ?: ""
                n.isVisibleToUser && ATTACH_WORDS.any { d == it || d.startsWith("$it ") }
            }

    /** Pilihan "Galeri" di panel lampir (id pickfiletype_gallery_holder, atau teks "Galeri"). */
    fun findGalleryOption(root: AccessibilityNodeInfo): AccessibilityNodeInfo? =
        byId(root, "pickfiletype_gallery_holder").firstOrNull { it.isVisibleToUser }
            ?: byId(root, "pickfiletype_image_holder").firstOrNull { it.isVisibleToUser }
            ?: findFirst(root) { n ->
                val t = n.text?.toString()?.let(::menuText) ?: ""
                val d = n.contentDescription?.toString()?.let(::menuText) ?: ""
                n.isVisibleToUser && (GALLERY_WORDS.any { t == it } || GALLERY_WORDS.any { d == it })
            }

    /** Menu Lampir (panel pilih jenis) sedang terbuka: ada tombol pilih jenis file WhatsApp. */
    fun isAttachSheet(root: AccessibilityNodeInfo): Boolean =
        ATTACH_SHEET_IDS.any { id -> byId(root, id).any { it.isVisibleToUser } }

    /**
     * Thumbnail foto kita (#media_item_view) di menu Lampir / grid galeri WhatsApp UI baru. Gambar kita baru
     * saja disimpan, jadi yang paling baru = paling kiri-atas = milik kita. Lewati tombol kamera.
     */
    fun findMediaThumb(root: AccessibilityNodeInfo, name: String): AccessibilityNodeInfo? {
        var best: AccessibilityNodeInfo? = null
        var bestKey = Long.MAX_VALUE
        val r = android.graphics.Rect()
        walk(root) { n ->
            val id = (n.viewIdResourceName ?: "").substringAfterLast('/')
            if (id == "media_item_view" && n.isVisibleToUser) {
                val d = n.contentDescription?.toString()?.lowercase() ?: ""
                if (!d.contains("camera") && !d.contains("kamera")) {
                    n.getBoundsInScreen(r)
                    if (r.width() > 0 && r.height() > 0) {
                        val key = r.top.toLong() * 100000 + r.left
                        if (key < bestKey) { best = n; bestKey = key }
                    }
                }
            }
            true
        }
        if (best != null) return best
        // Cadangan (versi lama): thumbnail gambar bisa diklik paling kiri-atas, bukan ikon menu lampir/kontrol.
        val minH = (56 * android.content.res.Resources.getSystem().displayMetrics.density).toInt()
        var alt: AccessibilityNodeInfo? = null
        var altKey = Long.MAX_VALUE
        walk(root) { n ->
            if (n.isClickable && n.isVisibleToUser) {
                val id = (n.viewIdResourceName ?: "").substringAfterLast('/')
                val d = n.contentDescription?.toString()?.lowercase() ?: ""
                val isControl = id.startsWith("pickfiletype") || id.endsWith("_btn") || id.contains("attach") ||
                    id.contains("camera") || id.contains("emoji") || id.contains("voice") || id.contains("overflow") ||
                    d.contains("camera") || d.contains("kamera")
                val looksImage = id.contains("thumb") || id.contains("media") || id.contains("image") ||
                    id.contains("photo") || n.className?.toString()?.contains("Image") == true ||
                    d.contains("photo") || d.contains("foto") || d.contains("image") || d.contains("gambar")
                if (looksImage && !isControl) {
                    n.getBoundsInScreen(r)
                    if (r.height() >= minH && r.width() >= minH) {
                        val key = r.top.toLong() * 100000 + r.left
                        if (key < altKey) { alt = n; altKey = key }
                    }
                }
            }
            true
        }
        return alt
    }

    /**
     * Tombol "Izinkan" / "Allow" di dialog izin akses foto & media (dialog sistem permissioncontroller, atau
     * prompt WhatsApp). Memberi izin agar galeri bisa dipakai. Hindari "Jangan izinkan" / "Don't allow".
     */
    fun findAllowButton(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        ALLOW_IDS.firstNotNullOfOrNull { byId(root, it).firstOrNull { n -> n.isVisibleToUser && n.isEnabled } }?.let { return it }
        return findFirst(root) { n ->
            if (!n.isVisibleToUser) return@findFirst false
            val t = n.text?.toString()?.let(::menuText) ?: ""
            val d = n.contentDescription?.toString()?.let(::menuText) ?: ""
            if (DENY_WORDS.any { t == it || d == it }) return@findFirst false
            ALLOW_WORDS.any { t == it || d == it }
        }
    }

    /**
     * Layar penjelasan izin milik WhatsApp (#permission_message) dengan tombol lanjut (#submit = "Lanjut" /
     * "Continue" / "متابعة"). Tekan agar dialog izin sistem muncul. Tidak menekan bila tombolnya "Pengaturan"
     * (izin sudah pernah ditolak — blaster harus mengaktifkannya manual).
     */
    fun findWaPermissionContinue(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        if (byId(root, "permission_message").none { it.isVisibleToUser }) return null
        return byId(root, "submit").firstOrNull {
            it.isVisibleToUser && it.isEnabled && run {
                val t = it.text?.toString()?.let(::menuText) ?: ""
                t.isNotEmpty() && DENY_WORDS.none { d -> t == d }
            }
        }
    }

    /** Kolom keterangan (caption) di layar pratinjau gambar. */
    fun findCaption(root: AccessibilityNodeInfo): AccessibilityNodeInfo? =
        byId(root, "caption").firstOrNull { it.isVisibleToUser && it.isEditable }
            ?: findFirst(root) { n -> n.isEditable && n.isVisibleToUser && !isSearchField(n) }

    /** Gulir layar ke bawah sekali (mis. layar Profil di HP kecil, baris nomor di bawah). */
    fun scrollDown(root: AccessibilityNodeInfo): Boolean {
        val n = findFirst(root) { it.isScrollable } ?: return false
        return n.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)
    }

    private fun hasText(n: AccessibilityNodeInfo): Boolean = findFirst(n) { c ->
        val t = c.text?.toString()?.let(::normText) ?: ""
        t.isNotEmpty() && SETTINGS_WORDS.none { it == t }
    } != null

    /**
     * Nomor telepon yang tampil di layar Profil (mis. "+62 812-3456-7890"), hanya angka; null bila tidak ada.
     * Teks dibersihkan dari karakter format (arah teks, spasi sempit, tanda hubung khusus) yang dipakai WhatsApp di
     * sebagian bahasa / HP; nomor juga dicari di deskripsi baris (mis. "Telepon, +62 812…").
     */
    fun findOwnPhone(root: AccessibilityNodeInfo): String? {
        var out: String? = null
        walk(root) { n ->
            if (!n.isEditable) {
                phoneIn(n.text?.toString(), whole = true)?.let { out = it }
                if (out == null) phoneIn(n.contentDescription?.toString(), whole = false)?.let { out = it }
            }
            out == null
        }
        return out
    }

    private fun phoneIn(raw: String?, whole: Boolean): String? {
        if (raw.isNullOrBlank()) return null
        val t = raw.replace(FORMAT_CHARS, "").replace(SPACE_CHARS, " ").replace(DASH_CHARS, "-").replace('＋', '+').trim()
        val m = if (whole) OWN_PHONE.matchEntire(t) else OWN_PHONE_IN.find(t)
        val d = m?.value?.filter { it.isDigit() } ?: return null
        return d.takeIf { it.length in 8..15 }
    }

    private fun byId(root: AccessibilityNodeInfo, id: String): List<AccessibilityNodeInfo> =
        root.findAccessibilityNodeInfosByViewId("$pkg:id/$id") ?: emptyList()

    private fun findFirst(root: AccessibilityNodeInfo, pred: (AccessibilityNodeInfo) -> Boolean): AccessibilityNodeInfo? {
        var found: AccessibilityNodeInfo? = null
        walk(root) { n ->
            if (pred(n)) {
                found = n
                false
            } else {
                true
            }
        }
        return found
    }

    /** Telusuri pohon; berhenti saat [visit] mengembalikan false. */
    /** Ringkasan teks yang tampil di layar (untuk diagnosa saat gagal), dipotong [max] huruf. */
    fun dump(root: AccessibilityNodeInfo, max: Int = 2500): String {
        val sb = StringBuilder()
        walk(root) { n ->
            val id = n.viewIdResourceName?.substringAfter(":id/")
            val t = listOfNotNull(n.text?.toString(), n.contentDescription?.toString()).joinToString("/").replace('\n', ' ').take(60)
            if (t.isNotBlank() || (id != null && n.isClickable)) {
                if (sb.isNotEmpty()) sb.append(" | ")
                if (id != null) sb.append('#').append(id).append(' ')
                sb.append(t)
            }
            sb.length < max
        }
        return sb.toString().take(max)
    }

    private fun walk(root: AccessibilityNodeInfo, visit: (AccessibilityNodeInfo) -> Boolean) {
        val stack = ArrayDeque<AccessibilityNodeInfo>()
        stack.addLast(root)
        var seen = 0
        while (stack.isNotEmpty() && seen < 3000) {
            val n = stack.removeLast()
            seen++
            if (!visit(n)) return
            for (i in n.childCount - 1 downTo 0) n.getChild(i)?.let { stack.addLast(it) }
        }
    }

    companion object {
        /** Waktu klik terakhir oleh aplikasi ini (klik lain di WhatsApp = disentuh blaster). */
        @Volatile var lastClickAt = 0L

        /** Judul baris chat berupa nomor (mis. "+55 47 9101-4699"). */
        private val PHONE_TITLE = Regex("^\\+?[0-9][0-9 ()\\-\u00A0]{7,22}$")

        private val PROFILE_IDS = listOf("profile_info", "profile_info_name")
        // me-tab WhatsApp baru: area nama (switch account / panah ˅) membuka daftar akun berisi nomor.
        private val ME_TAB_SWITCH_IDS = listOf("me_tab_profile_info_name_area", "me_tab_profile_info_name")
        // me-tab WhatsApp baru: tombol buka editor profil.
        private val ME_TAB_EDIT_IDS = listOf("menuitem_edit_profile", "me_tab_cover_photo", "me_tab_profile_picture_container")
        private val NAME_ROW_IDS = listOf(
            "profile_settings_row_name", "profile_name_row", "name_row", "change_name",
            "business_name", "business_name_row", "business_profile_name", "edit_business_name",
        )
        // Teks baris yang BUKAN nama (judul bagian / baris lain di layar profil WA Business).
        private val NAME_SKIP_WORDS = listOf(
            "business information", "informasi bisnis", "about", "tentang", "status", "phone", "telepon", "nomor telepon",
            "username", "reserved username", "nama pengguna", "category", "kategori", "address", "alamat", "email",
            "description", "deskripsi", "business hours", "jam buka", "jam operasional", "other business", "bisnis lain",
            "settings", "setelan", "pengaturan", "edit profile", "edit profil", "ubah profil",
        )
        private val SAVE_IDS = listOf("save_button", "save_btn", "ok_btn")
        private val CROP_DONE_IDS = listOf("ok_btn", "done", "crop_done", "done_btn")
        private val NAME_WORDS = listOf(
            "name", "nama", "名字", "姓名", "名稱", "नाम", "نام", "nombre", "nome", "nom", "имя", "ad", "tên", "ชื่อ", "নাম", "الاسم",
        )
        private val EDIT_NAME_WORDS = listOf("edit name", "ubah nama", "edit nama", "编辑名字", "नाम बदलें", "نام میں ترمیم کریں")
        private val SAVE_WORDS = listOf(
            "save", "simpan", "保存", "儲存", "सेव करें", "सहेजें", "محفوظ کریں", "guardar", "salvar", "enregistrer",
            "speichern", "salva", "сохранить", "kaydet", "lưu", "บันทึก", "সেভ করুন", "حفظ",
        )
        private val DONE_WORDS = listOf(
            "done", "selesai", "完成", "हो गया", "ہو گیا", "listo", "concluído", "ok", "oke", "terminé", "fertig", "fatto",
            "готово", "bitti", "xong", "เสร็จ", "সম্পন্ন", "تم",
        )
        private val PROFILE_PHOTO_WORDS = listOf(
            "profile photo", "profile picture", "foto profil", "头像", "个人头像", "大頭貼照", "प्रोफ़ाइल फ़ोटो", "پروفائل تصویر",
            "foto del perfil", "foto do perfil", "photo de profil", "profilbild",
        )
        private val FORMAT_CHARS = Regex("\\p{Cf}")
        private val SPACE_CHARS = Regex("[\\p{Zs}\\u00A0\\u202F]")
        private val DASH_CHARS = Regex("\\p{Pd}")
        private val OWN_PHONE = Regex("^\\+\\s?[0-9][0-9 ()\\-.]{6,24}[0-9]$")
        private val OWN_PHONE_IN = Regex("\\+\\s?[0-9][0-9 ()\\-.]{6,24}[0-9]")

        private val OVERFLOW_WORDS = listOf(
            "more options", "opsi lainnya", "opsi lain", "pilihan lainnya", "lainnya", "más opciones", "mais opções",
            "更多选项", "更多選項", "अधिक विकल्प", "مزید اختیارات", "plus d'options", "weitere optionen", "altre opzioni",
            "lebih banyak opsi", "pilihan lain", "diğer seçenekler", "thêm tùy chọn", "ตัวเลือกเพิ่มเติม", "আরও বিকল্প",
            "المزيد من الخيارات", "другие параметры",
        )
        private val SETTINGS_WORDS = listOf(
            "settings", "setelan", "pengaturan", "ajustes", "configuración", "configurações", "设置", "設定",
            "सेटिंग्स", "सेटिंग", "ترتیبات", "سیٹنگز", "paramètres", "einstellungen", "impostazioni", "настройки",
            "tetapan", "ayarlar", "cài đặt", "การตั้งค่า", "সেটিংস", "الإعدادات", "設置", "instellingen", "ustawienia",
        )

        /** Teks item menu: huruf/angka saja (titik lencana, simbol, emoji dibuang), huruf kecil, spasi rapi. */
        private fun menuText(s: String) = s.lowercase().replace(Regex("[^\\p{L}\\p{M}\\p{N} ]"), " ")
            .replace(Regex("\\s+"), " ").trim()

        private fun normText(s: String) =s.lowercase().replace(Regex("[*_~`]"), "").replace(Regex("\\s+"), " ").trim()

        private val CALL_IDS = listOf("menuitem_video_call", "menuitem_voice_call", "menuitem_call", "voip_call_btn", "video_call_btn", "audio_call_btn")
        // Deskripsi tombol panggilan di bilah atas (beberapa bahasa). Kata latin tunggal dicocokkan per kata.
        private val CALL_WORDS = listOf(
            "call", "calls", "video call", "voice call", "audio call", "panggilan", "panggil", "telepon",
            "llamada", "videollamada", "chamada", "videochamada", "ligar", "chiamata", "videochiamata", "chiama",
            "appel", "appeler", "anruf", "videoanruf", "sprachanruf", "anrufen", "arama",
            "połączenie", "звонок", "видеозвонок", "аудиозвонок", "دعوة", "مكالمة", "اتصال", "تماس",
            "通话", "通話", "कॉल", "کال", "โทร", "gọi", "tawag",
        )
        private val SEARCH_WORDS = listOf("search", "cari", "meta ai", "buscar", "pesquisar", "rechercher", "suchen", "搜索", "खोज", "تلاش")
        private val SEND_WORDS = setOf("send", "kirim", "enviar", "envoyer", "senden", "भेजें")
        private val OK_WORDS = setOf("ok", "oke", "baik", "aceptar")
        private val ACK_WORDS = setOf("ok", "oke", "okay", "mengerti", "saya mengerti", "got it", "understood", "entendido", "entendi", "compris", "知道了", "好", "ठीक है", "ٹھیک ہے")
        private val TRUST_WORDS = listOf(
            "do you trust this person", "trust this person", "percaya orang ini", "mempercayai orang ini", "percaya dengan orang ini",
            "confías en esta persona", "confia nesta pessoa", "confia em esta pessoa", "faites-vous confiance à cette personne",
            "你信任此人吗", "信任此人", "信任这个人", "क्या आप इस व्यक्ति पर भरोसा करते हैं", "کیا آپ اس شخص پر بھروسہ کرتے ہیں",
        )
        private val CONTINUE_WORDS = listOf(
            "continue to chat", "continue chat", "lanjutkan ke chat", "lanjut ke chat", "lanjutkan chat", "lanjutkan ke obrolan",
            "continuar al chat", "continuar a la conversación", "continuar para a conversa", "continuar para o chat", "continuer vers la discussion",
            "继续聊天", "继续前往聊天", "चैट जारी रखें", "चैट पर जारी रखें", "چیٹ جاری رکھیں",
        )
        private val INFO_POPUP_WORDS = listOf(
            "pesan sementara", "disappearing messages", "mensajes temporales", "mensagens temporárias", "messages éphémères",
            "消失的消息", "限时消息", "गायब होने वाले मैसेज", "غائب ہونے والے پیغامات",
            "this business", "bisnis ini", "akun bisnis", "business account", "official business",
            "dikelola oleh", "managed by", "uses a secure service", "menggunakan layanan aman",
        )
        private val SELF_ISSUE_WORDS = listOf(
            "nomor telepon anda", "your phone number", "aplikasi whatsapp business", "with whatsapp business",
            "whatsapp business app", "tu número de teléfono", "seu número de telefone",
        )
        private val PICKER_WORDS = listOf("send to", "kirim ke", "enviar a", "envoyer à")
        private val ATTACH_WORDS = listOf(
            "attach", "lampirkan", "lampir", "adjuntar", "anexar", "joindre", "anhängen", "allega",
            "прикрепить", "ekle", "đính kèm", "แนบ", "添付", "附加", "संलग्न", "منسلک", "إرفاق", "lampiran",
        )
        // Id tombol pilih jenis file di menu Lampir WhatsApp (tanda menu lampir sedang terbuka).
        private val ATTACH_SHEET_IDS = listOf(
            "pickfiletype_gallery_holder", "pickfiletype_document_holder", "pickfiletype_camera_holder",
            "pickfiletype_contact_holder", "pickfiletype_location_holder", "pickfiletype_product_holder",
            "pickfiletype_quick_reply_holder", "pickfiletype_order_holder", "pickfiletype_image_holder",
        )
        // Tombol beri izin di dialog izin foto/media. "Izinkan semua" / "Allow all" diutamakan lewat ID.
        private val ALLOW_IDS = listOf("permission_allow_button", "permission_allow_all_button", "button_allow", "allow_button")
        private val ALLOW_WORDS = listOf(
            "izinkan", "allow", "izinkan semua", "allow all", "izinkan akses", "allow access",
            "beri izin", "mengizinkan", "permitir", "autoriser", "zulassen", "разрешить", "izinkan aplikasi",
        )
        private val DENY_WORDS = listOf(
            "jangan izinkan", "don't allow", "dont allow", "tolak", "deny", "nanti", "not now", "batal", "cancel",
            "pilih foto dan video", "select photos and videos", "pengaturan", "settings",
        )
        private val GALLERY_WORDS = listOf(
            "gallery", "galeri", "galería", "galeria", "galerie", "photos", "photo", "foto", "fotos",
            "媒体", "图库", "相册", "相簿", "गैलरी", "फ़ोटो", "گیلری", "معرض", "thư viện", "คลัง", "갤러리", "галерея",
        )
        private val SELF_WORDS = listOf(
            "(you)", "(anda)", "(kamu)", "message yourself", "kirim pesan ke diri sendiri", "pesan ke diri sendiri",
            "(tú)", "(você)", "(vous)", "(du)", "(tu)", "(ikaw)", "(bạn)", "(คุณ)", "(आप)", "(أنت)", "(вы)", "(ты)",
            "(你)", "(您)", "(あなた)", "(나)", "(sen)", "(siz)", "(jij)", "(ty)",
            "envie uma mensagem para você mesmo", "envíate un mensaje", "envoyez-vous un message", "hantar mesej kepada diri sendiri",
        )
        private val BLOCKED_WORDS = listOf(
            "banned", "is banned", "account is restricted", "account restricted", "is restricted",
            "not allowed to use whatsapp", "no longer able to use whatsapp", "can't send messages",
            "diblokir dari whatsapp", "akun anda diblokir", "akun anda dibatasi", "akun dibatasi", "dibatasi sementara",
            "tidak diizinkan menggunakan whatsapp", "tidak dapat lagi menggunakan whatsapp", "tidak dapat mengirim pesan",
            "verify your phone number", "verifikasi nomor telepon", "agree and continue", "setuju dan lanjutkan",
        )
        private val INVALID_WORDS = listOf(
            "invalid", "tidak valid", "isn't on whatsapp", "is not on whatsapp", "not on whatsapp",
            "tidak ada di whatsapp", "tidak terdaftar di whatsapp", "tidak menggunakan whatsapp",
            "no está en whatsapp", "no es válido",
            "bukan nomor telepon yang valid", "not a valid phone number", "isn't a valid phone number",
            "is not a valid phone number", "no es un número de teléfono válido", "não é um número de telefone válido",
        )

        // Label centang mengikuti bahasa WhatsApp di HP blaster. Urutan penting: "dibaca" dulu, lalu "sampai", "terkirim".
        // Kata tunggal latin dicocokkan per kata; frasa / huruf non-latin dicocokkan sebagai bagian teks.
        private val READ_WORDS = listOf(
            "read", "dibaca", "leído", "leido", "lida", "lido", "letto", "letta", "lu", "gelesen", "gelezen", "okundu",
            "odczytano", "nabasa", "прочитано", "прочитане", "已读", "已讀", "đã xem", "อ่านแล้ว", "पढ़ा", "پڑھ لیا",
            "تمت القراءة", "مقروءة", "خوانده شد",
        )
        private val DELIVERED_WORDS = listOf(
            "delivered", "diterima", "entregado", "entregue", "consegnato", "consegnata", "distribué", "distribue",
            "zugestellt", "afgeleverd", "iletildi", "dostarczono", "naihatid", "доставлено", "доставлене", "已送达", "已送達",
            "đã nhận", "ส่งถึงแล้ว", "डिलीवर", "ڈیلیور", "تم التسليم", "تحویل داده شد",
        )
        private val SENT_WORDS = listOf(
            "sent", "terkirim", "dihantar", "enviado", "enviada", "inviato", "inviata", "envoyé", "envoye", "gesendet",
            "verzonden", "gönderildi", "wysłano", "naipadala", "отправлено", "надіслано", "已发送", "已傳送", "已發送",
            "đã gửi", "ส่งแล้ว", "भेजा", "بھیج دیا", "تم الإرسال", "ارسال شد",
        )
        private val PENDING_WORDS = listOf(
            "pending", "tertunda", "menunggu", "pendiente", "pendente", "en attente", "in attesa", "ausstehend",
            "beklemede", "oczekuje", "ожидание", "等待中", "đang chờ", "รอส่ง", "قيد الانتظار",
        )

        fun tickFromDescription(desc: String?): Tick? {
            val d = desc?.trim()?.lowercase() ?: return null
            if (d.isEmpty()) return null
            val tokens = d.split(' ', ',', '.', ':', ';', '·', '(', ')', '\n').filter { it.isNotEmpty() }
            fun has(words: List<String>) = words.any { w ->
                if (w.contains(' ') || w.any { it.code > 0x2FF }) d.contains(w) else d == w || tokens.contains(w)
            }
            return when {
                has(READ_WORDS) -> Tick.READ
                has(DELIVERED_WORDS) -> Tick.DELIVERED
                has(SENT_WORDS) -> Tick.SENT
                has(PENDING_WORDS) -> Tick.PENDING
                else -> null
            }
        }
    }
}
