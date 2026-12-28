import org.jetbrains.compose.desktop.application.dsl.TargetFormat
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    kotlin("jvm") version "2.4.21"
    kotlin("plugin.compose") version "2.4.21"
    id("org.jetbrains.compose") version "1.13.0"
}

val javafx = "26.0.2"

dependencies {
    implementation(compose.desktop.currentOs)
    implementation("org.jetbrains.compose.material3:material3:1.13.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-swing:1.11.0")
    for (module in listOf("base", "graphics", "media")) implementation("org.openjfx:javafx-$module:$javafx:win")
    testImplementation(kotlin("test"))
}

kotlin { compilerOptions { jvmTarget = JvmTarget.JVM_24 } }
java { sourceCompatibility = JavaVersion.VERSION_24; targetCompatibility = JavaVersion.VERSION_24 }
tasks.test { useJUnitPlatform(); jvmArgs("--enable-native-access=ALL-UNNAMED") }

// The extension and its scripts travel with the app, so "Установить" works without a clone of the repository.
val bundleExtension by tasks.registering(Sync::class) {
    into(layout.buildDirectory.dir("extension/windows"))
    from("../dist/spotify-liberty.js") { into("dist") }
    from("../scripts") { include("install.ps1", "uninstall.ps1"); into("scripts") }
}

compose.desktop.application {
    mainClass = "MainKt"
    jvmArgs("--enable-native-access=ALL-UNNAMED")
    buildTypes.release.proguard.isEnabled = false
    nativeDistributions {
        targetFormats(TargetFormat.Msi)
        packageName = "Liberty"
        packageVersion = "1.0.0"
        modules("java.prefs", "jdk.unsupported")
        appResourcesRootDir = layout.dir(bundleExtension.map { it.destinationDir.parentFile })
        windows { menu = true; perUserInstall = true; upgradeUuid = "5d7c1f0e-3f5b-4c1c-9a57-6e2d3b8a9c41" }
    }
}
