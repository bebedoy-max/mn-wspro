import java.util.Base64

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val serverUrl = (project.findProperty("SERVER_URL") as String?)?.trimEnd('/') ?: "http://10.0.2.2:3000"

android {
    namespace = "com.mnwspro.manual"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.mnwspro.manual"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"
        buildConfigField("String", "DEFAULT_SERVER_URL", "\"$serverUrl\"")
    }

    buildFeatures {
        buildConfig = true
        viewBinding = true
    }

    buildTypes {
        release {
            isMinifyEnabled = false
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
tasks.named("preBuild").configure { dependsOn(generateB64Resources) }

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.4")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
}
