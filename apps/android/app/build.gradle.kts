plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

// The core as pnpm links it, from the dependency in package.json.
val core = rootProject.layout.projectDirectory.dir("node_modules/@openmic/core")
val coreBundle = core.file("dist/core.quickjs.js")

android {
    namespace = "io.github.marciorf.openmic"
    compileSdk {
        version = release(37) { minorApiLevel = 0 }
    }

    defaultConfig {
        applicationId = "io.github.marciorf.openmic"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.0.0"
    }

    buildTypes {
        debug {
            // "OpenMic Dev": its own app, with its own data. The name is in
            // src/debug/res.
            applicationIdSuffix = ".dev"
        }
    }

    buildFeatures {
        compose = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        warningsAsErrors = true
        // They change without a change here, when something new is released.
        disable += setOf("AndroidGradlePluginVersion", "GradleDependency", "NewerVersionAvailable", "OldTargetApi")
        // The checks inside a library are older than the Android plugin.
        disable += "ObsoleteLintCustomCheck"
    }

    testOptions {
        unitTests.all {
            // The cases in full, which the build of the core writes.
            it.inputs.dir(core.dir("dist/cases")).withPropertyName("coreCases").withPathSensitivity(PathSensitivity.RELATIVE)
            it.inputs.dir(core.dir("wire")).withPropertyName("coreWire").withPathSensitivity(PathSensitivity.RELATIVE)
            it.inputs.file(coreBundle).withPropertyName("coreBundle").withPathSensitivity(PathSensitivity.NONE)
            it.systemProperty("openmic.core", core.asFile.path)
        }
    }
}

/** Puts the bundle of the core in the assets. Turborepo builds it before. */
abstract class CopyCoreBundle : DefaultTask() {
    @get:InputFile
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val bundle: RegularFileProperty

    @get:OutputDirectory
    abstract val assets: DirectoryProperty

    @TaskAction
    fun copy() {
        bundle.get().asFile.copyTo(assets.file("core.quickjs.js").get().asFile, overwrite = true)
    }
}

androidComponents {
    onVariants { variant ->
        val name = variant.name.replaceFirstChar(Char::uppercase)
        val copyBundle = tasks.register<CopyCoreBundle>("copy${name}CoreBundle") {
            bundle = coreBundle
        }
        variant.sources.assets?.addGeneratedSourceDirectory(copyBundle, CopyCoreBundle::assets)
    }
}

// On the computer, the tests need the QuickJS library built for it. The
// Kotlin code is the same in both artifacts.
configurations.configureEach {
    if (name.endsWith("UnitTestRuntimeClasspath")) {
        exclude(group = "io.github.dokar3", module = "quickjs-kt-android")
    }
}

dependencies {
    implementation(platform(libs.compose.bom))
    implementation(libs.activity.compose)
    implementation(libs.compose.material3)
    implementation(libs.coroutines.android)
    implementation(libs.okhttp)
    implementation(libs.quickjs)
    implementation(libs.serialization.json)

    testImplementation(libs.coroutines.test)
    testImplementation(libs.junit)
    testImplementation(libs.mockwebserver)
    testRuntimeOnly(libs.quickjs.jvm)
}
