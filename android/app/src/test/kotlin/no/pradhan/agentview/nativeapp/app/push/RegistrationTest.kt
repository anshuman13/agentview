package no.pradhan.agentview.nativeapp.app.push

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.KeyValue
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

private const val MAC = "http://100.64.0.1:7777"
private const val OTHER = "http://100.64.0.2:7777"
private const val HUB = "http://100.64.0.3:7790"
private const val VIA_MAC = "$MAC/api/assistant/push"
private val FIRST = PushKeys("https://ntfy.example.com/upOne", "key", "auth")
private val SECOND = FIRST.copy(endpoint = "https://ntfy.example.com/upTwo")

private class Store : KeyValue {
    val values = mutableMapOf<String, String>()
    override fun get(key: String) = values[key]
    override fun put(key: String, value: String?) {
        if (value == null) values.remove(key) else values[key] = value
    }
}

private class FakeDistributor : Distributor {
    val calls = mutableListOf<String>()
    var there = true
    override fun installed() = there
    override fun chosen() = if (there) "ntfy" else null
    override fun register() { calls += "register" }
    override fun unregister() { calls += "unregister" }
    override fun renew() { calls += "renew" }
}

private class FakeNet : PushNet {
    // "<address> <endpoint>", with a minus in front of a removal.
    val calls = mutableListOf<String>()
    val answers = mutableMapOf<String, () -> PushReply>()
    var healthy = true
    var checks = 0

    private fun answer(url: String) = answers[url]?.invoke() ?: PushReply(ok = true, hub = "$HUB/")

    override suspend fun register(base: String, path: String, keys: PushKeys): PushReply {
        calls += "$base$path ${keys.endpoint.substringAfterLast('/')}"
        return answer(base + path)
    }

    override suspend fun remove(base: String, path: String, endpoint: String) {
        calls += "-$base$path ${endpoint.substringAfterLast('/')}"
        answer(base + path)
    }

    override suspend fun healthy(endpoint: String): Boolean {
        checks++
        return healthy
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
class RegistrationTest {
    private val store = Store()
    private val ntfy = FakeDistributor()
    private val net = FakeNet()
    private var mac = MAC
    private var readOnly = false

    // A new one on the same store is the app started again.
    private fun start() = Registration(
        store,
        ntfy,
        net,
        CoroutineScope(UnconfinedTestDispatcher()),
        { mac },
        { readOnly }
    )

    private fun registered() = start().also {
        it.turnOn()
        it.newEndpoint(FIRST)
        net.calls.clear()
        ntfy.calls.clear()
    }

    private fun fails(url: String) { net.answers[url] = { throw IOException("down") } }

    private fun refuses(url: String, why: String) {
        net.answers[url] = { throw ApiError("no", 400, reason = why) }
    }

    @Test fun turningOnSendsTheEndpointToTheMacAndToMordin() {
        val push = start()
        push.turnOn()
        assertEquals(listOf("register"), ntfy.calls)
        push.newEndpoint(FIRST)
        assertEquals(listOf("$MAC/api/push upOne", "$VIA_MAC upOne"), net.calls)
        assertTrue(push.state.value.registeredAt(MAC) && push.state.value.registeredAt(MORDIN))
        assertFalse(push.state.value.registeredAt(OTHER))
        assertEquals(HUB, push.state.value.hub)
    }

    @Test fun aProcessRegistersOnceAndSendsOncePerOpening() {
        registered()
        val push = start()
        push.start()
        push.newEndpoint(FIRST)
        push.sendSoon()
        assertEquals(listOf("register"), ntfy.calls)
        assertEquals(listOf("$MAC/api/push upOne", "$VIA_MAC upOne"), net.calls)
    }

    // A Mac drops an endpoint that ntfy says is gone, and a moved or restored one has none. The phone cannot see it.
    @Test fun openingTheAppGivesItBackToWhoLostIt() {
        val push = registered()
        mac = OTHER
        push.sendSoon()
        net.calls.clear()
        push.start()
        assertEquals(
            setOf("$MAC/api/push upOne", "$OTHER/api/push upOne", "$OTHER/api/assistant/push upOne"),
            net.calls.toSet()
        )
    }

    @Test fun whoDidNotAnswerAtTheOpeningGetsItOnTheNextConnect() {
        val push = registered()
        fails("$MAC/api/push")
        push.start()
        assertTrue(push.state.value.registeredAt(MAC))
        net.answers.clear()
        net.calls.clear()
        push.sendSoon()
        push.sendSoon()
        assertEquals(listOf("$MAC/api/push upOne"), net.calls)
    }

    @Test fun aChangedEndpointReplacesTheOldOne() {
        val push = registered()
        push.newEndpoint(SECOND)
        assertEquals(listOf("$MAC/api/push upTwo", "$VIA_MAC upTwo"), net.calls)
        assertEquals(SECOND, push.state.value.place(MORDIN).sent)
    }

    @Test fun aFailedSendIsRepeated() {
        val push = registered()
        fails("$MAC/api/push")
        push.newEndpoint(SECOND)
        assertFalse(push.state.value.registeredAt(MAC))
        net.answers.clear()
        net.calls.clear()
        push.sendSoon()
        assertEquals(listOf("$MAC/api/push upTwo"), net.calls)
    }

    @Test fun anotherMacGetsItsOwn() {
        val push = registered()
        mac = OTHER
        push.sendSoon()
        assertEquals(listOf("$OTHER/api/push upOne"), net.calls)
        assertTrue(push.state.value.registeredAt(MAC) && push.state.value.registeredAt(OTHER))
    }

    @Test fun mordinIsReachedWithTheMacOff() {
        val push = registered()
        fails("$MAC/api/push")
        fails(VIA_MAC)
        push.newEndpoint(SECOND)
        assertTrue("$HUB/push upTwo" in net.calls)
        assertTrue(push.state.value.registeredAt(MORDIN))
    }

    @Test fun offTakesItFromEveryoneAndTriesAgain() {
        val push = registered()
        mac = OTHER
        push.sendSoon()
        fails("$MAC/api/push/remove")
        net.calls.clear()
        push.turnOff()
        assertEquals(listOf("unregister"), ntfy.calls)
        assertEquals(
            setOf(
                "-$MAC/api/push/remove upOne",
                "-$OTHER/api/push/remove upOne",
                "-$OTHER/api/assistant/push/remove upOne"
            ),
            net.calls.toSet()
        )
        assertEquals(listOf(MAC), push.state.value.places.map { it.url })
        net.answers.clear()
        val again = start()
        again.start()
        assertEquals(emptyList<PushPlace>(), again.state.value.places)
        again.newEndpoint(SECOND)
        assertNull(again.state.value.keys)
    }

    @Test fun aDroppedRegistrationIsTakenAwayAndSaid() {
        val push = registered()
        push.lost("ntfy removed Mekk")
        assertEquals(listOf("-$MAC/api/push/remove upOne", "-$VIA_MAC/remove upOne"), net.calls)
        assertEquals(PushState(failure = "ntfy removed Mekk", hub = HUB), push.state.value)
    }

    @Test fun aMissingDistributorIsNoticedAtStart() {
        val push = registered()
        ntfy.there = false
        push.start()
        assertFalse(push.state.value.on)
        assertEquals(2, net.calls.count { it.startsWith("-") })
    }

    @Test fun aPassingFailureKeepsTheEndpoint() {
        val push = registered()
        push.failed("no connection", passing = true)
        assertTrue(push.state.value.registeredAt(MAC))
        push.failed("not allowed", passing = false)
        assertEquals("not allowed", push.state.value.failure)
        push.turnOn()
        push.failed("no connection", passing = true)
        assertEquals("no connection", push.state.value.failure)
    }

    @Test fun anotherServerInNtfyThenANewRegistration() {
        refuses("$MAC/api/push", OTHER_SERVER)
        val push = start()
        push.turnOn()
        push.newEndpoint(FIRST)
        assertEquals(OTHER_SERVER, push.state.value.place(MAC).refused)
        assertFalse(push.state.value.registeredAt(MAC))
        net.answers.clear()
        push.renew()
        assertEquals("renew", ntfy.calls.last())
        assertNull(push.state.value.keys)
        push.newEndpoint(SECOND)
        assertTrue(push.state.value.registeredAt(MAC) && push.state.value.registeredAt(MORDIN))
    }

    @Test fun aMacWithoutAServerIsAskedAgain() {
        val push = registered()
        refuses("$MAC/api/push", NO_SERVER)
        mac = MAC
        push.newEndpoint(SECOND)
        assertEquals(NO_SERVER, push.state.value.place(MAC).refused)
        net.answers.clear()
        push.sendSoon()
        assertTrue(push.state.value.registeredAt(MAC))
    }

    @Test fun onlyAnOpenSettingsPageChecksTheServer() = runTest {
        val push = registered()
        push.start()
        push.sendSoon()
        assertEquals(0, net.checks)
        net.healthy = false
        net.answers[VIA_MAC] = { PushReply(ok = true, reachable = false) }
        push.check()
        assertEquals(1, net.checks)
        assertFalse(push.phoneReaches.value)
        assertFalse(push.state.value.place(MORDIN).reachable)
        net.healthy = true
        net.answers.clear()
        push.check()
        assertTrue(push.phoneReaches.value && push.state.value.place(MORDIN).reachable)
    }

    @Test fun aReadOnlyAppRegistersAndSendsNothing() = runTest {
        registered()
        readOnly = true
        val push = start()
        push.start()
        push.turnOn()
        push.renew()
        push.turnOff()
        push.newEndpoint(SECOND)
        push.check()
        assertEquals(emptyList<String>(), ntfy.calls + net.calls)
        assertTrue(push.state.value.on)
    }
}
