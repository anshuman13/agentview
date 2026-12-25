package no.pradhan.agentview.nativeapp.bridge

private const val SYSTEM = "system"
private val THEMES = setOf("light", "dark", SYSTEM)

// The theme that is set, after setting `to` when one is named. It is not saved, as on the Mac, and unlike Android's own
// night mode it leaves the screen as it is: that one starts the activity again, which closes an open dialog.
fun theme(to: String): String {
    val hub = shownWindows().firstNotNullOfOrNull(::hub) ?: throw Refused(NOT_FOUND, "the app is not in front")
    if (to.isNotEmpty()) {
        if (to !in THEMES) throw Refused(BAD_REQUEST, "use light, dark or system")
        hub.theme.value = if (to == SYSTEM) "" else to
    }
    return hub.theme.value.ifEmpty { SYSTEM }
}
