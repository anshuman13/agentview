package no.pradhan.agentview.nativeapp.ui

import androidx.compose.ui.graphics.Color
import no.pradhan.agentview.nativeapp.ui.colors.AvColors

// String.hashCode is the h*31+c hash the desktop app uses, checked by shared/fixtures/name-hue.json.
const val NAME_HUE_COUNT = 8

fun nameHueIndex(name: String, n: Int = NAME_HUE_COUNT): Int = Math.floorMod(name.hashCode(), n)

fun nameHue(name: String, av: AvColors): Color = when (nameHueIndex(name)) {
    0 -> av.hueBlue
    1 -> av.hueViolet
    2 -> av.hueTeal
    3 -> av.hueAmber
    4 -> av.hueMagenta
    5 -> av.hueSky
    6 -> av.hueGreen
    else -> av.hueOrange
}
