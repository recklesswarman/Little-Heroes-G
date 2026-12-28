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

    // The app is in English only; this leaves out the libraries' other languages.
    androidResources { localeFilters += "en" }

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
    implementation(project(":feature:screentime"))
    implementation(project(":feature:security"))
    implementation(project(":feature:settings"))
    implementation(project(":feature:shop"))
    implementation(project(":feature:signin"))
    implementation(project(":feature:stories"))
    implementation(project(":feature:studio"))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.core)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.viewmodel.navigation3)
    implementation(libs.androidx.navigation3.runtime)
    implementation(libs.androidx.navigation3.ui)

    testImplementation(project(":core:testing"))
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.compose.ui.test.junit4)
    debugImplementation(libs.compose.ui.test.manifest)
}
