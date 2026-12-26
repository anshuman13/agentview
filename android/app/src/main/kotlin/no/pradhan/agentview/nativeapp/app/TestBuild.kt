package no.pradhan.agentview.nativeapp.app

import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.Build

private val EMULATORS = setOf("ranchu", "goldfish")

// A debug build on an emulator. A debug build can also be on a real phone, and there it takes no orders from outside.
fun isTestBuild(context: Context) =
    context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0 && Build.HARDWARE in EMULATORS
