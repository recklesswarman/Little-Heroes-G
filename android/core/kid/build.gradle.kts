plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "com.littleheroes.core.kid"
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
    api(project(":core:design"))
    api(project(":core:pictures"))
    api(libs.androidx.navigation3.runtime)
    implementation(project(":core:contract"))
    implementation(libs.androidx.core)
    implementation(libs.androidx.lifecycle.runtime.compose)
}
