package no.pradhan.agentview.nativeapp.bridge

import android.content.ContentProvider
import android.content.ContentValues
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.compose.ui.platform.isDebugInspectorInfoEnabled
import java.io.IOException
import kotlin.concurrent.thread

// Android makes a provider before the first screen, so this starts the bridge with the app and holds no data. A debug
// build can also be on a real phone, and unit tests run it too: neither gets a bridge.
class BridgeStart : ContentProvider() {
    override fun onCreate(): Boolean {
        if (Build.HARDWARE in EMULATORS) {
            // Lets `inspect` see which backgrounds hide what is behind them.
            isDebugInspectorInfoEnabled = true
            thread(name = "bridge start") {
                try {
                    Bridge().start()
                } catch (e: IOException) {
                    Log.w(Bridge.TAG, "port ${Bridge.PORT} is taken", e)
                }
            }
        }
        return true
    }

    override fun query(uri: Uri, columns: Array<String>?, where: String?, args: Array<String>?, sort: String?) = null
    override fun getType(uri: Uri) = null
    override fun insert(uri: Uri, values: ContentValues?) = null
    override fun delete(uri: Uri, where: String?, args: Array<String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, where: String?, args: Array<String>?) = 0

    private companion object {
        val EMULATORS = setOf("ranchu", "goldfish")
    }
}
