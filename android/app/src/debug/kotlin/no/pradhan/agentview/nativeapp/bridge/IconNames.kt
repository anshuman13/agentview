package no.pradhan.agentview.nativeapp.bridge

import no.pradhan.agentview.nativeapp.ui.OwnIcons

// The names of Tilework's icons with their letter in the icon font. Tilework keeps the list to itself, so it is read
// by reflection, only here in the debug build.
object IconNames {
    private val list = Class.forName("io.github.anshuman13.tilework.Codicons")

    @Suppress("UNCHECKED_CAST")
    private fun <T> read(getter: String) =
        list.getMethod(getter).invoke(list.getField("INSTANCE").get(null)) as Map<String, T>

    val codepoints: Map<String, Int> = read("getCodepoints")

    // Every name that AvIcon can draw.
    val all: Set<String> = codepoints.keys + read<Any>("getLines").keys + OwnIcons.keys
}
