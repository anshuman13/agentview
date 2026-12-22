package no.pradhan.agentview.nativeapp.chat

import android.app.Application
import androidx.compose.foundation.IndicationNodeFactory
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LocalRippleConfiguration
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.node.DelegatableNode
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.sun.net.httpserver.HttpServer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import no.pradhan.agentview.nativeapp.app.AppState
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.Pending
import no.pradhan.agentview.nativeapp.net.QueueHeld
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.SessionInfo
import no.pradhan.agentview.nativeapp.net.TurnTokens
import no.pradhan.agentview.nativeapp.ui.AgentViewTheme
import org.robolectric.RuntimeEnvironment
import java.net.InetSocketAddress
import java.net.URI
import java.util.Collections

const val CHAT = "fx"
const val CWD = "/repo"
const val EDITED = "src/Greeting.kt"

// A file whose name holds this reads as the server answers for one that is not there.
const val GONE = "gone"
private val POSTS = setOf("/api/cmd", "/api/build/design")
const val FILE_TEXT = "fun greet(name: String) = \"Hello, \$name!\""

// A chat for the screen tests: a Hub on a local stand-in server (only /api/file, /api/cmd and `answers` by path), so
// nothing reaches the live server. `files` answers a request for bytes by its path and query.
class ChatFixture(
    private val answers: Map<String, String> = emptyMap(),
    readOnly: Boolean = true,
    private val files: (URI) -> ByteArray? = { null }
) {
    // The commands and the answers to a design the app posted.
    val sent: MutableList<String> = Collections.synchronizedList(mutableListOf())
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        createContext("/") { ex ->
            val posts = ex.requestMethod == "POST" && ex.requestURI.path in POSTS
            if (posts) sent += ex.requestBody.readBytes().decodeToString()
            val body = if (GONE in ex.requestURI.query.orEmpty()) {
                """{"content":"","original":"","mtime":0}"""
            } else if (ex.requestURI.path == "/api/file") {
                """{"content":${JsonPrimitive(
                    FILE_TEXT
                )},"original":${JsonPrimitive("fun greet() = \"Hello\"")}}"""
            } else {
                answers[ex.requestURI.path] ?: "{}"
            }
            val file = files(ex.requestURI)
            val bytes = file ?: body.toByteArray()
            val known = file != null || ex.requestURI.path in answers.keys + listOf("/api/file", "/api/cmd")
            ex.sendResponseHeaders(if (known) 200 else 404, bytes.size.toLong())
            ex.responseBody.use { it.write(bytes) }
        }
        start()
    }
    private val models = ViewModelStore()
    val hub: Hub

    init {
        val app = RuntimeEnvironment.getApplication() as Application
        app.getSharedPreferences(
            "agentview",
            0
        ).edit().putString("origin", "http://127.0.0.1:${server.address.port}").commit()
        AppState.readOnly = readOnly
        val factory = viewModelFactory { initializer { Hub(app, SavedStateHandle()) } }
        hub = ViewModelProvider.create(models, factory)[Hub::class]
        hub.foreground = true
        hub._connected.value = true
    }

    fun show(
        events: List<ChatEvent>,
        live: LiveChat = LiveChat(CHAT, CHAT_TITLE, CWD, running = false, sessionId = CHAT, provider = "claude"),
        held: QueueHeld? = null,
        pending: List<Pending> = emptyList()
    ) {
        val store = hub.store
        store.handle(ServerMessage.Live(listOf(live)))
        store.show(CHAT)
        store.handle(
            ServerMessage.Init(
                CHAT,
                events,
                0,
                SessionInfo(CHAT, CHAT, cwd = CWD, running = live.running, provider = "claude", queueHeld = held),
                pending
            )
        )
    }

    fun close() {
        models.clear()
        server.stop(0)
        AppState.readOnly = false
    }
}

class ChatHost(private val hub: Hub, private val onBack: (() -> Unit)? = null) {
    var theme by mutableStateOf("light")

    // Without ripples: one still fading when the image is taken differs from run to run.
    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    fun Content() = AgentViewTheme(theme) {
        CompositionLocalProvider(LocalIndication provides NoRipple, LocalRippleConfiguration provides null) {
            Surface {
                ChatScreen(hub, {}, onBack)
            }
        }
    }
}

private object NoRipple : IndicationNodeFactory {
    override fun create(interactionSource: InteractionSource): DelegatableNode = object : Modifier.Node() {}
    override fun equals(other: Any?) = other === this
    override fun hashCode() = 0
}

// Events at fixed offsets from now, so day dividers and reply times read the same on every run.
class Events {
    private val base = System.currentTimeMillis() - 30_000
    private var n = 0
    private fun at() = base + 1_000L * n++

    fun user(text: String) = ChatEvent("u$n", "user", text = text, at = at())
    fun say(text: String) = ChatEvent("a$n", "assistant", text = text, at = at())
    fun use(name: String, vararg input: Pair<String, Any>) = ChatEvent(
        "t$n",
        "tool_use",
        name = name,
        input = obj(*input),
        at = at()
    )
    fun result(of: ChatEvent, text: String = "ok") = ChatEvent(
        "r$n",
        "tool_result",
        toolUseId = of.id,
        text = text,
        at = at()
    )
    fun done(cost: Double) = ChatEvent(
        "d$n",
        "result",
        tokens = TurnTokens("gpt-6-luna", output = Math.round(cost * 2e6)),
        at = at()
    )
    private fun obj(vararg kv: Pair<String, Any>) = JsonObject(
        kv.associate { (k, v) -> k to (v as? JsonArray ?: JsonPrimitive(v.toString())) }
    )
}

private val CODE_REPLY = """
    Added the greeting with a name:

    ```kotlin
    fun greet(name: String) = "Hello, ${'$'}name!"
    ```

    The tests pass.
""".trimIndent()

private fun Events.edit() = use(
    "Edit",
    "file_path" to "$CWD/$EDITED",
    "old_string" to "fun greet() = \"Hello\"",
    "new_string" to "// Greets by name.\nfun greet(name: String) = \"Hello, \$name!\""
)

fun finishedTurn(e: Events = Events()): List<ChatEvent> {
    val out = mutableListOf(e.user("Make greet take a name"))
    val read = e.use("Read", "file_path" to "$CWD/$EDITED").also { out += it }
    out += e.result(read, "fun greet() = \"Hello\"")
    val edit = e.edit().also { out += it }
    out += e.result(edit)
    val test = e.use("Bash", "command" to "./gradlew test", "description" to "Run the unit tests").also { out += it }
    out += e.result(test, "BUILD SUCCESSFUL in 4s")
    out += e.say(CODE_REPLY)
    out += e.done(0.12)
    return out
}

// A title long enough to wrap in the chat header.
const val CHAT_TITLE = "Add screen tests for the chat header, the build head and the folds on a narrow phone"
