package no.pradhan.agentview.nativeapp.sessions

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.archive
import no.pradhan.agentview.nativeapp.app.hub.closeChat
import no.pradhan.agentview.nativeapp.app.hub.markUnread
import no.pradhan.agentview.nativeapp.app.hub.nest
import no.pradhan.agentview.nativeapp.app.hub.pin
import no.pradhan.agentview.nativeapp.app.hub.rename
import no.pradhan.agentview.nativeapp.app.hub.resume
import no.pradhan.agentview.nativeapp.app.hub.retryTurn
import no.pradhan.agentview.nativeapp.app.hub.section
import no.pradhan.agentview.nativeapp.app.hub.setMuted
import no.pradhan.agentview.nativeapp.chat.FindRequest
import no.pradhan.agentview.nativeapp.chat.RenameDialog
import no.pradhan.agentview.nativeapp.chat.composer.LocalCardChat
import no.pradhan.agentview.nativeapp.chat.composer.PendingCard
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.codex.autopilot.RunBadge
import no.pradhan.agentview.nativeapp.codex.autopilot.RunBadgeView
import no.pradhan.agentview.nativeapp.codex.autopilot.runBadge
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.LiveRun
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.net.asked
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Badge
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Chevron
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.CopyText
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MenuSeparator
import no.pradhan.agentview.nativeapp.ui.Mono
import no.pradhan.agentview.nativeapp.ui.SearchField
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.StateIcon
import no.pradhan.agentview.nativeapp.ui.SwipeLabel
import no.pradhan.agentview.nativeapp.ui.SwipeRow
import no.pradhan.agentview.nativeapp.ui.SwipeSide
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.nameHue
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.ui.tinted

@Composable
fun rememberChatRows(hub: Hub, dialogs: SessionDialogs, onOpen: () -> Unit): ChatRows {
    val live by hub.store.state.select { it.live }
    val shownId by hub.store.state.select { it.shownId }
    val ws by hub.workspace.collectAsStateWithLifecycle()
    val muted by hub.muted.collectAsStateWithLifecycle()
    val saved = remember(ws.saved) { rowsById(ws.saved) }
    val scope = rememberCoroutineScope()
    val copyText = rememberCopyText()
    val menu = remember { mutableStateOf<String?>(null) }
    val open = rememberUpdatedState(onOpen)
    return remember(
        live,
        ws,
        saved,
        muted,
        shownId,
        dialogs
    ) {
        ChatRows(
            hub, { open.value() }, live, ws, saved,
            rowPins(
                ws,
                saved
            ).toSet(),
            muted, shownId, dialogs, scope, copyText, menu
        )
    }
}

class SessionDialogs {
    var renaming by mutableStateOf<Pair<String, String>?>(null)
    var archiving by mutableStateOf<Pair<String, String>?>(null)
    var closing by mutableStateOf<LiveChat?>(null)
    var nesting by mutableStateOf<String?>(null)
    var sectioning by mutableStateOf<String?>(null)

    @Composable
    fun Show(hub: Hub) {
        nesting?.let { id -> NestSheet(hub, id) { nesting = null } }
        sectioning?.let { id -> SectionSheet(hub, id) { sectioning = null } }
        renaming?.let { (id, title) ->
            RenameDialog(
                title,
                onSave = { hub.rename(id, it) },
                onDismiss = { renaming = null }
            )
        }
        archiving?.let { (id, title) ->
            ConfirmDialog(
                "Archive this chat?",
                "$title\n\nYou can restore it from the bin for 7 days.",
                "Archive",
                { hub.archive(id) }
            ) { archiving = null }
        }
        closing?.let { c ->
            ConfirmDialog(
                "Close this chat?",
                "${c.title}\n\nThe agent is still working on it and will stop. The transcript is kept.",
                "Close",
                { hub.closeChat(c.id) }
            ) { closing = null }
        }
    }
}

// Nest under: the other chats as a searchable list, folder on the right.
@Composable
private fun NestSheet(hub: Hub, id: String, onDismiss: () -> Unit) {
    var query by remember { mutableStateOf("") }
    val chats by hub.workspace.collectAsStateWithLifecycle()
    Sheet(onDismiss, "Nest under") {
        SearchField(query, { query = it }, "Search chats")
        nestTargets(chats.saved, id, query).take(NEST_TARGETS_MAX).forEach { c ->
            ListRow(
                c.title.ifBlank { "Untitled" },
                AnnotatedString(c.cwd.substringAfterLast('/')),
                lines = 1,
                metaLines = 1,
                onClick = {
                    hub.nest(id, c.sessionId)
                    onDismiss()
                }
            )
        }
    }
}

// Move to section: the other sections with counts, and New section from the typed name.
@Composable
private fun SectionSheet(hub: Hub, id: String, onDismiss: () -> Unit) {
    var query by remember { mutableStateOf("") }
    val chats by hub.workspace.collectAsStateWithLifecycle()
    val (list, fresh) = sectionChoices(chats.saved, chats.saved.firstOrNull { it.sessionId == id }?.section, query)
    Sheet(onDismiss, "Move to section") {
        SearchField(query, { query = it }, "Section name")
        list.filter { query.isBlank() || it.first.contains(query.trim(), ignoreCase = true) }.forEach { (name, n) ->
            ListRow(
                name,
                AnnotatedString(n.toString()),
                lines = 1,
                metaLines = 1,
                onClick = {
                    hub.section(id, name)
                    onDismiss()
                }
            )
        }
        fresh?.let { n ->
            ListRow(
                "New section \"$n\"",
                leading = { AvIcon("add", tint = av.fgMuted) },
                onClick = {
                    hub.section(id, n)
                    onDismiss()
                }
            )
        }
    }
}

class ChatRows(
    val hub: Hub,
    val onOpen: () -> Unit,
    val live: List<LiveChat>,
    val ws: Workspace,
    val saved: Map<String, SavedSession>,
    private val pins: Set<String>,
    private val muted: Set<String>,
    private val shownId: String?,
    private val dialogs: SessionDialogs,
    private val scope: CoroutineScope,
    private val copyText: CopyText,
    private val opening: MutableState<String?>,
) {
    val seen get() = ws.seen

    private fun actions(sessionId: String?, title: String, liveChat: LiveChat?, state: ChatState? = null): RowActions {
        val busy = liveChat?.let { it.running || it.pending > 0 } == true
        return RowActions(
            onRetry = liveChat?.takeIf { state == ChatState.Failed && !hub.readOnly }?.let { c ->
                {
                    hub.open(
                        c.id
                    )
                    hub.retryTurn(c.id)
                }
            },
            pinned = sessionId != null && sessionId in pins,
            onPin = { sessionId?.let { hub.pin(it, it !in pins) } },
            onRename = { sessionId?.let { dialogs.renaming = it to title } },
            onNest = { sessionId?.let { dialogs.nesting = it } },
            onUnnest = sessionId?.takeIf { saved[it]?.nestedIn != null }?.let { id -> { hub.nest(id, "") } },
            onSection = { sessionId?.let { dialogs.sectioning = it } },
            onUnsection = sessionId?.takeIf { saved[it]?.section != null }?.let { id -> { hub.section(id, "") } },
            onClose = liveChat?.let { c -> { if (busy) dialogs.closing = c else hub.closeChat(c.id) } },
            onArchive = { sessionId?.let { dialogs.archiving = it to title } },
            canPin = sessionId != null,
            onUnread = { sessionId?.let { hub.markUnread(it) } },
            muted = sessionId != null && sessionId in muted,
            onMute = { sessionId?.let { hub.setMuted(it, it !in muted) } },
            onLink = {
                sessionId?.let {
                    copyText("${hub.origin.value}/?session=$it", "Link")
                }
            },
            onSwipePin = sessionId?.takeIf { !hub.readOnly }?.let { id -> { hub.pin(id, id !in pins, undo = true) } },
            onSwipeArchive = sessionId?.takeIf { !hub.readOnly && !busy }?.let { id ->
                {
                    dialogs.archiving = id to title
                }
            },
        )
    }

    fun openSaved(sessionId: String, find: FindRequest? = null) {
        scope.launch {
            hub.findRequest.value = find
            if (hub.openSaved(sessionId)) onOpen() else hub.findRequest.value = null
        }
    }

    @Composable
    fun Row(item: ChatItem) {
        if (item.live != null) LiveRow(item.live) else SavedRow(item.saved!!)
    }

    @Composable
    fun LiveRow(c: LiveChat) {
        val s = c.sessionId?.let { saved[it] }
        val live = buildsState(live, s?.buildMembers, s?.ownIds().orEmpty())
        val builds = rememberChatBuilds(hub, s?.sessionId, s?.buildMembers, live)
        val state = chatState(c, s, seen, live)
        val id = saved.rowId(c.sessionId)
        var open by remember(c.id) { mutableStateOf(false) }
        // Claude.app's hover card on a waiting row, as a sheet: the row menu's Answer replies in place.
        val asked = c.asked?.takeIf { !hub.readOnly && c.id != shownId }
        var asking by remember(c.id) { mutableStateOf(false) }
        if (asking && asked != null) {
            Sheet({ asking = false }, c.title.ifBlank { "Untitled" }, full = false) {
                CompositionLocalProvider(LocalCardChat provides c.id) { PendingCard(asked, "", hub) }
            }
        }
        Column {
            ChatRow(
                title = c.title.ifBlank { "Untitled" },
                at = maxOf(c.lastActive, s?.lastModified ?: 0),
                state = state,
                selected = c.id == shownId,
                actions = actions(id, s?.title?.ifBlank { null } ?: c.title, c, state),
                fold = Fold(builds, open) { open = !open },
                live = LiveExtras(
                    c.run,
                    onResume = if (c.stalled) ({ hub.resume(c.id) }) else null,
                    onAnswer = if (asked != null) ({ asking = true }) else null
                ),
                onClick = {
                    hub.open(c.id)
                    onOpen()
                },
            )
            if (open) BuildRows(hub, builds, onOpen)
            id?.let { NestedRows(it) }
        }
    }

    @Composable
    fun SavedRow(s: SavedSession) {
        val live = buildsState(live, s.buildMembers, s.ownIds())
        val builds = rememberChatBuilds(hub, s.sessionId, s.buildMembers, live)
        var open by remember(s.sessionId) { mutableStateOf(false) }
        Column {
            ChatRow(
                title = (if (opening.value == s.sessionId) "Opening… " else "") + s.title.ifBlank { "Untitled" },
                at = s.lastModified,
                state = chatState(null, s, seen, live),
                selected = false,
                actions = actions(s.sessionId, s.title, null),
                fold = Fold(builds, open) { open = !open },
                onClick = {
                    scope.launch {
                        opening.value = s.sessionId
                        if (hub.openSaved(s.sessionId)) onOpen()
                        opening.value = null
                    }
                },
            )
            if (open) BuildRows(hub, builds, onOpen)
            NestedRows(s.sessionId)
        }
    }

    private val nested by lazy { nestedRows(ws.saved) }

    // The chats nested under a row, indented below it; a tap opens one.
    @Composable
    private fun NestedRows(parent: String) {
        nested[parent]?.forEach { c ->
            Box(Modifier.padding(start = Tokens.sp16)) {
                ListRow(
                    c.title.ifBlank { "Untitled" },
                    lines = 1,
                    leading = { AvIcon("indent", tint = av.fgMuted) },
                    trailing = { RowAge(c.lastModified) },
                    onClick = { openSaved(c.sessionId) },
                    menu = if (hub.readOnly) {
                        null
                    } else {
                        { close ->
                            MenuItem(
                                "Un-nest",
                                "debug-step-out",
                                {
                                    close()
                                    hub.nest(c.sessionId, "")
                                }
                            )
                        }
                    }
                )
            }
        }
    }
}

class RowActions(
    val pinned: Boolean,
    val canPin: Boolean,
    val onPin: () -> Unit,
    val onRename: () -> Unit,
    val onClose: (() -> Unit)?,
    val onArchive: () -> Unit,
    val onUnread: () -> Unit = {
    },
    val muted: Boolean = false,
    val onMute: () -> Unit = {
    },
    val onLink: () -> Unit = {
    },
    val onRetry: (() -> Unit)? = null,
    val onSwipePin: (() -> Unit)? = null,
    val onSwipeArchive: (() -> Unit)? = null,
    val onNest: () -> Unit = {
    },
    val onUnnest: (() -> Unit)? = null,
    val onSection: () -> Unit = {},
    val onUnsection: (() -> Unit)? = null
)

@Composable
fun RepoRow(g: RepoGroup, seen: Map<String, Long>, live: List<LiveChat>, onClick: () -> Unit) {
    val glance = groupGlance(g, seen, live)
    val chats = g.open.size + g.recent.size
    val meta = when {
        chats == 0 -> "No chats"
        g.open.isNotEmpty() -> metaLine("${g.open.size} open", since(g.last))
        else -> metaLine(plural(chats, "chat"), since(g.last))
    }
    ListRow(g.name, meta, leading = { RepoMark(g.name) }, onClick = onClick, trailing = {
        folderBadge(
            glance
        )?.let { Badge("${it.count}", BadgeTone.New, Modifier.semantics { contentDescription = it.label }) }
        Chevron()
    })
}

// A coloured tile with the repo's first letter, the colour fixed by the name.
@Composable
private fun RepoMark(name: String) {
    val hue = nameHue(name, av)
    Box(
        Modifier.size(Tokens.leadWidth + Tokens.sp2).clip(RoundedCornerShape(Tokens.radiusSm)).background(hue.tinted()),
        contentAlignment = Alignment.Center
    ) {
        Text(name.trimStart('.', '_', '-').take(1).uppercase(), style = Type.label, color = hue)
    }
}

internal fun boldIf(on: Boolean, title: String): CharSequence = if (on) {
    buildAnnotatedString {
        withStyle(
            SpanStyle(fontWeight = FontWeight.SemiBold)
        ) { append(title) }
    }
} else {
    title
}

@Composable
private fun ChatRow(
    title: String,
    at: Long,
    state: ChatState?,
    selected: Boolean,
    actions: RowActions,
    fold: Fold,
    onClick: () -> Unit,
    live: LiveExtras? = null
) {
    val run = live?.run
    val badge = run?.let { runBadge(it) }
    val shown = if (badge == RunBadge.Needs) ChatState.Needs else state
    val row = ChatRowLook(title, at, shown, selected, run, badge, fold)
    val body = @Composable {
        Box(
            Modifier.background(av.groupCard)
        ) { ChatListRow(row, actions, onClick, live?.onResume, live?.onAnswer) }
    }
    if (actions.onSwipePin == null) return body()
    SwipeRow(
        onStart = actions.onSwipePin,
        onEnd = actions.onSwipeArchive,
        background = { side ->
            when (side) {
                SwipeSide.Start -> SwipeLabel(
                    av.accentSoft,
                    if (actions.pinned) "pinned" else "pin",
                    if (actions.pinned) "Unpin" else "Pin",
                    av.onSecondaryContainer,
                    start = true
                )
                SwipeSide.End -> SwipeLabel(av.errContainer, "archive", "Archive", av.onErrContainer)
                SwipeSide.None -> SwipeLabel(av.groupCard)
            }
        },
        content = body,
    )
}

@Immutable
internal class ChatRowLook(
    val title: String,
    val at: Long,
    val shown: ChatState?,
    val selected: Boolean,
    val run: LiveRun?,
    val badge: RunBadge?,
    val fold: Fold,
)

@Composable
internal fun ChatListRow(
    row: ChatRowLook,
    actions: RowActions,
    onClick: () -> Unit,
    onResume: (() -> Unit)?,
    onAnswer: (() -> Unit)?
) {
    // Like Slack's unread channels, a chat with a reply or question you have not opened has a bold title.
    val unread = row.shown == ChatState.Done || row.shown == ChatState.Needs
    ListRow(
        boldIf(unread, row.title),
        null, lines = 1, selected = row.selected, onClick = onClick,
        onLongClick = if (actions.canPin) actions.onRename else null,
        leading = { StateIcon(row.shown?.row()) }, leadMin = Tokens.sp4,
        state = rowState(row, actions.muted),
        trailing = { RowAge(row.at) },
        menu = { close ->
            if (onAnswer != null) {
                MenuItem("Answer", "comment", {
                    close()
                    onAnswer()
                })
            }
            actions.onRetry?.let { r ->
                MenuItem("Retry", "refresh", {
                    close()
                    r()
                })
            }
            if (onResume != null) {
                MenuItem("Resume", "play", {
                    close()
                    onResume()
                })
            }
            if (actions.canPin) {
                MenuItem(
                    if (actions.pinned) "Unpin" else "Pin",
                    if (actions.pinned) "pinned" else "pin",
                    {
                        close()
                        actions.onPin()
                    }
                )
            }
            if (actions.canPin && row.shown == null && !row.selected) {
                MenuItem(
                    "Mark as unread",
                    "mail",
                    {
                        close()
                        actions.onUnread()
                    }
                )
            }
            if (actions.canPin) {
                MenuItem(
                    if (actions.muted) "Unmute" else "Mute",
                    if (actions.muted) "bell" else "bell-slash",
                    {
                        close()
                        actions.onMute()
                    }
                )
            }
            if (actions.canPin) {
                MenuItem("Copy link", "link", {
                    close()
                    actions.onLink()
                })
            }
            if (actions.canPin) {
                MenuItem("Rename", "edit", {
                    close()
                    actions.onRename()
                })
            }
            if (actions.canPin) {
                MenuItem("Nest under…", "indent", {
                    close()
                    actions.onNest()
                })
            }
            actions.onUnnest?.let { u ->
                MenuItem("Un-nest", "debug-step-out", {
                    close()
                    u()
                })
            }
            if (actions.canPin) {
                MenuItem("Move to section…", "list-tree", {
                    close()
                    actions.onSection()
                })
            }
            actions.onUnsection?.let { u ->
                MenuItem("Remove from section", "close", {
                    close()
                    u()
                })
            }
            actions.onClose?.let { c ->
                MenuItem("Close chat", "close", {
                    close()
                    c()
                })
            }
            if (actions.canPin) {
                MenuSeparator()
                MenuItem(
                    "Archive",
                    "archive",
                    {
                        close()
                        actions.onArchive()
                    },
                    danger = true
                )
            }
        },
    )
}

private const val NEST_TARGETS_MAX = 50

// What only an open chat's row has: its loop run, Resume when stalled, Answer when it asks.
class LiveExtras(val run: LiveRun?, val onResume: (() -> Unit)? = null, val onAnswer: (() -> Unit)? = null)

// The trailing slot: the builds' one state icon and twistie, else the loop run, else the muted bell.
private fun rowState(row: ChatRowLook, muted: Boolean): (@Composable RowScope.() -> Unit)? {
    val folded = row.fold.builds.state
    val run = row.run
    val badge = row.badge
    return when {
        folded != null -> {
            {
                StateIcon(folded)
                IconBtn(
                    if (row.fold.open) "chevron-down" else "chevron-right",
                    if (row.fold.open) "Hide builds" else "Show builds",
                    row.fold.onTwistie
                )
            }
        }
        run != null && badge != null && badge != RunBadge.Needs -> {
            { RunBadgeView(badge, run) }
        }
        muted -> {
            { AvIcon("bell-slash", tint = av.fgMuted) }
        }
        else -> null
    }
}

// The age at the end of a Sessions row in the muted mono style: "now", "49m", "3h" (web RowAge).
@Composable
internal fun RowAge(t: Long) = Text(rowAge(t, System.currentTimeMillis()), style = rowAgeStyle(), color = av.fgMuted)

@Composable
internal fun rowAgeStyle() = Mono.copy(fontSize = Type.meta.fontSize, lineHeight = Type.meta.lineHeight)
