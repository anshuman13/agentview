package no.pradhan.agentview.nativeapp.travel

import android.content.Intent
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewModelScope
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.ConfirmDialog
import io.github.anshuman13.tilework.EmptyState
import io.github.anshuman13.tilework.HintLine
import io.github.anshuman13.tilework.IconBtn
import io.github.anshuman13.tilework.ListRow
import io.github.anshuman13.tilework.MenuItem
import io.github.anshuman13.tilework.MenuSeparator
import io.github.anshuman13.tilework.MoreButton
import io.github.anshuman13.tilework.MoreRow
import io.github.anshuman13.tilework.PageHeader
import io.github.anshuman13.tilework.SectionHeader
import io.github.anshuman13.tilework.SettingsRow
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.TextField
import io.github.anshuman13.tilework.TileworkIcon
import io.github.anshuman13.tilework.TimelineRow
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.motionOff
import io.github.anshuman13.tilework.palette
import io.github.anshuman13.tilework.plural
import io.github.anshuman13.tilework.pushTransition
import io.github.anshuman13.tilework.rememberCopyText
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.TellPage
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.chat.composer.Attach
import no.pradhan.agentview.nativeapp.chat.composer.rememberAttach
import no.pradhan.agentview.nativeapp.codex.ChangedElsewhere
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.sessions.metaLine
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.LoadState
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.TickRow
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.shownRows
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val THUMB_PX = 160

private const val FOLD = 5
private const val POLL_MS = 2500L

// Runs a write; a failure is said as failure, both in a notice and to onError.
internal suspend fun Hub.travelWrite(
    failure: String,
    onError: (String) -> Unit = {},
    block: suspend Hub.() -> Unit
): Boolean =
    if (readOnly) {
        notify(READ_ONLY_SENT)
        false
    } else {
        attempt { block() }.onFailure {
            notify(failure)
            onError(failure)
        }.isSuccess
    }

private fun today() = LocalDate.now().toString()

@Composable
private fun CaptureItems(attach: Attach, close: () -> Unit) {
    MenuItem("Take photo", "device-camera", {
        close()
        attach.takePhoto()
    })
    MenuItem("Choose photo", "file-media", {
        close()
        attach.choosePhoto()
    })
    MenuItem("Add file", "file", {
        close()
        attach.chooseFile()
    })
}

// Travel: opens on the current or next trip until Back shows the list of trips.
@Composable
fun TravelScreen(hub: Hub, onBack: () -> Unit) {
    var tick by remember { mutableIntStateOf(0) }
    val (load, reload) = rememberLoad(tick) { hub.travel.travel() }
    val data = load.data
    val reading = data?.receipts?.any { it.read == "pending" } == true
    WhileStarted(reading) {
        while (reading) {
            delay(POLL_MS)
            reload()
        }
    }
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    var listed by rememberSaveable { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    var finding by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val find = {
        finding = true
        scope.launch {
            var found: ScanResult? = null
            if (hub.travelWrite("Could not read the calendar") {
                    found = travel.scan()
                }
            ) {
                found?.let { hub.notify(scanText(it.added, it.updated)) }
                reload()
            }
            finding = false
        }
        Unit
    }
    val shown = (open ?: if (listed || data == null) null else nextTrip(data.trips, today())?.id)
        ?.takeIf { id -> data?.trips?.any { it.id == id } == true }
    TellPage { travelText(data?.trips.orEmpty(), shown) }
    val still = motionOff()
    var filing by remember { mutableIntStateOf(0) }
    // With no trips the server refuses a receipt, so a picked file waits here until New trip is saved.
    var held by remember { mutableStateOf(emptyList<Triple<String, String, ByteArray>>()) }
    val post: suspend (String, String, String, ByteArray) -> String? = { tripId, name, mime, bytes ->
        hub.travel.addReceipt(tripId, name, mime, bytes, slow = true)
            .onFailure { hub.notify("Could not add the receipt") }.getOrNull()
    }
    val added = { body: String ->
        val r = protocolJson.decodeFromString(Receipt.serializer(), body)
        val trip = data?.trips?.firstOrNull { it.id == r.tripId }?.name ?: "the trip"
        hub.notify("Added to $trip${if (r.read == "failed") ", could not read it" else ""}")
        reload()
    }
    val attach = rememberAttach(hub, { filing += it }, send = { name, mime, bytes ->
        if (hub.readOnly) {
            hub.notify(READ_ONLY_SENT)
            null
        } else if (data?.trips?.isEmpty() == true) {
            held = held + Triple(name, mime, bytes)
            adding = true
            null
        } else {
            post("", name, mime, bytes)
        }
    }, scan = true, onPath = added)
    val saved = { id: String ->
        adding = false
        open = id
        tick++
        val files = held
        held = emptyList()
        files.forEach { (name, mime, bytes) ->
            filing++
            hub.viewModelScope.launch { try { post(id, name, mime, bytes)?.let(added) } finally { filing-- } }
        }
    }
    // The trip pushes in from the right over the list and slides back out on back, like McpScreen.
    AnimatedContent(shown, Modifier.fillMaxSize(), transitionSpec = { pushTransition(still) }, label = "trip") { key ->
        val trip = data?.trips?.firstOrNull { it.id == key }
        if (trip != null) {
            TripView(
                hub,
                trip,
                data.receipts.filter { it.tripId == trip.id },
                data.home,
                onBack = {
                    open = null
                    listed = true
                },
                reload = reload
            )
        } else {
            Column(Modifier.fillMaxSize()) {
                PageHeader("Travel", onBack = onBack) {
                    if (data != null) {
                        IconBtn("add", "New trip", { adding = true })
                        MoreButton { close ->
                            MenuItem(if (finding) "Reading calendar…" else "Find in calendar", "calendar", {
                                close()
                                find()
                            }, enabled = !finding)
                            CaptureItems(attach, close)
                        }
                    }
                }
                Box(Modifier.fillMaxSize().background(palette.bg)) {
                    when {
                        data == null -> LoadState("the trips", load, reload)
                        data.trips.isEmpty() -> EmptyState("No trips yet", small = false, action = {
                            Button("New trip", { adding = true }, variant = ButtonVariant.Filled)
                        })
                        else -> TripList(data, filing) { open = it }
                    }
                }
            }
        }
    }
    if (adding) {
        TripSheet(hub, null, onDismiss = {
            adding = false
            held = emptyList()
        }, onSaved = saved)
    }
}

// The current and coming trips, then the past ones behind a line.
@Composable
private fun TripList(data: TravelData, filing: Int, onOpen: (String) -> Unit) {
    var all by rememberSaveable { mutableStateOf(false) }
    var past by rememberSaveable { mutableStateOf(false) }
    val day = today()
    val (active, archived) = splitTrips(data.trips, day)
    val few = shownRows(active.size, all, FOLD)
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        if (filing > 0) HintLine("Adding ${plural(filing, "receipt")}…")
        if (active.isEmpty()) HintLine("No upcoming trips")
        active.take(few).forEach { t ->
            val state = tripStateText(t, day).ifEmpty { null }
            ItemRow(t.name, { onOpen(t.id) }, RowLead.None, line = tripDates(t), time = state)
        }
        if (few < active.size) MoreRow("Show ${active.size - few} more", { all = true }, start = Tokens.listPad)
        if (archived.isNotEmpty() && !past) {
            MoreRow("Show ${plural(archived.size, "past trip")}", { past = true }, start = Tokens.listPad)
        }
        if (past) {
            SectionHeader("Past trips")
            archived.forEach { t ->
                val facts = tripFacts(t, data.receipts.filter { it.tripId == t.id }, day)
                ItemRow(t.name, { onOpen(t.id) }, RowLead.None, line = tripMeta(t, facts))
            }
        }
        Spacer(Modifier.padding(bottom = Tokens.sp16))
    }
}

private enum class TripPage(val title: String) { Checklist("Checklist"), Receipts("Receipts"), Notes("Notes") }

// What stands over a trip's page.
private enum class TripOver { Edit, Home, Delete, NewItem }

@Composable
private fun TripView(
    hub: Hub,
    trip: Trip,
    receipts: List<Receipt>,
    home: String,
    onBack: () -> Unit,
    reload: () -> Unit
) {
    var page by rememberSaveable(trip.id) { mutableStateOf<TripPage?>(null) }
    BackHandler { if (page != null) page = null else onBack() }
    val ctx = LocalContext.current
    var uploading by remember { mutableIntStateOf(0) }
    var over by remember { mutableStateOf<TripOver?>(null) }
    var openId by remember { mutableStateOf<String?>(null) }
    var itemSheet by remember { mutableStateOf<PlanItem?>(null) }
    val sorted = receipts.sortedByDescending { it.addedAt }
    val attach = rememberAttach(hub, { uploading += it }, send = { name, mime, bytes ->
        if (hub.readOnly) {
            hub.notify(READ_ONLY_SENT)
            null
        } else {
            hub.travel.addReceipt(trip.id, name, mime, bytes)
                .onFailure { hub.notify("Could not add $name") }.getOrNull()
        }
    }, scan = true) { reload() }
    val view = { url: String ->
        if (runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }.isFailure) {
            hub.notify("No app to open it")
        }
    }
    Column(Modifier.fillMaxSize()) {
        PageHeader(
            page?.title ?: trip.name,
            onBack = if (page != null) { { page = null } } else onBack,
            subtitle = if (page == null) tripSubtitle(trip) else null
        ) {
            if (page == null || page == TripPage.Receipts) {
                MoreButton(label = "Add", icon = "add") { close ->
                    if (page == null) {
                        MenuItem("Plan item", "calendar", {
                            close()
                            over = TripOver.NewItem
                        })
                    }
                    CaptureItems(attach, close)
                }
            }
            if (page == null) MoreButton { close -> TripMenu(hub, trip, sorted, home, view, close) { over = it } }
        }
        Column(Modifier.fillMaxSize().background(palette.bg).verticalScroll(rememberScrollState())) {
            when (page) {
                null -> {
                    Itinerary(trip, onAdd = { over = TripOver.NewItem }, onOpen = { itemSheet = it })
                    TripPages(trip, receipts, uploading) { page = it }
                }
                TripPage.Checklist -> Checklist(hub, trip)
                TripPage.Receipts -> ReceiptList(hub, sorted, uploading, attach.takePhoto) { openId = it }
                TripPage.Notes -> Notes(hub, trip, reload)
            }
            Spacer(Modifier.padding(bottom = Tokens.sp16))
        }
    }
    sorted.firstOrNull { it.id == openId }?.let { r ->
        ReceiptSheet(hub, r, onOpen = {
            view(hub.travel.fileLink(r.id))
        }, onDismiss = { openId = null }, onSaved = reload)
    }
    itemSheet?.let { i -> PlanItemSheet(hub, trip, i, today(), onDismiss = { itemSheet = null }, onSaved = reload) }
    over?.let { TripOverlay(hub, trip, home, it, reload, onDelete = onBack) { over = null } }
}

@Composable
private fun TripOverlay(
    hub: Hub,
    trip: Trip,
    home: String,
    over: TripOver,
    reload: () -> Unit,
    onDelete: () -> Unit,
    onDismiss: () -> Unit
) = when (over) {
    TripOver.NewItem -> PlanItemSheet(hub, trip, null, today(), onDismiss, reload)
    TripOver.Home -> HomeSheet(hub, home, onDismiss, reload)
    TripOver.Edit -> TripSheet(hub, trip, onDismiss) {
        onDismiss()
        reload()
    }
    TripOver.Delete ->
        ConfirmDialog(
            "Delete ${trip.name}?",
            "Its receipts and their files are deleted too.",
            "Delete",
            {
                hub.viewModelScope.launch {
                    if (hub.travelWrite("Could not delete the trip") { travel.deleteTrip(trip.id) }) {
                        onDelete()
                        reload()
                    }
                }
            },
            onDismiss = onDismiss
        )
}

@Composable
private fun TripMenu(
    hub: Hub,
    trip: Trip,
    receipts: List<Receipt>,
    home: String,
    view: (String) -> Unit,
    close: () -> Unit,
    onOver: (TripOver) -> Unit
) {
    val copyText = rememberCopyText()
    val item = @Composable { text: String, icon: String, danger: Boolean, run: () -> Unit ->
        MenuItem(text, icon, {
            close()
            run()
        }, danger = danger)
    }
    if (!hub.readOnly) {
        item("Ask the agent", "sparkle", false) {
            hub.askCodex(tripAsk(trip, receipts, home), if (tripKind(trip) == "work") "work" else "personal")
        }
    }
    item("Edit trip", "edit", false) { onOver(TripOver.Edit) }
    if (!hub.readOnly) item("Home address", "home", false) { onOver(TripOver.Home) }
    item("Copy summary", "copy", false) { copyText(tripSummary(trip, receipts), "Summary") }
    if (receipts.isNotEmpty()) {
        item("Export receipts (CSV)", "cloud-download", false) { view(hub.travel.exportLink(trip.id)) }
    }
    MenuSeparator()
    item("Delete trip", "trash", true) { onOver(TripOver.Delete) }
}

private fun tripSummary(trip: Trip, receipts: List<Receipt>): String {
    val lines = receipts.map {
        val facts = listOf(receiptMeta(it), receiptAmount(it)).filter { m -> m.isNotEmpty() }
        "- ${facts.joinToString(" · ")} ${it.merchant}".trim()
    }
    val total = "Total: ${totalsText(receipts).ifEmpty { "none" }}"
    return (listOf("${trip.name} (${tripDates(trip)})") + lines + total).joinToString("\n")
}

// The rows under the itinerary, each opening its own page (web TripOverview).
@Composable
private fun TripPages(trip: Trip, receipts: List<Receipt>, uploading: Int, onPage: (TripPage) -> Unit) {
    val openChecks = trip.checklist.count { !it.done }
    val receiptValue = when {
        uploading > 0 -> "Uploading $uploading…"
        receipts.isNotEmpty() -> totalsText(receipts).ifEmpty { receipts.size.toString() }
        else -> null
    }
    Column(Modifier.padding(top = Tokens.sp8)) {
        SettingsRow("Checklist", value = openChecks.takeIf { it > 0 }?.toString(), onClick = {
            onPage(TripPage.Checklist)
        })
        SettingsRow("Receipts", value = receiptValue, onClick = { onPage(TripPage.Receipts) })
        SettingsRow("Notes", hint = trip.notes.lineSequence().first().ifEmpty { null }, onClick = {
            onPage(TripPage.Notes)
        })
    }
}

private fun tripSubtitle(trip: Trip): (@Composable () -> Unit)? {
    val dates = tripDates(trip).ifEmpty { return null }
    return { Text(metaLine(dates, tripStateText(trip, today())), style = Type.subheadline, color = palette.fgMuted) }
}

@Composable
private fun Itinerary(trip: Trip, onAdd: () -> Unit, onOpen: (PlanItem) -> Unit) {
    val day = today()
    val next = if (tripState(trip, day) == "now") nextItem(trip.plan, LocalDateTime.now().format(NOW)) else null
    if (trip.plan.isEmpty()) EmptyState("No plan yet", action = { Button("Add item", onAdd) })
    groupPlan(trip.plan).forEach { g ->
        SectionHeader(dayLabel(g.day, day))
        g.items.forEachIndexed { i, item ->
            TimelineRow(
                item.start.ifEmpty { "All day" },
                item.title,
                meta = metaLine(if (item === next) "Next" else null, itemMeta(item)).ifEmpty { null },
                icon = KIND_ICONS[item.kind],
                last = i == g.items.lastIndex,
                onClick = { onOpen(item) }
            )
        }
    }
}

@Composable
private fun Checklist(hub: Hub, trip: Trip) {
    var flipped by remember(trip.checklist) { mutableStateOf(emptyMap<String, Boolean>()) }
    val scope = rememberCoroutineScope()
    if (trip.checklist.isEmpty()) EmptyState("No checklist for this trip", small = false)
    trip.checklist.forEach { c ->
        val done = flipped[c.id] ?: c.done
        val toggle = {
            flipped = flipped + (c.id to !done)
            scope.launch {
                val ok = hub.travelWrite("Could not save the checklist") { travel.check(trip.id, c.id, !done) }
                if (!ok) flipped = flipped + (c.id to done)
            }
            Unit
        }
        TickRow(c.text, done, toggle)
    }
}

@Composable
private fun ReceiptList(
    hub: Hub,
    sorted: List<Receipt>,
    uploading: Int,
    onPhoto: () -> Unit,
    onOpen: (String) -> Unit
) {
    var all by rememberSaveable { mutableStateOf(false) }
    if (uploading > 0) HintLine("Adding ${plural(uploading, "receipt")}…")
    if (sorted.isEmpty()) {
        if (uploading == 0) {
            EmptyState("No receipts yet", small = false, action = {
                Button("Take photo", onPhoto, variant = ButtonVariant.Filled)
            })
        }
        return
    }
    Column {
        val few = shownRows(sorted.size, all, FOLD)
        sorted.take(few).forEach { r ->
            ListRow(
                r.merchant.ifEmpty { r.name },
                receiptMeta(r).ifEmpty { null },
                leading = { Thumb(hub, r) },
                state = { Text(receiptAmount(r), style = Type.subheadline, color = palette.fgMuted) },
                onClick = { onOpen(r.id) }
            )
        }
        if (few < sorted.size) MoreRow("Show ${sorted.size - few} more", { all = true }, start = Tokens.listPad)
        SettingsRow("Total", value = totalsText(sorted).ifEmpty { "None yet" })
    }
}

private val NOW = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm", Locale.ROOT)

// Outlives the page, since leaving it saves too.
private fun Hub.saveNote(trip: String, note: TripNote, saved: () -> Unit) {
    if (!note.waits) return
    viewModelScope.launch {
        var mine = true
        val sent = travelWrite("Could not save the notes") {
            mine = note.save { text, was -> travel.saveNotes(trip, text, was) }
        }
        if (!sent) return@launch
        notify(if (mine) "Notes saved" else "The note was changed on the Mac too. Notes shows both.")
        saved()
    }
}

@Composable
private fun Notes(hub: Hub, trip: Trip, reload: () -> Unit) {
    val again by rememberUpdatedState(reload)
    val save = { note: TripNote -> hub.saveNote(trip.id, note) { again() } }
    val note = rememberSaveable(
        trip.id,
        saver = listSaver<TripNote, String>(
            { listOf(it.typed, it.base) },
            { (typed, base) -> TripNote(hub.unsaved, trip.id, trip.notes, typed to base, save) }
        )
    ) { TripNote(hub.unsaved, trip.id, trip.notes, onChoice = save) }
    LaunchedEffect(trip.notes) { note.follow(trip.notes) }
    DisposableEffect(note) { onDispose { if (!hub.readOnly) save(note) } }
    Column {
        TextField(
            note.typed,
            note::type,
            Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
            placeholder = "Booking codes, addresses",
            minLines = 8
        )
        ChangedElsewhere(note, Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4))
        if (note.waits) {
            Row(Modifier.padding(horizontal = Tokens.listPad)) {
                Button("Save", { save(note) }, variant = ButtonVariant.Filled)
            }
        }
    }
}

// A small picture of a photo receipt, or a file icon for a PDF.
@Composable
private fun Thumb(hub: Hub, r: Receipt) {
    val mod = Modifier.size(Tokens.sp20).clip(RoundedCornerShape(Tokens.sp2)).background(palette.sunken)
    if (!isImage(
            r
        )
    ) {
        return Box(
            Modifier.size(Tokens.sp20).clip(RoundedCornerShape(Tokens.sp2)).background(palette.sunken),
            contentAlignment = Alignment.Center
        ) {
            TileworkIcon(if (r.mime == "application/pdf") "file-pdf" else "file", tint = palette.fgMuted)
        }
    }
    val img by produceState<ImageBitmap?>(null, r.id) { value = receiptImage(hub, r.id, THUMB_PX) }
    Box(mod) { img?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) } }
}

internal suspend fun receiptImage(hub: Hub, id: String, maxPx: Int): ImageBitmap? = withContext(Dispatchers.IO) {
    attempt {
        val bytes = hub.travel.file(id)
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxPx) sample *= 2
        BitmapFactory.decodeByteArray(
            bytes,
            0,
            bytes.size,
            BitmapFactory.Options().apply {
                inSampleSize = sample
            }
        )?.asImageBitmap()
    }.getOrNull()
}
