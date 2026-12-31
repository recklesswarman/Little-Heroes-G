plugins {
    alias(libs.plugins.android.library)
}

android {
    namespace = "com.littleheroes.core.testing"
    compileSdk { version = release(37) { minorApiLevel = 1 } }

    defaultConfig { minSdk = 31 }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        warningsAsErrors = true
        // Dependabot reports new versions; a release elsewhere must not break this build.
        disable += setOf("GradleDependency", "NewerVersionAvailable", "AndroidGradlePluginVersion")
    }
}

dependencies {
    api(project(":core:data"))
    api(project(":core:voice"))
    // For assertFits, which the features' page tests share.
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui.test.junit4)
}
