pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode = RepositoriesMode.FAIL_ON_PROJECT_REPOS
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "little-heroes-android"

include(":app")
include(":core:contract")
include(":core:data")
include(":core:design")
include(":core:pictures")
include(":core:testing")
include(":core:voice")
include(":feature:herohq")
include(":feature:inbox")
include(":feature:pets")
include(":feature:rewards")
include(":feature:security")
include(":feature:settings")
include(":feature:shop")
include(":feature:signin")
