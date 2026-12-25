plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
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
        versionName = "0.1.0"
    }

    buildTypes {
        debug {
            // Installs beside the real app, so test builds never replace it.
            applicationIdSuffix = ".debug"
        }
        release {
            // Unsigned on purpose: the release workflow signs with the one permanent key.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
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

dependencies {
    implementation(project(":core:design"))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.core)

    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.compose.ui.test.junit4)
    debugImplementation(libs.compose.ui.test.manifest)
}
