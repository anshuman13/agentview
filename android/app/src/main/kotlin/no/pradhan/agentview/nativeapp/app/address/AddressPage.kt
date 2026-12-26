package no.pradhan.agentview.nativeapp.app.address

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.anshuman13.tilework.Button
import io.github.anshuman13.tilework.ButtonVariant
import io.github.anshuman13.tilework.CloseHeader
import io.github.anshuman13.tilework.FullPage
import io.github.anshuman13.tilework.Heading
import io.github.anshuman13.tilework.Mono
import io.github.anshuman13.tilework.Rest
import io.github.anshuman13.tilework.Text
import io.github.anshuman13.tilework.Tokens
import io.github.anshuman13.tilework.Type
import io.github.anshuman13.tilework.palette
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.ui.RingState
import no.pradhan.agentview.nativeapp.ui.StateRing

// Over everything, also a sheet that was open when the other app asked.
@Composable
fun AddressHost(hub: Hub) {
    val ask by hub.shell.address.collectAsStateWithLifecycle()
    ask?.let {
        FullPage(hub::stayOnMac) {
            AddressPage(it, hub::stayOnMac, hub::lookUpAddress, hub::useFoundMac)
        }
    }
}

@Composable
private fun AddressPage(ask: AddressAsk, onStay: () -> Unit, onLook: () -> Unit, onUse: () -> Unit) =
    Column(Modifier.fillMaxSize()) {
        CloseHeader("", onStay)
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Tokens.listPad)
                .semantics { liveRegion = LiveRegionMode.Polite },
            verticalArrangement = Arrangement.spacedBy(Tokens.sp6)
        ) { Said(ask) }
        // A tap meant for the step before must not answer this one.
        Rest(ask.step) { Answers(ask, onStay, onLook, onUse) }
    }

@Composable
private fun ColumnScope.Said(ask: AddressAsk) {
    val now = ask.now
    when (val step = ask.step) {
        AddressStep.Ask -> {
            Heading("Use another Mac?")
            Text("Something outside Mekk wants it to use this address:")
            Address(ask.address)
            Text(
                "Your chats, tasks and files would then come from there, and what you write goes there. " +
                    "You use $now now."
            )
            Text("If you did not ask for this, stay on $now.", color = palette.fgMuted)
        }
        AddressStep.Looking -> {
            Heading("Looking for a Mac")
            Address(ask.address)
            Row(
                horizontalArrangement = Arrangement.spacedBy(Tokens.sp4),
                verticalAlignment = Alignment.CenterVertically
            ) {
                StateRing(RingState.Working)
                Text("Asking who it is", color = palette.fgMuted)
            }
        }
        is AddressStep.Found -> {
            Heading("This is ${step.name}")
            Address(ask.address)
            Text("It runs Mekk and is in your NetBird. $now stays in the list of Macs.")
        }
        AddressStep.Nobody -> {
            Heading("No Mac answers there")
            Address(ask.address)
            Text("You are still on $now.")
        }
        AddressStep.Stranger -> {
            Heading("This is not one of your Macs")
            Address(ask.address)
            Text("It answers, but it is not in your NetBird. Mekk does not send anything there.")
        }
        AddressStep.Unknown -> {
            Heading("Can't check this address")
            Address(ask.address)
            Text("$now did not say whose it is. You are still on $now.")
        }
    }
}

@Composable
private fun Address(address: String) = Text(
    address,
    Modifier.fillMaxWidth().background(palette.sunken, RoundedCornerShape(Tokens.radiusLg)).padding(Tokens.sp8),
    style = Type.title.copy(fontFamily = Mono.fontFamily, fontWeight = Type.body.fontWeight)
)

@Composable
private fun Answers(ask: AddressAsk, onStay: () -> Unit, onLook: () -> Unit, onUse: () -> Unit) = Column(
    Modifier.padding(horizontal = Tokens.listPad, vertical = Tokens.sp6),
    verticalArrangement = Arrangement.spacedBy(Tokens.sp4)
) {
    val stay = "Stay on ${ask.now}"
    when (val step = ask.step) {
        AddressStep.Looking -> Button("Cancel", onStay, fill = true)
        is AddressStep.Found -> {
            Button("Use ${step.name}", onUse, variant = ButtonVariant.Filled, fill = true)
            Button(stay, onStay, fill = true)
        }
        else -> {
            Button(stay, onStay, variant = ButtonVariant.Filled, fill = true)
            if (step == AddressStep.Ask) Button("Use this address", onLook, fill = true)
            if (step == AddressStep.Nobody || step == AddressStep.Unknown) Button("Retry", onLook, fill = true)
        }
    }
}
