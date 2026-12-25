package no.pradhan.agentview.nativeapp.app.address

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import no.pradhan.agentview.nativeapp.app.MacOption
import no.pradhan.agentview.nativeapp.app.Tab
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.Undoable
import no.pradhan.agentview.nativeapp.app.hub.keepMacs
import no.pradhan.agentview.nativeapp.app.hub.knownMacs
import no.pradhan.agentview.nativeapp.app.hub.saveOrigin
import no.pradhan.agentview.nativeapp.app.knownAfter
import no.pradhan.agentview.nativeapp.app.macName
import no.pradhan.agentview.nativeapp.app.macUrl
import no.pradhan.agentview.nativeapp.app.push.sameAddress
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.ui.SNACK_MS

// An address another app or a web link gave, as it came, and how far you are with it. `now` is the Mac in use.
data class AddressAsk(val address: String, val now: String, val step: AddressStep = AddressStep.Ask)

sealed interface AddressStep {
    data object Ask : AddressStep

    data object Looking : AddressStep

    data class Found(val name: String, val url: String) : AddressStep

    data object Nobody : AddressStep

    data object Stranger : AddressStep

    // The Mac in use gave no answer about it.
    data object Unknown : AddressStep
}

private const val ADDRESS_MAX = 300

// Only a host and a port, so an address can't bring words of its own onto the page.
private val ADDRESS = Regex("""(https?://)?([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+])(:\d{1,5})?/?""")

fun isAddress(text: String) = text.length <= ADDRESS_MAX && ADDRESS.matches(text)

// Whether there is something to ask. An open question stays: another one must not take its place under your finger.
fun Hub.askAddress(text: String): Boolean {
    val address = text.trim()
    if (!isAddress(address) || sameAddress(macUrl(address), origin.value)) return false
    val ask = AddressAsk(address, macName(knownMacs(), origin.value))
    shell.address.compareAndSet(null, ask)
    return true
}

// The Mac in use looks who is there, as it knows your NetBird. The phone itself sends nothing to the address.
fun Hub.lookUpAddress() {
    val ask = shell.address.value ?: return
    shell.address.value = ask.copy(step = AddressStep.Looking)
    lookingUp?.cancel()
    lookingUp = viewModelScope.launch {
        val step = attempt { whoIsAt(ask.address) }.getOrDefault(AddressStep.Unknown)
        if (step is AddressStep.Found && (step.name == ask.now || sameAddress(step.url, origin.value))) {
            shell.address.value = null
            notify("You already use ${ask.now}")
        } else {
            shell.address.value = ask.copy(step = step)
        }
    }
}

fun Hub.stayOnMac() {
    lookingUp?.cancel()
    shell.address.value = null
}

fun Hub.useFoundMac() {
    val ask = shell.address.value ?: return
    val found = ask.step as? AddressStep.Found ?: return
    val before = origin.value
    val both = listOf(ask.now to before, found.name to found.url)
    keepMacs(knownAfter(knownMacs(), both.map { (name, url) -> MacOption(name, url, 0, current = false) }))
    shell.address.value = null
    changeOver(found.url)
    val back = { if (origin.value == found.url) changeOver(before) }
    undoable.tryEmit(Undoable("Now on ${found.name}", SNACK_MS, back, "Back to ${ask.now}"))
}

// An open chat is on the Mac you leave.
private fun Hub.changeOver(url: String) {
    saveOrigin(url)
    if (shell.chatShows.value) move { it.tap(Tab.Sessions) }
}
