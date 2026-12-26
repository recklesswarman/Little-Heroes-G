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
}
