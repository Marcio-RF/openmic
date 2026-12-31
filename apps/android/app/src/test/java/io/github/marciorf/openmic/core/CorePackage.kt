package io.github.marciorf.openmic.core

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject

private val corePackage = File(System.getProperty("openmic.core")!!)

/** The bundle that goes in the app. */
val coreBundle = corePackage.resolve("dist/core.quickjs.js").readText()

/** The cases of the core in full, which its build writes. */
val coreCases = corePackage.resolve("dist/cases").listFiles { file -> file.extension == "json" }.orEmpty().sorted()

/** One of the files with what crosses between the core and its adapters, or with what the apps have in common. */
fun wire(name: String): JsonObject = Json.parseToJsonElement(corePackage.resolve("wire/$name").readText()).jsonObject
