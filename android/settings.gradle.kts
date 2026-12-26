pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositories {
        // Tilework, our design system, is not on Maven Central: docs/design-system.md, Tilework, says how it is built.
        exclusiveContent {
            forRepository { maven("libs/maven") }
            filter { includeModule("io.github.anshuman13", "tilework-compose") }
        }
        google()
        mavenCentral()
    }
}
rootProject.name = "agentview-android"
include(":app")
