import com.android.build.api.artifact.SingleArtifact
import com.android.build.api.variant.HostTestBuilder
import groovy.json.JsonSlurper
import java.util.zip.ZipFile

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

// The core as pnpm links it, from the dependency in package.json.
val core = rootProject.layout.projectDirectory.dir("node_modules/@openmic/core")
val coreBundle = core.file("dist/core.quickjs.js")

// The version of the project, for both apps.
val projectPackage = providers.fileContents(rootProject.layout.projectDirectory.file("../../package.json"))
val projectVersion = (JsonSlurper().parseText(projectPackage.asText.get()) as Map<*, *>)["version"] as String

android {
    namespace = "io.github.marciorf.openmic"
    compileSdk {
        version = release(37) { minorApiLevel = 0 }
    }

    defaultConfig {
        applicationId = "io.github.marciorf.openmic"
        minSdk = 26
        targetSdk = 36
        // `gradle.ts` calculates it from the version. Only a build that does not go
        // through it, as in Android Studio, has 1.
        versionCode = providers.gradleProperty("openmic.versionCode").orNull?.toInt() ?: 1
        versionName = projectVersion
    }

    buildTypes {
        debug {
            // "OpenMic Dev": its own app, with its own data. The name is in
            // src/debug/res.
            applicationIdSuffix = ".dev"
        }
        // "OpenMic Fake": only for the emulator, where it talks to the fake Groq
        // of `tools/fake-groq`. It never goes to a phone, nor to a user.
        create("fake") {
            initWith(getByName("debug"))
            applicationIdSuffix = ".fake"
            matchingFallbacks += "debug"
        }
    }

    sourceSets {
        // What `src/fake` has another version of.
        for (name in listOf("debug", "release")) getByName(name).kotlin.directories.add("src/real/java")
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
            // `FailuresTest` reads the sources of every variant, and those of `src/fake` are not compiled into the dev one.
            it.inputs.dir("src/fake/java").withPropertyName("fakeSources").withPathSensitivity(PathSensitivity.RELATIVE)
            // `FieldServiceFlagsTest` reads it.
            it.inputs.file("src/main/res/xml/field_service.xml").withPropertyName("fieldService").withPathSensitivity(PathSensitivity.NONE)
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

/**
 * Fails if an APK has the address of the fake Groq, or any class of `src/fake`.
 * It reads every file inside the APK, and not the sources: what counts is what
 * gets to a phone.
 */
abstract class CheckNothingFake : DefaultTask() {
    @get:InputDirectory
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val apks: DirectoryProperty

    /** Without an output, Gradle would run it each time. */
    @get:OutputFile
    abstract val report: RegularFileProperty

    @TaskAction
    fun check() {
        val files = apks.get().asFile.walk().filter { it.extension == "apk" }.toList()
        check(files.isNotEmpty()) { "There is no APK in ${apks.get()}" }
        for (file in files) ZipFile(file).use { apk ->
            val texts = apk.entries().asSequence().associate { it.name to apk.getInputStream(it).use(::textIn) }
            // Otherwise it would not find the other address either.
            check(texts.any { (name, text) -> name.endsWith(".dex") && REAL in text }) { "$file has no $REAL in its code" }
            val found = texts.flatMap { (name, text) -> FAKE.filter { it in text }.map { "$it in $name" } }
            check(found.isEmpty()) { "$file is not for a user: it has $found" }
        }
        report.get().asFile.writeText("Nothing fake in ${files.map { it.name }}\n")
    }

    /** The compiled XML may have two bytes for each character, and the second one is then zero. */
    private fun textIn(entry: java.io.InputStream) =
        entry.readBytes().filter { it != 0.toByte() }.toByteArray().toString(Charsets.ISO_8859_1)

    private companion object {
        const val REAL = "https://api.groq.com"
        val FAKE = listOf("10.0.2.2", "openmic/fake/")
    }
}

androidComponents {
    beforeVariants(selector().withBuildType("fake")) {
        // Its refusal to run outside an emulator needs it: see `OnlyOnEmulator`.
        it.minSdk = 28
        it.hostTests.getValue(HostTestBuilder.UNIT_TEST_TYPE).enable = true
    }
    onVariants { variant ->
        val name = variant.name.replaceFirstChar(Char::uppercase)
        val copyBundle = tasks.register<CopyCoreBundle>("copy${name}CoreBundle") {
            bundle = coreBundle
        }
        variant.sources.assets?.addGeneratedSourceDirectory(copyBundle, CopyCoreBundle::assets)
        if (variant.buildType != "fake") {
            tasks.register<CheckNothingFake>("checkNothingFakeIn$name") {
                apks = variant.artifacts.get(SingleArtifact.APK)
                report = layout.buildDirectory.file("reports/nothing-fake/${variant.name}.txt")
            }
        }
    }
}

// The other tests already run in the dev variant.
tasks.withType<Test>().configureEach {
    if (name != "testFakeUnitTest") return@configureEach
    filter.includeTestsMatching("io.github.marciorf.openmic.fake.*")
    // `OnlyOnEmulatorTest` reads it.
    inputs.file("src/fake/AndroidManifest.xml").withPropertyName("fakeManifest").withPathSensitivity(PathSensitivity.NONE)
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
