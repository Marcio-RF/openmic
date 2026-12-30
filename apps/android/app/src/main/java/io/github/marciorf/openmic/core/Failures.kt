package io.github.marciorf.openmic.core

/**
 * What to log about a failure: its types, and nothing else. A message can quote
 * what the user said, as that of a JSON document that cannot be read does.
 */
fun Throwable.kinds(): String = generateSequence(this) { it.cause }.take(5).joinToString {
    if (it is CoreException) "${it.javaClass.simpleName}(${it.name})" else it.javaClass.simpleName
}
