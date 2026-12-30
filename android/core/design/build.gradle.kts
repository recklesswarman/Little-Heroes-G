plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "com.littleheroes.core.design"
    compileSdk { version = release(37) { minorApiLevel = 1 } }

    defaultConfig { minSdk = 31 }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint { warningsAsErrors = true }
}

val webRoot = rootProject.layout.projectDirectory.dir("..")
val exportTheme = tasks.register<ExportWebContract>("exportWebTheme") {
    kind = "theme"
    script = webRoot.file("scripts/android/export-contract.mjs")
    webSources.from(webRoot.file("src/styles/theme.css"))
}

androidComponents {
    onVariants { variant ->
        variant.sources.kotlin?.addGeneratedSourceDirectory(exportTheme, ExportWebContract::outputDir)
    }
}

dependencies {
    api(platform(libs.compose.bom))
    api(libs.compose.ui)
    api(libs.compose.material3)
    implementation(libs.androidx.core)
}
