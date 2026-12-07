# Aturan R8 APRO BC: hanya kode milik aplikasi yang diakses lewat nama (refleksi / WebView / manifest).

# Jembatan JavaScript untuk WebView (window.WSProNative): nama metode dipanggil dari JS.
-keepattributes JavascriptInterface,*Annotation*,SourceFile,LineNumberTable
-keepclassmembers class com.mnwspro.manual.WebBridge {
    @android.webkit.JavascriptInterface <methods>;
}

# Layanan aksesibilitas & komponen yang dirujuk dari AndroidManifest.
-keep class com.mnwspro.manual.BlastAccessibilityService { *; }
-keep class com.mnwspro.manual.MainActivity { *; }

# WorkManager membuat Worker lewat refleksi (cek update berkala).
-keep class * extends androidx.work.ListenableWorker { <init>(android.content.Context, androidx.work.WorkerParameters); }

# Jembatan penutup layar blast (window.AproCover.stop()).
-keepclassmembers class com.mnwspro.manual.BlastCover$Bridge {
    @android.webkit.JavascriptInterface <methods>;
}
