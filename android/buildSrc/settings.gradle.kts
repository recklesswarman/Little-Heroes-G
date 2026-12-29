dependencyResolutionManagement {
    repositories {
        // Google's copy of Maven Central. The original refuses downloads (error 429) when GitHub's computers ask too often.
        maven("https://maven-central.storage-download.googleapis.com/maven2")
        mavenCentral()
        gradlePluginPortal()
    }
}
