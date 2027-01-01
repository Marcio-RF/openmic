package io.github.marciorf.openmic.permissions

/** A screen of Android where the user allows something. */
enum class SystemScreen {
    ACCESSIBILITY,

    /** The page of the app, with its permissions. */
    APP,

    /** The first page of the settings of Android, for a phone that lacks the others. */
    SETTINGS,
}

/**
 * What the user allows in Android. A Ditado needs all of them. To appear on top of
 * other apps is not one: the FAB is of the Accessibility Service, and appears without it.
 */
enum class Permission(
    /** Where the user changes it, for [firstThatOpens]. */
    val screens: List<SystemScreen>,
) {
    /** While Android still asks the user for it, that comes before these screens. */
    MICROPHONE(listOf(SystemScreen.APP, SystemScreen.SETTINGS)),

    ACCESSIBILITY(listOf(SystemScreen.ACCESSIBILITY, SystemScreen.SETTINGS)),
}

/** What a Ditado still needs. */
fun missing(granted: Set<Permission>): List<Permission> = Permission.entries.filter { it !in granted }

/** Not every phone has every screen, and [open] throws for one that it does not have. False if no screen opened. */
fun firstThatOpens(screens: List<SystemScreen>, open: (SystemScreen) -> Unit): Boolean = screens.any { screen ->
    try {
        open(screen)
        true
    } catch (_: RuntimeException) {
        // ActivityNotFoundException, or SecurityException for a screen that the maker of the phone closed to apps.
        false
    }
}
