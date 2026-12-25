package no.pradhan.agentview.nativeapp.chat.start

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.chat.composer.joinMarks
import no.pradhan.agentview.nativeapp.chat.composer.restoreUnsent
import no.pradhan.agentview.nativeapp.net.AskOption
import no.pradhan.agentview.nativeapp.net.CHECK_MODE
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.NOT_CONNECTED
import no.pradhan.agentview.nativeapp.net.NewChatInfo
import no.pradhan.agentview.nativeapp.net.Repo
import no.pradhan.agentview.nativeapp.net.StartHow
import no.pradhan.agentview.nativeapp.net.decodeOrKeep
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.sessions.Workspace
import no.pradhan.agentview.nativeapp.sessions.folderKey
import no.pradhan.agentview.nativeapp.sessions.matchesWords
import no.pradhan.agentview.nativeapp.sessions.queryWords
import java.util.UUID

// How many projects show before you search.
private const val FEW = 5

// Every project, the one used last first: by its chats, also those in a copy of it, and by its last commit without any.
fun projectsByUse(live: List<LiveChat>, ws: Workspace): List<Repo> {
    val used = (ws.saved.map { it.cwd to it.lastModified } + live.map { it.cwd to it.lastActive })
        .groupBy({ folderKey(it.first, ws.repos, ws.trees) }, { it.second })
    return ws.repos.sortedWith(
        compareByDescending<Repo> { used[it.cwd]?.max() ?: 0L }.thenByDescending { it.lastCommit }
    )
}

// The first five, or the projects that have every word in their name or folder. The ones whose name starts with the
// first word come first, then those that have it in the name. The cases are in shared/fixtures/project-list.json, for
// the desktop app too.
fun foundProjects(projects: List<Repo>, query: String): List<Repo> {
    val words = queryWords(query)
    if (words.isEmpty()) return projects.take(FEW)
    return projects.filter { matchesWords(words, it.name, it.cwd) }.sortedBy {
        val at = it.name.lowercase().indexOf(words.first())
        if (at < 0) 2 else minOf(at, 1)
    }
}

class StartChoice(val value: String, val label: String, val about: String) {
    val option get() = AskOption(label, about)
}

val PLACES = listOf(
    StartChoice("project", "In the project", "You see each change at once"),
    StartChoice("copy", "In its own copy", "It doesn’t disturb your files")
)

val WAYS = listOf(
    StartChoice("now", "Right away", "It begins as soon as you send"),
    StartChoice("plan", "Plan first", "It writes a plan and waits for your yes"),
    StartChoice("build", "Build", "For something large, task by task")
)

private const val ASK = "default"

// CHECK_MODE is Auto with a review of each turn.
val PERMISSIONS = listOf(
    StartChoice(ASK, "Ask me", "Before it changes a file or runs a command"),
    StartChoice("auto", "Auto", "It asks only for what can’t be undone"),
    StartChoice(CHECK_MODE, "I check after each answer", "It changes files freely, and you keep or undo")
)

val STYLES = listOf(
    StartChoice("Concise", "Short", "The outcome first"),
    StartChoice("Explanatory", "With reasons", "It explains its choices")
)

fun placeOf(how: StartHow) = PLACES.firstOrNull { it.value == how.place } ?: PLACES.last()

fun wayOf(how: StartHow) = WAYS.firstOrNull { it.value == how.start } ?: WAYS.first()

// Null for a mode only a running chat's menu has.
fun permissionOf(how: StartHow): StartChoice? {
    val mode = how.mode ?: "auto"
    val value = if (mode == "auto" && how.review == true) CHECK_MODE else mode
    return PERMISSIONS.firstOrNull { it.value == value }
}

fun styleOf(how: StartHow) = STYLES.firstOrNull { it.value == (how.style ?: STYLES.first().value) }

// What More says beside it: nothing while the chat asks first.
fun moreValue(how: StartHow) = permissionOf(how)?.takeIf { it.value != ASK }?.label.orEmpty()

fun permitted(c: StartChoice) =
    StartHow(mode = if (c.value == CHECK_MODE) "auto" else c.value, review = c.value == CHECK_MODE)

// The new chat as it is filled in, kept until it has started.
@Serializable
data class Fresh(
    val cwd: String? = null,
    val text: String = "",
    // The marks of its files.
    val marks: List<String> = emptyList(),
    // What was chosen here; the rest is as in the last chat of the project.
    val picked: StartHow = StartHow(),
    // Sent with these words. The same words again keep it, so a start that did arrive opens the chat it made.
    val id: String = "",
    val sent: String = "",
    // Why it did not start.
    val failed: String? = null
) {
    val words get() = joinMarks(text.trim(), marks).trim()
}

// What was done while the chat started.
class Meanwhile(val typed: String, val stop: Boolean)

class NewChatDraft(private val kv: KeyValue) {
    val state = MutableStateFlow(kv.decodeOrKeep(KEY, Fresh.serializer(), Fresh()))

    // The words on their way to the server.
    val starting = MutableStateFlow<String?>(null)

    // Null until the server said it for the project.
    val info = MutableStateFlow<NewChatInfo?>(null)

    // Rises each time the page is asked for, so the words get the keyboard also when it was open already.
    val asked = MutableStateFlow(0)

    // Typed for the chat that is starting.
    val typed = MutableStateFlow("")

    // The marks of the files for it.
    val added = MutableStateFlow(emptyList<String>())

    // Something lies over the page of the starting chat, such as the picker of a file.
    val covered = MutableStateFlow(false)
    private var stop = false

    // The text to begin with, which can depend on the project and follows it until you type.
    private var begin: ((String?) -> String)? = null

    private fun set(f: Fresh) {
        state.value = f
        kv.put(KEY, protocolJson.encodeToString(Fresh.serializer(), f))
    }

    // `project` was asked for; `here` is where a page with nothing on it begins.
    fun open(project: String?, here: String?, text: ((String?) -> String)?) {
        asked.value++
        if (starting.value != null) return
        val old = state.value
        val blank = old.words.isEmpty()
        val cwd = project ?: (if (blank) here else old.cwd ?: here)
        if (cwd != old.cwd) info.value = null
        val kept = if (blank) Fresh() else old
        begin = text.takeIf { blank }
        val given = text?.invoke(cwd).orEmpty()
        val there = given.isBlank() || old.text.contains(given.trim())
        val said = if (there) kept.text else restoreUnsent(kept.text, given)
        set(kept.copy(cwd = cwd, text = said, failed = null))
    }

    fun type(text: String) {
        if (text == state.value.text) return
        begin = null
        set(state.value.copy(text = text))
    }

    fun files(marks: List<String>) = set(state.value.copy(marks = marks))

    fun choose(how: StartHow) = set(state.value.let { it.copy(picked = how.over(it.picked)) })

    fun pick(cwd: String?) {
        val f = state.value
        if (cwd == f.cwd) return
        info.value = null
        set(f.copy(cwd = cwd, text = begin?.invoke(cwd) ?: f.text))
    }

    // What to send. Null without words, and while it already starts.
    fun start(): Fresh? {
        val f = state.value
        if (starting.value != null || f.text.isBlank()) return null
        val again = f.id.isNotEmpty() && f.sent == f.words
        val out = f.copy(id = if (again) f.id else UUID.randomUUID().toString(), sent = f.words, failed = null)
        set(out)
        typed.value = ""
        added.value = emptyList()
        stop = false
        starting.value = out.words
        return out
    }

    fun stop() {
        stop = true
    }

    // A file you are picking comes back to the page, so the page stays until then. Stop does not wait.
    suspend fun uncovered() {
        covered.first { !it || stop }
    }

    // The page is as it was, with the reason.
    fun failed(why: String) {
        val f = state.value
        val text = if (typed.value.isBlank()) f.text else restoreUnsent(typed.value, f.text)
        val marks = f.marks + added.value
        val said = if (why == NOT_CONNECTED) "Mekk can’t be reached" else why.trimEnd('.')
        set(f.copy(text = text, marks = marks, failed = said))
        starting.value = null
    }

    fun opened(): Meanwhile {
        val out = Meanwhile(joinMarks(typed.value, added.value), stop)
        begin = null
        info.value = null
        set(Fresh())
        starting.value = null
        return out
    }

    private companion object {
        const val KEY = "newChat"
    }
}
