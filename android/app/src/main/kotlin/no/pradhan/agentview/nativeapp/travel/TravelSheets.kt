package no.pradhan.agentview.nativeapp.travel

import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonSize
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.DateDialog
import no.pradhan.agentview.nativeapp.ui.FactRow
import no.pradhan.agentview.nativeapp.ui.FormSheet
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextField
import no.pradhan.agentview.nativeapp.ui.TimeDialog
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.av
import java.time.LocalDate
import java.time.LocalTime
import java.util.Locale

private const val FULL_PX = 1600
private const val CURRENCY_CHARS = 3
private const val CURRENCY_W_STEPS = 22
private const val MORNING = 9
private const val NOT_SET = "Not set"

internal fun idJson(id: String) = buildJsonObject { put("id", id) }.toString()

internal fun checkJson(trip: String, id: String, done: Boolean) = buildJsonObject {
    put("trip", trip)
    put("id", id)
    put("done", done)
}.toString()

// What the form changed, so a change made elsewhere to the rest of the trip stays.
internal fun tripJson(old: Trip, new: Trip) = buildJsonObject {
    if (old.id.isNotEmpty()) put("id", old.id)
    if (old.id.isEmpty() || new.name != old.name) put("name", new.name)
    if (new.from != old.from || new.to != old.to) {
        put("from", new.from)
        put("to", new.to)
    }
}.toString()

internal fun notesJson(id: String, notes: String, was: String) = buildJsonObject {
    put("id", id)
    put("notes", notes)
    put("was", was)
}.toString()

internal fun planItemJson(trip: String, item: PlanItem, again: Boolean) = buildJsonObject {
    put("trip", trip)
    put("item", protocolJson.encodeToJsonElement(PlanItem.serializer(), item))
    put("again", again)
}.toString()

// The text fields of a form, at the page's edge like its rows.
@Composable
private fun Fields(content: @Composable ColumnScope.() -> Unit) = Column(
    Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp6),
    content = content
)

// A day of a form, which a tap picks. One that must be there has no Clear.
@Composable
private fun DayRow(label: String, value: String, optional: Boolean = true, onPick: (String) -> Unit) {
    var picking by remember { mutableStateOf(false) }
    val pick = { day: String ->
        if (day.isNotEmpty() || optional) onPick(day)
        picking = false
    }
    FactRow(label, if (value.isEmpty()) NOT_SET else dayLabel(value, ""), leads = true, onClick = { picking = true })
    if (picking) {
        val clear = optional && value.isNotEmpty()
        DateDialog(
            runCatching { LocalDate.parse(value) }.getOrDefault(LocalDate.now()),
            "OK",
            if (clear) "Clear" else "Cancel",
            onConfirm = { d -> pick(d?.toString().orEmpty()) },
            onDismissButton = { pick(if (clear) "" else value) },
            onDismiss = { picking = false },
        )
    }
}

// A time of a form, or none. The picker starts at the time from while there is no value.
@Composable
private fun TimeRow(label: String, value: String, from: String = "", onPick: (String) -> Unit) {
    var picking by remember { mutableStateOf(false) }
    FactRow(label, value.ifEmpty { NOT_SET }, leads = true, onClick = { picking = true })
    if (picking) {
        val at = listOf(value, from).firstNotNullOfOrNull { runCatching { LocalTime.parse(it) }.getOrNull() }
            ?: LocalTime.of(MORNING, 0)
        TimeDialog(label, at.hour, at.minute, "OK", if (value.isEmpty()) "Cancel" else "Clear", { h, m ->
            onPick(String.format(Locale.ROOT, "%02d:%02d", h, m))
            picking = false
        }, {
            if (value.isNotEmpty()) onPick("")
            picking = false
        }, { picking = false })
    }
}

// One of a few words: a row with the picked one, which opens the list.
@Composable
private fun PickRow(label: String, value: String, choices: List<String>, onPick: (String) -> Unit) {
    var picking by remember { mutableStateOf(false) }
    FactRow(label, capital(value), leads = true, onClick = { picking = true })
    if (picking) {
        Sheet({ picking = false }, label, padded = false, full = false) {
            choices.forEach { c ->
                ChoiceRow(capital(c), checked = c == value, onClick = {
                    onPick(c)
                    picking = false
                })
            }
        }
    }
}

private fun capital(s: String) = s.replaceFirstChar { it.uppercase() }

// What a form's save or delete is doing: whether it runs, and what failed.
private class Saving(private val hub: Hub, private val scope: CoroutineScope) {
    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    fun run(failure: String, done: () -> Unit, block: suspend Hub.() -> Unit) {
        busy = true
        error = null
        scope.launch {
            val ok = hub.travelWrite(failure, { error = it }, block)
            busy = false
            if (ok) done()
        }
    }
}

@Composable
private fun rememberSaving(hub: Hub): Saving {
    val scope = rememberCoroutineScope()
    return remember { Saving(hub, scope) }
}

@Composable
fun TripSheet(hub: Hub, trip: Trip?, onDismiss: () -> Unit, onSaved: (String) -> Unit) {
    val from = remember { trip ?: Trip("", "") }
    var form by remember { mutableStateOf(from) }
    val saving = rememberSaving(hub)
    val save = {
        var id = ""
        saving.run("Could not save the trip", { onSaved(id) }) {
            id = travel.saveTrip(from, form.copy(name = form.name.trim(), to = form.to.ifEmpty { form.from })).id
        }
    }
    val title = if (trip == null) "New trip" else "Edit trip"
    FormSheet(title, "Save", !saving.busy && form.name.isNotBlank(), form != from, save, onDismiss) {
        Fields {
            TextField(
                form.name,
                { form = form.copy(name = it) },
                Modifier.focusRequester(rememberFirstFocus(trip == null)),
                label = "Name",
                placeholder = "Stockholm offsite",
                singleLine = true
            )
        }
        DayRow("From", form.from) { form = form.copy(from = it, to = maxOf(form.to, it)) }
        DayRow("To", form.to) { form = form.copy(to = it) }
        SheetError(saving.error)
    }
}

// The focus of a form's first field, taken when the form opens for something new.
@Composable
private fun rememberFirstFocus(take: Boolean): FocusRequester {
    val focus = remember { FocusRequester() }
    if (take) LaunchedEffect(Unit) { focus.requestFocus() }
    return focus
}

@Composable
fun HomeSheet(hub: Hub, home: String, onDismiss: () -> Unit, onSaved: () -> Unit) {
    var value by remember { mutableStateOf(home) }
    val saving = rememberSaving(hub)
    val save = {
        saving.run("Could not save the home address", {
            hub.notify("Home address saved")
            onSaved()
            onDismiss()
        }) { travel.setHome(value) }
    }
    FormSheet("Home address", "Save", !saving.busy, value != home, save, onDismiss) {
        Fields {
            TextField(
                value,
                { value = it },
                Modifier.focusRequester(rememberFirstFocus(true)),
                label = "Address",
                placeholder = "Street, city",
                singleLine = true
            )
        }
        SheetError(saving.error)
    }
}

// Adds or edits one plan item, or deletes it. One that was taken out elsewhere meanwhile can be added again.
@Composable
fun PlanItemSheet(hub: Hub, trip: Trip, item: PlanItem?, today: String, onDismiss: () -> Unit, onSaved: () -> Unit) {
    val from = remember { item ?: newItem(trip, today) }
    var form by remember { mutableStateOf(from) }
    val saving = rememberSaving(hub)
    var gone by remember { mutableStateOf(false) }
    val save = {
        val next = form.copy(title = form.title.trim(), place = form.place.trim(), ref = form.ref.trim())
        val again = gone
        saving.run("Could not save the item. Your text is still here.", {
            onSaved()
            if (!gone) onDismiss()
        }) { gone = !travel.savePlanItem(trip.id, next, again) }
    }
    val ready = !saving.busy && form.title.isNotBlank() && form.day.isNotEmpty()
    val title = if (item == null) "Add item" else "Edit item"
    FormSheet(title, if (gone) "Add again" else "Save", ready, form != from, save, onDismiss) {
        PlanFields(form, item == null) { form = it }
        SheetError(saving.error ?: if (gone) "This item was taken out of the plan elsewhere." else null)
        if (item != null && !gone) {
            DeleteButton("Delete ${item.title}?", "It leaves the plan. This cannot be undone.", !saving.busy) {
                saving.run("Could not delete the item", {
                    hub.notify("Item deleted")
                    onSaved()
                    onDismiss()
                }) { travel.removePlanItem(trip.id, item.id) }
            }
        }
    }
}

private fun newItem(trip: Trip, today: String) = PlanItem(
    day = if (tripState(trip, today) == "now") today else trip.from.ifEmpty { today },
    kind = "event",
    title = ""
)

@Composable
private fun PlanFields(form: PlanItem, new: Boolean, onChange: (PlanItem) -> Unit) {
    Fields {
        TextField(
            form.title,
            { onChange(form.copy(title = it)) },
            Modifier.focusRequester(rememberFirstFocus(new)),
            label = "Title",
            placeholder = "OSL to ARN",
            singleLine = true
        )
    }
    PickRow("Kind", form.kind, PLAN_KINDS) { onChange(form.copy(kind = it)) }
    DayRow("Day", form.day, optional = false) { onChange(form.copy(day = it)) }
    TimeRow("Start", form.start) { onChange(form.copy(start = it)) }
    TimeRow("End", form.end, from = form.start) { onChange(form.copy(end = it)) }
    Fields {
        TextField(form.place, { onChange(form.copy(place = it)) }, label = "Place", singleLine = true)
        TextField(
            form.ref,
            { onChange(form.copy(ref = it)) },
            label = "Booking or flight number",
            singleLine = true
        )
    }
}

// The last thing of a form: deletes what it shows, after it has asked.
@Composable
private fun DeleteButton(question: String, detail: String, enabled: Boolean, onDelete: () -> Unit) {
    var asking by remember { mutableStateOf(false) }
    Button(
        "Delete",
        { asking = true },
        Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp8),
        variant = ButtonVariant.Danger,
        enabled = enabled
    )
    if (asking) ConfirmDialog(question, detail, "Delete", onDelete, onDismiss = { asking = false })
}

@Composable
fun ReceiptSheet(hub: Hub, r: Receipt, onOpen: () -> Unit, onDismiss: () -> Unit, onSaved: () -> Unit) {
    var form by remember(r.id) { mutableStateOf(ReceiptForm(r)) }
    LaunchedEffect(r) { form = form.follow(r) }
    val type = { field: ReceiptField, value: String -> form = form.type(field, value) }
    val saving = rememberSaving(hub)
    val done = {
        onSaved()
        onDismiss()
    }
    val save = {
        val body = form.json(r.id)
        saving.run("Could not save the receipt", done) { travel.updateReceipt(body) }
    }
    val title = if (r.read == "pending") "Reading this receipt…" else r.merchant.ifEmpty { r.name }
    FormSheet(title, "Save", !saving.busy, form.changed, save, onDismiss) {
        ReceiptFile(hub, r, onOpen)
        Fields {
            TextField(
                form[ReceiptField.Merchant],
                { type(ReceiptField.Merchant, it) },
                label = "Merchant",
                singleLine = true
            )
            ReadAs(form, ReceiptField.Merchant, type)
            AmountFields(form, type)
            ReadAs(form, ReceiptField.Amount, type)
            ReadAs(form, ReceiptField.Currency, type)
        }
        DayRow("Date", form[ReceiptField.Date]) { type(ReceiptField.Date, it) }
        if (form.offer(ReceiptField.Date) != null) Fields { ReadAs(form, ReceiptField.Date, type) }
        PickRow("Category", form[ReceiptField.Category], CATEGORIES) { type(ReceiptField.Category, it) }
        Fields {
            ReadAs(form, ReceiptField.Category, type)
            TextField(
                form[ReceiptField.Note],
                { type(ReceiptField.Note, it) },
                label = "Note",
                placeholder = "Dinner with the Bergen team"
            )
        }
        SheetError(saving.error)
        DeleteButton("Delete this receipt?", "Its file is deleted too. This cannot be undone.", !saving.busy) {
            saving.run("Could not delete the receipt", {
                hub.notify("Receipt deleted")
                done()
            }) { travel.deleteReceipt(r.id) }
        }
    }
}

// What Mekk read in a field that was typed in meanwhile.
@Composable
private fun ReadAs(form: ReceiptForm, field: ReceiptField, type: (ReceiptField, String) -> Unit) {
    val read = form.offer(field) ?: return
    Row(
        Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        horizontalArrangement = Arrangement.spacedBy(Tokens.sp8),
        verticalAlignment = Alignment.CenterVertically
    ) {
        val shown = if (field == ReceiptField.Date) dayLabel(read, "") else read
        Text("Mekk read $shown", Modifier.weight(1f, fill = false), style = Type.label, color = av.fgMuted)
        Button("Use this", { type(field, read) }, size = ButtonSize.Sm)
    }
}

// The photo of a receipt, or a button that opens its file.
@Composable
private fun ReceiptFile(hub: Hub, r: Receipt, onOpen: () -> Unit) {
    if (!isImage(r)) {
        Button("Open the file", onOpen, Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp4))
        return
    }
    val img by produceState<ImageBitmap?>(null, r.id) { value = receiptImage(hub, r.id, FULL_PX) }
    img?.let {
        Image(
            it,
            r.name,
            Modifier.fillMaxWidth().heightIn(max = Tokens.fieldW).clickable(onClick = onOpen),
            contentScale = ContentScale.Fit
        )
    }
}

@Composable
private fun AmountFields(form: ReceiptForm, type: (ReceiptField, String) -> Unit) = Row(
    horizontalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    TextField(
        form[ReceiptField.Amount],
        { type(ReceiptField.Amount, it) },
        Modifier.weight(1f),
        label = "Amount",
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal)
    )
    TextField(
        form[ReceiptField.Currency],
        { type(ReceiptField.Currency, it.uppercase().take(CURRENCY_CHARS)) },
        Modifier.width(Tokens.sp2 * CURRENCY_W_STEPS),
        label = "Currency",
        placeholder = "NOK",
        singleLine = true
    )
}

// A failed save also shows in the form, since the app's snack sits behind the form's window.
@Composable
private fun SheetError(text: String?) {
    if (text != null) {
        Text(
            text,
            Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }
                .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
            style = Type.subheadline,
            color = av.err
        )
    }
}
