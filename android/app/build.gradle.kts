plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.androidx.baselineprofile)
}

android {
    namespace = "com.littleheroes.app"
    compileSdk { version = release(37) { minorApiLevel = 1 } }

    defaultConfig {
        // Permanent once installed on a family device or published. Do not change.
        applicationId = "com.littleheroes.app"
        minSdk = 31
        targetSdk = 37
        versionCode = 1
        // A phone only installs a higher number over a lower one, so each release gets the next.
        System.getenv("ANDROID_VERSION_CODE")?.toIntOrNull()?.let { versionCode = it }
        // The name people see goes up with it: release 3 is "0.1.3".
        versionName = "0.1.$versionCode"
    }

    // The app is in English only; this leaves out the libraries' other languages.
    androidResources { localeFilters += "en" }

    val keystorePath = System.getenv("ANDROID_KEYSTORE_PATH")?.takeIf { it.isNotBlank() }?.let(::file)?.takeIf { it.isFile }
    val keystorePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")?.takeIf { it.isNotBlank() }
    if (keystorePath != null && keystorePassword != null) {
        signingConfigs {
            create("release") {
                storeFile = keystorePath
                storePassword = keystorePassword
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")?.takeIf { it.isNotBlank() } ?: "littleheroes"
                keyPassword = keystorePassword
            }
        }
    }

    buildTypes {
        debug {
            // Installs beside the real app, so test builds never replace it.
            applicationIdSuffix = ".debug"
        }
        release {
            // Unsigned unless ANDROID_KEYSTORE_PATH and ANDROID_KEYSTORE_PASSWORD are provided.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfigs.findByName("release")?.let { signingConfig = it }
            // With -Pbeside: as fast as the real app, to measure with, but installed beside it.
            if (providers.gradleProperty("beside").isPresent) {
                applicationIdSuffix = ".beside"
                signingConfig = signingConfigs.getByName("debug")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        warningsAsErrors = true
        checkDependencies = true
        // Dependabot reports new versions; a release elsewhere must not break this build.
        disable += setOf("GradleDependency", "NewerVersionAvailable", "AndroidGradlePluginVersion")
    }

    testOptions { unitTests.isIncludeAndroidResources = true }
}

baselineProfile {
    saveInSrc = true
}

dependencies {
    implementation(project(":core:data"))
    implementation(project(":core:design"))
    implementation(project(":core:kid"))
    implementation(project(":core:push"))
    implementation(project(":feature:arcade"))
    implementation(project(":feature:brushing"))
    implementation(project(":feature:gifts"))
    implementation(project(":feature:herohq"))
    implementation(project(":feature:inbox"))
    implementation(project(":feature:insights"))
    implementation(project(":feature:learning"))
    implementation(project(":feature:map"))
    implementation(project(":feature:meals"))
    implementation(project(":feature:pets"))
    implementation(project(":feature:profile"))
    implementation(project(":feature:quests"))
    implementation(project(":feature:rewards"))
    implementation(project(":feature:rex"))
    implementation(project(":feature:rexchat"))
    implementation(project(":feature:screentime"))
    implementation(project(":feature:security"))
    implementation(project(":feature:settings"))
    implementation(project(":feature:shop"))
    implementation(project(":feature:signin"))
    implementation(project(":feature:spelling"))
    implementation(project(":feature:updates"))
    implementation(project(":feature:stories"))
    implementation(project(":feature:studio"))
    implementation(project(":widget"))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.core)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.viewmodel.navigation3)
    implementation(libs.androidx.navigation3.runtime)
    implementation(libs.androidx.navigation3.ui)
    implementation(libs.androidx.profileinstaller)
    baselineProfile(project(":baselineprofile"))

    testImplementation(project(":core:testing"))
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.compose.ui.test.junit4)
    debugImplementation(libs.compose.ui.test.manifest)
}
