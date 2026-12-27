plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "com.littleheroes.core.pictures"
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

    testOptions { unitTests.isIncludeAndroidResources = true }
}

val copyWebPictures = tasks.register<CopyWebPictures>("copyWebPictures") {
    pictures.setDir(rootProject.layout.projectDirectory.dir("../public"))
    // Add a folder here when a screen needs its pictures. The large .png twins stay on the web.
    pictures.include("assets/rewards/**", "assets/icons/**/*.svg", "assets/pets/*.webp", "assets/bosses/*.jpg", "assets/battle/rex-tip.webp")
    pictures.exclude("assets/bosses/*_damage*")
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(copyWebPictures, CopyWebPictures::outputDir)
    }
}

dependencies {
    implementation(project(":core:data"))
    implementation(project(":core:design"))
    implementation(libs.coil.compose)
    implementation(libs.coil.network)
    implementation(libs.coil.svg)

    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
}
