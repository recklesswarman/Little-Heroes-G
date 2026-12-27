import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
}

kotlin {
    compilerOptions { jvmTarget = JvmTarget.JVM_17 }
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

val webRoot = rootProject.layout.projectDirectory.dir("..")

fun registerExport(name: String, exportKind: String) = tasks.register<ExportWebContract>(name) {
    kind = exportKind
    script = webRoot.file("scripts/android/export-contract.mjs")
    webSources.from(webRoot.dir("shared"), webRoot.dir("src").asFileTree.matching { include("**/*.js") })
    outputDir = layout.buildDirectory.dir("generated/web/$exportKind")
}

val exportData = registerExport("exportWebData", "data")
val exportFixtures = registerExport("exportWebFixtures", "fixtures")

sourceSets {
    main { resources.srcDir(exportData) }
    test { resources.srcDir(exportFixtures) }
}

dependencies {
    api(libs.kotlinx.serialization.json)
    testImplementation(libs.junit)
}
