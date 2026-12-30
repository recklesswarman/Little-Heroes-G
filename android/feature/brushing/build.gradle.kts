plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "com.littleheroes.feature.brushing"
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

// The villains and the voices are there without a connection too.
val copyBattle = tasks.register<CopyWebPictures>("copyBattle") {
    pictures.setDir(rootProject.layout.projectDirectory.dir("../public"))
    pictures.include("assets/battle/*.webp", "assets/battle/*.svg", "assets/battle/*.webm", "assets/music/*.webm")
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(copyBattle, CopyWebPictures::outputDir)
    }
}

dependencies {
    implementation(project(":core:camera"))
    implementation(project(":core:contract"))
    implementation(project(":core:data"))
    implementation(project(":core:design"))
    implementation(project(":core:kid"))
    implementation(project(":core:pictures"))
    implementation(project(":core:sound"))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)

    testImplementation(project(":core:testing"))
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.compose.ui.test.junit4)
    debugImplementation(libs.compose.ui.test.manifest)
}

// BattleParityTest plays the web's battle too, so it runs again when that changes.
tasks.withType<Test>().configureEach {
    val web = rootProject.layout.projectDirectory.dir("..")
    inputs.files(web.file("scripts/android/play-battle.mjs"), web.dir("src/battle")).withPathSensitivity(PathSensitivity.RELATIVE).withPropertyName("webBattle")
}
