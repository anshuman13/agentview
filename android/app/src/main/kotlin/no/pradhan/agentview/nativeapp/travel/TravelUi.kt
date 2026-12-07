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
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.askCodex
import no.pradhan.agentview.nativeapp.chat.composer.Attach
import no.pradhan.agentview.nativeapp.chat.composer.rememberAttach
import no.pradhan.agentview.nativeapp.net.READ_ONLY_SENT
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.AvIcon
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.Loading
import no.pradhan.agentview.nativeapp.ui.MenuItem
import no.pradhan.agentview.nativeapp.ui.MoreButton
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.SectionHeader
import no.pradhan.agentview.nativeapp.ui.SettingsRow
import no.pradhan.agentview.nativeapp.ui.ShowAll
import no.pradhan.agentview.nativeapp.ui.SlotText
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.TimelineRow
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.loadErrorText
import no.pradhan.agentview.nativeapp.ui.motionOff
import no.pradhan.agentview.nativeapp.ui.plural
import no.pradhan.agentview.nativeapp.ui.pushTransition
import no.pradhan.agentview.nativeapp.ui.rememberCopyText
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.tinted
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val THUMB_PX = 160

private const val FOLD = 5
private const val POLL_MS = 2500L

// A write to the Mac; false after a failure (shown as a notice, after lead when given, and passed to onError) or in a
// read-only run.
internal suspend fun Hub.travelWrite(
    failure: String? = null,
    onError: (String) -> Unit = {},
    lead: String? = null,
    block: suspend Hub.() -> Unit
): Boolean =
    if (readOnly) {
        notify(READ_ONLY_SENT)
        false
    } else {
        attempt { block() }.onFailure {
            val text = failure ?: (lead?.let { l -> "$l: " } ?: "") + loadErrorText(it.message ?: "Request failed")
            notify(text)
            onError(text)
        }.isSuccess
    }

private fun today() = LocalDate.now().toString()

// Capture lives in the header's More menu, on the list and on a trip.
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

// Travel (web/src/travel/Travel.tsx): opens on the current or next trip until Back shows the list of trips.
@Composable
fun TravelScreen(hub: Hub, onBack: () -> Unit) {
    var tick by remember { mutableIntStateOf(0) }
    val (load, reload) = rememberLoad(tick) { hub.travel.travel() }
    val data = load.data
    val reading = data?.receipts?.any { it.read == "pending" } == true
    LaunchedEffect(reading) {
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
            if (hub.travelWrite {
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
    val still = motionOff()
    var filing by remember { mutableIntStateOf(0) }
    // With no trips the server refuses a receipt, so a picked file waits here until New trip is saved.
    var held by remember { mutableStateOf(emptyList<Triple<String, String, ByteArray>>()) }
    val post: suspend (String, String, String, ByteArray) -> String? = { tripId, name, mime, bytes ->
        hub.travel.addReceipt(tripId, name, mime, bytes, slow = true)
            .onFailure { hub.notify("Receipt not added: ${it.message}") }.getOrNull()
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
                PageHeader("Travel", onBack, icon = "briefcase", hue = av.cTravel) {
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
                Box(Modifier.fillMaxSize().background(av.bg)) {
                    when {
                        data == null && load.error.isNotEmpty() -> EmptyState(
                            "Could not load trips",
                            load.error,
                            action = { Button("Retry", reload, size = ButtonSize.Sm) }
                        )
                        data == null -> Loading("Loading trips…")
                        data.trips.isEmpty() -> EmptyState(
                            "No trips yet. Add one, find one in your calendar, or add a receipt."
                        )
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

// Trips as plain rows (web TripList): active first, past trips folded under Archived.
@Composable
private fun TripList(data: TravelData, filing: Int, onOpen: (String) -> Unit) {
    var all by rememberSaveable { mutableStateOf(false) }
    var archivedOpen by rememberSaveable { mutableStateOf(false) }
    val day = today()
    val (active, archived) = splitTrips(data.trips, day)
    val row = @Composable { t: Trip ->
        TripRow(t, tripFacts(t, data.receipts.filter { it.tripId == t.id }, day)) { onOpen(t.id) }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        if (filing > 0) ListRow("Adding ${plural(filing, "receipt")}…", leading = { AvIcon("loading") })
        SectionHeader("Trips", active.size.takeIf { it > 0 }?.toString())
        if (active.isEmpty()) EmptyState("No upcoming trips")
        val shown = if (all) active else active.take(FOLD)
        shown.forEach { row(it) }
        if (shown.size < active.size) {
            ShowAll(active.size, { all = true }, Modifier.padding(horizontal = Tokens.listPad))
        }
        if (archived.isNotEmpty()) {
            SectionHeader("Archived", archived.size.toString(), archivedOpen, { archivedOpen = !archivedOpen })
            if (archivedOpen) archived.forEach { row(it) }
        }
        Spacer(Modifier.padding(bottom = Tokens.sp16))
    }
}

// A trip: briefcase, name, dates and total, the state word at the end (Now in accent).
@Composable
private fun TripRow(t: Trip, c: TripFacts, onClick: () -> Unit) {
    ListRow(
        t.name,
        tripMeta(t, c),
        leading = { AvIcon("briefcase") },
        trailing = if (c.stateText.isEmpty()) {
            null
        } else {
            { Text(c.stateText, style = Type.meta, color = if (c.state == "now") av.accentText else av.fgMuted) }
        },
        onClick = onClick
    )
}

private enum class TripPage(val title: String) { Checklist("Checklist"), Receipts("Receipts"), Notes("Notes") }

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
    val copyText = rememberCopyText()
    val scope = rememberCoroutineScope()
    var uploading by remember { mutableIntStateOf(0) }
    var editing by remember { mutableStateOf(false) }
    var homing by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var openId by remember { mutableStateOf<String?>(null) }
    var itemSheet by remember { mutableStateOf<PlanItem?>(null) }
    var addingItem by remember { mutableStateOf(false) }
    val sorted = receipts.sortedByDescending { it.addedAt }
    val attach = rememberAttach(hub, { uploading += it }, send = { name, mime, bytes ->
        if (hub.readOnly) {
            hub.notify(READ_ONLY_SENT)
            null
        } else {
            hub.travel.addReceipt(trip.id, name, mime, bytes)
                .onFailure { hub.notify("Could not add $name: ${it.message}") }.getOrNull()
        }
    }, scan = true) { reload() }
    val view = { url: String ->
        runCatching {
            ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        }.onFailure { hub.notify("No app to open it") }
    }
    val summary = {
        (
            listOf("${trip.name} (${tripDates(trip)})") + sorted.map {
                val facts = listOf(receiptMeta(it), receiptAmount(it)).filter { m -> m.isNotEmpty() }
                "- ${facts.joinToString(" · ")} ${it.merchant}".trim()
            } + "Total: ${totalsText(receipts).ifEmpty { "none" }}"
            ).joinToString("\n")
    }
    Column(Modifier.fillMaxSize()) {
        PageHeader(
            page?.title ?: trip.name,
            if (page != null) { { page = null } } else onBack,
            subtitle = tripDates(trip).takeIf {
                page == null && it.isNotEmpty()
            }?.let { dates -> { TripSubtitle(trip, dates) } }
        ) {
            MoreButton { close ->
                CaptureItems(attach, close)
                if (!hub.readOnly) {
                    MenuItem("Ask Claude", "sparkle", {
                        close()
                        hub.askCodex(
                            tripAsk(trip, receipts, home),
                            if (tripKind(trip) == "work") "work" else "personal"
                        )
                    })
                    MenuItem("Home address", "home", {
                        close()
                        homing = true
                    })
                }
                MenuItem("Edit trip", "edit", {
                    close()
                    editing = true
                })
                MenuItem("Export receipts (CSV)", "cloud-download", {
                    close()
                    view(hub.travel.exportLink(trip.id))
                })
                MenuItem("Copy summary", "copy", {
                    close()
                    copyText(summary(), "Summary")
                })
                MenuItem("Delete trip", "trash", {
                    close()
                    deleting = true
                }, danger = true)
            }
        }
        Column(Modifier.fillMaxSize().background(av.bg).verticalScroll(rememberScrollState())) {
            when (page) {
                null -> {
                    Itinerary(trip, onAdd = { addingItem = true }, onOpen = { itemSheet = it })
                    TripPages(trip, receipts, uploading) { page = it }
                }
                TripPage.Checklist -> Checklist(hub, trip)
                TripPage.Receipts -> ReceiptList(hub, sorted, uploading) { openId = it }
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
    if (addingItem) PlanItemSheet(hub, trip, null, today(), onDismiss = { addingItem = false }, onSaved = reload)
    itemSheet?.let { i -> PlanItemSheet(hub, trip, i, today(), onDismiss = { itemSheet = null }, onSaved = reload) }
    if (homing) HomeSheet(hub, home, onDismiss = { homing = false }, onSaved = reload)
    if (editing) {
        TripSheet(hub, trip, onDismiss = { editing = false }) {
            editing = false
            reload()
        }
    }
    if (deleting) {
        ConfirmDialog("Delete ${trip.name}?", "Its receipts and their files are deleted too.", "Delete", {
            deleting = false
            scope.launch {
                if (hub.travelWrite { travel.deleteTrip(trip.id) }) {
                    onBack()
                    reload()
                }
            }
        }, onDismiss = { deleting = false })
    }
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

// The dates and state under the trip name; only "Now" takes the accent.
@Composable
private fun TripSubtitle(trip: Trip, dates: String) {
    val day = today()
    Row(verticalAlignment = Alignment.CenterVertically) {
        SlotText("$dates · ")
        SlotText(tripStateText(trip, day), color = if (tripState(trip, day) == "now") av.accentText else av.fgMuted)
    }
}

@Composable
private fun Itinerary(trip: Trip, onAdd: () -> Unit, onOpen: (PlanItem) -> Unit) {
    val day = today()
    val next = if (tripState(trip, day) == "now") nextItem(trip.plan, LocalDateTime.now().format(NOW)) else null
    SectionHeader(
        "Itinerary",
        trip.plan.size.takeIf {
            it > 0
        }?.toString(),
        action = { Button("Add item", onAdd, size = ButtonSize.Sm, icon = "add") }
    )
    if (trip.plan.isEmpty()) EmptyState("No plan yet", "Find in calendar fills it in, or add an item")
    groupPlan(trip.plan).forEach { g ->
        SectionHeader(dayLabel(g.day, day))
        g.items.forEachIndexed { i, item ->
            TimelineRow(
                item.start.ifEmpty { "All day" },
                item.title,
                meta = itemMeta(item).ifEmpty { null },
                icon = KIND_ICONS[item.kind],
                last = i == g.items.lastIndex,
                selected = item === next,
                onClick = { onOpen(item) }
            )
        }
    }
}

// A tap flips the row at once and back when the save fails.
@Composable
private fun Checklist(hub: Hub, trip: Trip) {
    var flipped by remember(trip.checklist) { mutableStateOf(emptyMap<String, Boolean>()) }
    val items = trip.checklist.map { it.copy(done = flipped[it.id] ?: it.done) }
    val scope = rememberCoroutineScope()
    if (items.isEmpty()) {
        EmptyState("No checklist for this trip")
        return
    }
    items.forEach { c ->
        ListRow(
            c.text,
            leading = {
                AvIcon(if (c.done) "check" else "circle-outline")
            },
            strike = c.done,
            modifier = Modifier.semantics { stateDescription = if (c.done) "Done" else "Not done" },
            onClick = if (hub.readOnly) {
                null
            } else {
                (
                    {
                        flipped = flipped + (c.id to !c.done)
                        scope.launch {
                            if (!hub.travelWrite("Could not save the checklist") {
                                    travel.check(trip.id, c.id, !c.done)
                                }
                            ) {
                                flipped = flipped + (c.id to c.done)
                            }
                        }
                    }
                    )
            }
        )
    }
}

// Receipts newest first, the first few then Show all, and the total under them.
@Composable
private fun ReceiptList(hub: Hub, sorted: List<Receipt>, uploading: Int, onOpen: (String) -> Unit) {
    var all by rememberSaveable { mutableStateOf(false) }
    if (sorted.isEmpty() && uploading == 0) {
        EmptyState("No receipts yet", "Take a photo or add a PDF; Claude fills in the amount")
        return
    }
    Column {
        if (uploading > 0) ListRow("Uploading $uploading…", leading = { AvIcon("loading") })
        sorted.take(if (all) sorted.size else FOLD).forEach { r ->
            ListRow(
                r.merchant.ifEmpty { r.name },
                receiptMeta(r).ifEmpty { null },
                leading = { Thumb(hub, r) },
                state = { Text(receiptAmount(r), style = Type.subheadline, color = av.fg) },
                onClick = { onOpen(r.id) }
            )
        }
        if (!all && sorted.size > FOLD) {
            ShowAll(sorted.size, { all = true }, Modifier.padding(horizontal = Tokens.listPad))
        }
        if (sorted.isNotEmpty()) {
            Text(
                "Total ${totalsText(sorted).ifEmpty { "none yet" }}",
                Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
                style = Type.headline,
                color = av.fg
            )
        }
    }
}

private val NOW = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm", Locale.ROOT)

@Composable
private fun Notes(hub: Hub, trip: Trip, reload: () -> Unit) {
    var text by rememberSaveable(trip.id, trip.notes) { mutableStateOf(trip.notes) }
    val scope = rememberCoroutineScope()
    val write =
        suspend {
            if (hub.travelWrite(lead = "Notes not saved") {
                    travel.saveTrip(trip, notes = text)
                }
            ) {
                hub.notify("Notes saved")
                reload()
            }
        }
    // Leaving the page saves unsaved notes, as the web saves on blur.
    val latest by rememberUpdatedState(text to trip.notes)
    DisposableEffect(trip.id) {
        onDispose { if (latest.first != latest.second && !hub.readOnly) hub.viewModelScope.launch { write() } }
    }
    Column {
        TextField(
            text,
            { text = it },
            Modifier.fillMaxWidth().padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
            placeholder = "Booking codes, addresses",
            minLines = 8
        )
        if (text != trip.notes) {
            Row(Modifier.padding(horizontal = Tokens.listPad)) {
                Button("Save", { scope.launch { write() } }, size = ButtonSize.Sm, variant = ButtonVariant.Filled)
            }
        }
    }
}

// A small picture of a photo receipt, or a file icon for a PDF.

@Composable
private fun Thumb(hub: Hub, r: Receipt) {
    val mod = Modifier.size(Tokens.sp20).clip(RoundedCornerShape(Tokens.sp2)).background(av.sunken)
    if (!isImage(
            r
        )
    ) {
        return Box(
            Modifier.size(Tokens.sp20).clip(RoundedCornerShape(Tokens.sp2)).background(av.cTravel.tinted()),
            contentAlignment = Alignment.Center
        ) {
            AvIcon(if (r.mime == "application/pdf") "file-pdf" else "file", tint = av.cTravel)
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
