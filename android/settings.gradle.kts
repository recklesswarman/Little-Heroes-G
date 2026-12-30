pluginManagement {
    repositories {
        google()
        // Google's copy of Maven Central. The original refuses downloads (error 429) when GitHub's computers ask too often.
        maven("https://maven-central.storage-download.googleapis.com/maven2")
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode = RepositoriesMode.FAIL_ON_PROJECT_REPOS
    repositories {
        google()
        // Google's copy of Maven Central. The original refuses downloads (error 429) when GitHub's computers ask too often.
        maven("https://maven-central.storage-download.googleapis.com/maven2")
        mavenCentral()
    }
}

rootProject.name = "little-heroes-android"

include(":app")
include(":baselineprofile")
include(":core:camera")
include(":core:contract")
include(":core:data")
include(":core:design")
include(":core:kid")
include(":core:pictures")
include(":core:push")
include(":core:sound")
include(":core:testing")
include(":core:voice")
include(":feature:arcade")
include(":feature:brushing")
include(":feature:gifts")
include(":feature:herohq")
include(":feature:inbox")
include(":feature:insights")
include(":feature:learning")
include(":feature:map")
include(":feature:meals")
include(":feature:pets")
include(":feature:profile")
include(":feature:quests")
include(":feature:rewards")
include(":feature:rex")
include(":feature:rexchat")
include(":feature:screentime")
include(":feature:security")
include(":feature:settings")
include(":feature:shop")
include(":feature:signin")
include(":feature:spelling")
include(":feature:updates")
include(":feature:stories")
include(":feature:studio")
include(":feature:workout")
include(":widget")
