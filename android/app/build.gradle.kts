plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
    id("io.github.takahirom.roborazzi")
    id("io.gitlab.arturbosch.detekt")
}

val signingKey = file(
    providers.gradleProperty("agentviewKeystore")
        .getOrElse("${System.getProperty("user.home")}/.android-keys/agentview.keystore"),
)

// One version for both apps, raised by every commit (scripts/version.sh).
val appVersion: String = providers.exec {
    workingDir = rootDir
    commandLine("../scripts/version.sh")
}.standardOutput.asText.get().trim()

// Every commit's build is newer than the last; null when git cannot answer (release fails, debug uses 1).
val commitCount: Int? = runCatching {
    val git = providers.exec {
        workingDir = rootDir
        commandLine("git", "rev-list", "--count", "HEAD")
        isIgnoreExitValue = true
    }
    if (git.result.get().exitValue == 0) git.standardOutput.asText.get().trim().toIntOrNull() else null
}.getOrNull()

android {
    namespace = "no.pradhan.agentview.nativeapp"
    compileSdk = 36

    defaultConfig {
        applicationId = "no.pradhan.agentview.native"
        minSdk = 26
        targetSdk = 36
        versionCode = commitCount ?: 1
        versionName = appVersion
    }

    signingConfigs {
        create("release") {
            storeFile = signingKey
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }

    buildTypes {
        // The fixed key when this Mac has it, so a --fast build installs over a release one; else the default debug key.
        debug { if (signingKey.isFile) signingConfig = signingConfigs.getByName("release") }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName("release")
        }
    }

    buildFeatures { compose = true }

    androidResources { localeFilters += setOf("en", "nb", "nn", "no") }

    lint { checkReleaseBuilds = false }

    testOptions { unitTests.isIncludeAndroidResources = true }

    packaging {
        resources.excludes += setOf("META-INF/**/LICENSE*", "META-INF/*.version", "META-INF/native-image/**", "**/*.kotlin_builtins", "DebugProbesKt.bin")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

tasks.matching { it.name == "preReleaseBuild" }.configureEach {
    // Locals only: the configuration cache cannot hold references to the script.
    val key = signingKey
    val count = commitCount
    doFirst {
        check(key.isFile) {
            "AgentView signing: no key at $key. Copy the AgentView keystore there (see docs/macs.md, Phone app updates)."
        }
        checkNotNull(count) { "AgentView version: git rev-list --count HEAD failed" }
    }
}

// Files the unit tests open by path. Gradle cannot see that, and without this reuses the last result when one changes.
tasks.withType<Test>().configureEach {
    inputs.files(
        fileTree("../../shared/fixtures"),
        fileTree("../../scripts/stub/fixtures/design"),
        fileTree("src/main/kotlin"),
        "../../docs/design-system.md",
        "../tokens.css",
    ).withPropertyName("filesReadByTests").withPathSensitivity(PathSensitivity.RELATIVE)
}

composeCompiler { includeComposeMappingFile = false }

detekt {
    buildUponDefaultConfig = true
    parallel = true
    config.setFrom(rootProject.file("detekt.yml"))
    baseline = rootProject.file("detekt-baseline.xml")
    source.setFrom("src/main/kotlin", "src/test/kotlin", "../buildSrc/src/main/kotlin")
    autoCorrect = providers.gradleProperty("format").isPresent
}

tasks.withType<io.gitlab.arturbosch.detekt.Detekt>().configureEach {
    exclude("**/ui/Tokens.kt", "**/ui/colors/Colors.kt", "**/ui/Codicons.kt")
    reports { html.required.set(false); sarif.required.set(false); md.required.set(false) }
}

dependencies {
    val bom = platform("androidx.compose:compose-bom:2026.03.01")
    implementation(bom)
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.activity:activity-compose:1.12.4")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.10.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.10.0")
    implementation("androidx.navigation:navigation-compose:2.9.6")
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.profileinstaller:profileinstaller:1.4.1")
    implementation("androidx.glance:glance-appwidget:1.1.1")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    implementation("com.squareup.okhttp3:okhttp:5.1.0")
    implementation("com.google.android.gms:play-services-mlkit-document-scanner:16.0.0")
    implementation("org.commonmark:commonmark:0.24.0")
    implementation("org.commonmark:commonmark-ext-gfm-tables:0.24.0")
    implementation("org.commonmark:commonmark-ext-gfm-strikethrough:0.24.0")

    detektPlugins("io.gitlab.arturbosch.detekt:detekt-formatting:1.23.8")
    detektPlugins("io.nlopez.compose.rules:detekt:0.4.28")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.11.0")
    testImplementation(bom)
    testImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
    testImplementation("org.robolectric:robolectric:4.18.1")
    testImplementation("io.github.takahirom.roborazzi:roborazzi:1.79.0")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-compose:1.79.0")
}

android.sourceSets.getByName("test").kotlin.srcDir("../buildSrc/src/main/kotlin")

tasks.register("generateTokens") {
    val css = rootProject.file("tokens.css")
    val out = file("src/main/kotlin/no/pradhan/agentview/nativeapp/ui/Tokens.kt")
    inputs.file(css)
    outputs.file(out)
    doLast { out.writeText(no.pradhan.agentview.tokens.TokenGen.generate(css.readText(), "no.pradhan.agentview.nativeapp.ui")) }
}

tasks.register("generateIcons") {
    val css = rootProject.file("../node_modules/@vscode/codicons/dist/codicon.css")
    val lines = rootProject.file("../shared/text/lineIcons.ts")
    val out = file("src/main/kotlin/no/pradhan/agentview/nativeapp/ui/Codicons.kt")
    inputs.files(css, lines)
    outputs.file(out)
    doLast { out.writeText(no.pradhan.agentview.tokens.IconGen.generate(css.readText(), "no.pradhan.agentview.nativeapp.ui", lines.readText())) }
}
