import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.google.dagger.hilt.android")
    id("com.google.devtools.ksp")
    kotlin("plugin.serialization")
    id("com.google.gms.google-services")
}

// Load keystore.properties if present (gitignored, for local builds)
val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = Properties()
if (keystorePropsFile.exists()) {
    keystorePropsFile.inputStream().use { keystoreProps.load(it) }
}

android {
    namespace = "org.auibar.aris.mobile"
    compileSdk = 35

    defaultConfig {
        applicationId = "org.auibar.aris"
        minSdk = 26
        targetSdk = 35
        versionCode = 14
        versionName = "1.7.1"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables { useSupportLibrary = true }

        // Room schema export for migration testing
        ksp {
            arg("room.schemaLocation", "$projectDir/schemas")
            arg("room.incremental", "true")
        }

        buildConfigField("String", "API_BASE_URL_PROD", "\"https://au-aris.org\"")
        buildConfigField("String", "API_BASE_URL_OFFICE", "\"https://10.202.101.183\"")
        buildConfigField("String", "API_BASE_URL_STG", "\"https://test.au-aris.org\"")
        // Server the app talks to until the user picks another one in Settings:
        // ./gradlew assembleRelease -ParisDefaultEnv=STAGING builds the test (staging) APK
        val defaultEnv = (project.findProperty("arisDefaultEnv") as String?)?.uppercase() ?: "PRODUCTION"
        require(defaultEnv in listOf("PRODUCTION", "STAGING")) { "arisDefaultEnv must be PRODUCTION or STAGING" }
        buildConfigField("String", "DEFAULT_SERVER_ENV", "\"$defaultEnv\"")
    }

    signingConfigs {
        create("release") {
            // Priority: env vars > keystore.properties > placeholder
            storeFile = file(
                System.getenv("ARIS_KEYSTORE_FILE")
                    ?: keystoreProps.getProperty("storeFile", "release-keystore.jks")
            )
            storePassword = System.getenv("ARIS_KEYSTORE_PASSWORD")
                ?: keystoreProps.getProperty("storePassword", "placeholder")
            keyAlias = System.getenv("ARIS_KEY_ALIAS")
                ?: keystoreProps.getProperty("keyAlias", "aris")
            keyPassword = System.getenv("ARIS_KEY_PASSWORD")
                ?: keystoreProps.getProperty("keyPassword", "placeholder")
        }
    }

    buildTypes {
        debug {
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            signingConfig = signingConfigs.getByName("release")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    composeOptions {
        kotlinCompilerExtensionVersion = "1.5.8"
    }

    packaging {
        resources { excludes += "/META-INF/{AL2.0,LGPL2.1}" }
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }

    sourceSets {
        getByName("androidTest").assets.srcDirs("$projectDir/schemas")
    }
}

dependencies {
    // Compose BOM
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material:material-icons-extended")
    debugImplementation("androidx.compose.ui:ui-tooling")

    // Core
    implementation("androidx.core:core-ktx:1.12.0")
    implementation("androidx.webkit:webkit:1.8.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.7.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.7.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.7.0")
    implementation("androidx.activity:activity-compose:1.8.2")

    // Navigation
    implementation("androidx.navigation:navigation-compose:2.7.6")
    implementation("androidx.hilt:hilt-navigation-compose:1.1.0")

    // Hilt
    implementation("com.google.dagger:hilt-android:2.50")
    ksp("com.google.dagger:hilt-android-compiler:2.50")

    // Ktor
    implementation("io.ktor:ktor-client-android:2.3.7")
    implementation("io.ktor:ktor-client-content-negotiation:2.3.7")
    implementation("io.ktor:ktor-serialization-kotlinx-json:2.3.7")
    implementation("io.ktor:ktor-client-logging:2.3.7")
    implementation("io.ktor:ktor-client-auth:2.3.7")

    // Room
    implementation("androidx.room:room-runtime:2.6.1")
    implementation("androidx.room:room-ktx:2.6.1")
    ksp("androidx.room:room-compiler:2.6.1")

    // WorkManager
    implementation("androidx.work:work-runtime-ktx:2.9.0")

    // Hilt WorkManager
    implementation("androidx.hilt:hilt-work:1.1.0")
    ksp("androidx.hilt:hilt-compiler:1.1.0")

    // Security (EncryptedSharedPreferences)
    implementation("androidx.security:security-crypto:1.1.0-alpha06")

    // Kotlinx Serialization
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.6.2")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.7.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-play-services:1.7.3")

    // Location (Play Services)
    implementation("com.google.android.gms:play-services-location:21.0.1")

    // Biometric
    implementation("androidx.biometric:biometric:1.1.0")

    // CameraX
    implementation("androidx.camera:camera-camera2:1.3.1")
    implementation("androidx.camera:camera-lifecycle:1.3.1")
    implementation("androidx.camera:camera-view:1.3.1")

    // Coil (image loading + caching)
    implementation("io.coil-kt:coil-compose:2.5.0")

    // ExifInterface
    implementation("androidx.exifinterface:exifinterface:1.3.7")

    // OSMDroid (offline maps)
    implementation("org.osmdroid:osmdroid-android:6.1.18")

    // Timber (structured logging)
    implementation("com.jakewharton.timber:timber:5.0.1")

    // Firebase (BOM + Cloud Messaging)
    implementation(platform("com.google.firebase:firebase-bom:32.7.1"))
    implementation("com.google.firebase:firebase-messaging-ktx")

    // Socket.IO (WebSocket for realtime alerts)
    implementation("io.socket:socket.io-client:2.1.0") {
        exclude(group = "org.json", module = "json")
    }

    // Testing
    testImplementation("junit:junit:4.13.2")
    testImplementation("io.mockk:mockk:1.13.9")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.7.3")
    testImplementation("io.ktor:ktor-client-mock:2.3.7")
    testImplementation("androidx.arch.core:core-testing:2.2.0")
    androidTestImplementation("androidx.test.ext:junit:1.1.5")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.1")

    // Room testing
    androidTestImplementation("androidx.room:room-testing:2.6.1")

    // Compose UI testing
    androidTestImplementation(composeBom)
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")

    // Hilt testing
    androidTestImplementation("com.google.dagger:hilt-android-testing:2.50")
    kspAndroidTest("com.google.dagger:hilt-android-compiler:2.50")
}

tasks.register("checkNoPvsMention") {
    group = "verification"
    description = "Fails the build if any PVS mention is found in source files"

    doLast {
        val violations = mutableListOf<String>()
        val sourceDirs = listOf(
            file("src/main/java"),
            file("src/main/res"),
        )

        sourceDirs.forEach { dir ->
            if (!dir.exists()) return@forEach
            dir.walkTopDown()
                .filter { it.isFile && (it.extension == "kt" || it.extension == "xml") }
                .forEach { file ->
                    file.readLines().forEachIndexed { idx, line ->
                        if (Regex("\\bPVS\\b", RegexOption.IGNORE_CASE).containsMatchIn(line) ||
                            Regex("performance.*veterinary", RegexOption.IGNORE_CASE).containsMatchIn(line)
                        ) {
                            violations.add("${file.relativeTo(rootDir)}:${idx + 1}: $line")
                        }
                    }
                }
        }

        if (violations.isNotEmpty()) {
            throw GradleException(
                "PVS mentions found (renamed to 'Vet Evaluation' on Chantier C):\n" +
                violations.joinToString("\n")
            )
        }
    }
}

tasks.named("check") { dependsOn("checkNoPvsMention") }
