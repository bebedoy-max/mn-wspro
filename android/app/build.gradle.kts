import java.util.Base64

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Push instan (Firebase Cloud Messaging): aktif bila app/google-services.json (Firebase Console, paket
// com.mnwspro.manual) ada. Tanpa file itu APK tetap jalan dan notifikasi memakai cek berkala.
if (file("google-services.json").exists()) apply(plugin = "com.google.gms.google-services")

val serverUrl = (project.findProperty("SERVER_URL") as String?)?.trimEnd('/') ?: "https://apro.fly"

// Nomor build naik otomatis di GitHub Actions (100 + nomor run) agar setiap APK baru selalu
// "lebih baru" dan bisa dipasang sebagai update. Build lokal memakai angka di bawah.
val buildNumber = System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull()?.plus(100) ?: 5

// Kunci tanda tangan TETAP (dari GitHub Secrets) -> update bisa dipasang tanpa uninstall.
// MNW_KEYSTORE_B64 = isi file .jks dalam base64, MNW_KEYSTORE_PASSWORD, MNW_KEY_ALIAS, MNW_KEY_PASSWORD.
val releaseKeystore: File? = System.getenv("MNW_KEYSTORE_B64")?.takeIf { it.isNotBlank() }?.let { b64 ->
    layout.buildDirectory.file("release.jks").get().asFile.apply {
        parentFile.mkdirs()
        writeBytes(Base64.getMimeDecoder().decode(b64))
    }
}

android {
    namespace = "com.mnwspro.manual"
    // Terjemahan hanya untuk teks yang tampil di luar halaman (Setelan HP & notifikasi).
    lint { disable += "MissingTranslation" }
    compileSdk = 35

    defaultConfig {
        applicationId = "com.mnwspro.manual"
        minSdk = 26
        targetSdk = 35
        versionCode = buildNumber
        versionName = "1.15.11"
        buildConfigField("String", "DEFAULT_SERVER_URL", "\"$serverUrl\"")
    }

    buildFeatures {
        buildConfig = true
        viewBinding = true
    }

    signingConfigs {
        if (releaseKeystore != null) {
            create("release") {
                storeFile = releaseKeystore
                storePassword = System.getenv("MNW_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("MNW_KEY_ALIAS")?.ifBlank { null } ?: "mnwspro"
                keyPassword = System.getenv("MNW_KEY_PASSWORD")?.ifBlank { null } ?: System.getenv("MNW_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            // APK yang dibagikan (CI) wajib kunci release; kunci debug hanya untuk build lokal.
            if (releaseKeystore == null && System.getenv("CI") == "true") {
                throw GradleException("Kunci release (MNW_KEYSTORE_B64) wajib untuk build release di CI")
            }
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
            // R8: kode dirapikan & diperkecil (tanpa packer / obfuscator pihak ketiga).
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }

    // Font & ikon WS Pro dibuat dari app/b64/*.b64 saat build (berkas biner tidak disimpan di git
    // karena sinkronisasi Git ke hosting sendiri bisa merusaknya).
    sourceSets["main"].res.srcDir(layout.buildDirectory.dir("generated/b64-res"))
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/b64-assets"))
}

// app/b64/<folder-res>/<nama>.<ext>.b64 -> build/generated/b64-res/<folder-res>/<nama>.<ext>
val b64Src = file("b64")
val b64Out = layout.buildDirectory.dir("generated/b64-res")
val generateB64Resources = tasks.register("generateB64Resources") {
    inputs.dir(b64Src)
    outputs.dir(b64Out)
    doLast {
        val out = b64Out.get().asFile
        out.deleteRecursively()
        b64Src.listFiles()?.filter { it.isDirectory }?.forEach { dir ->
            dir.listFiles()?.filter { it.name.endsWith(".b64") }?.forEach { f ->
                val target = File(File(out, dir.name), f.name.removeSuffix(".b64"))
                target.parentFile.mkdirs()
                target.writeBytes(Base64.getDecoder().decode(f.readText().replace(Regex("\\s"), "")))
            }
        }
    }
}
// Berkas biner penutup layar blast (assets/cover): app/b64-assets/<path>.b64 + font aplikasi.
val b64AssetsSrc = file("b64-assets")
val b64AssetsOut = layout.buildDirectory.dir("generated/b64-assets")
val generateB64Assets = tasks.register("generateB64Assets") {
    inputs.dir(b64AssetsSrc)
    inputs.dir(file("b64/font"))
    outputs.dir(b64AssetsOut)
    doLast {
        val out = b64AssetsOut.get().asFile
        out.deleteRecursively()
        fun decode(src: File, target: File) {
            target.parentFile.mkdirs()
            target.writeBytes(Base64.getDecoder().decode(src.readText().replace(Regex("\\s"), "")))
        }
        b64AssetsSrc.walkTopDown().filter { it.isFile && it.name.endsWith(".b64") }.forEach { f ->
            decode(f, File(out, f.relativeTo(b64AssetsSrc).path.removeSuffix(".b64")))
        }
        decode(file("b64/font/louis_george_cafe.ttf.b64"), File(out, "cover/lgc.ttf"))
        decode(file("b64/font/louis_george_cafe_bold.ttf.b64"), File(out, "cover/lgc-bold.ttf"))
    }
}
tasks.named("preBuild").configure { dependsOn(generateB64Resources, generateB64Assets) }

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.biometric:biometric:1.1.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.4")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
    implementation("androidx.work:work-runtime-ktx:2.9.1")
    implementation(platform("com.google.firebase:firebase-bom:33.1.2"))
    implementation("com.google.firebase:firebase-messaging")
}
