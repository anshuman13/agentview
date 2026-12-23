package no.pradhan.agentview.nativeapp.app

import org.junit.Assert.assertEquals
import org.junit.Test

class MacsLogicTest {
    @Test fun listsTheMacInUseThenTheOthers() {
        val body = """{"hostname":"Odas-Mac-mini","urls":["http://100.1.1.1:7777"],"running":1,"macs":[{"name":"Anshumans-MacBook-Pro","url":"http://mbp.netbird.cloud:7777","running":2,"self":false},{"name":"x"}]}"""
        assertEquals(
            listOf(
                MacOption("Odas-Mac-mini", "http://100.1.1.1:7777", 1, true),
                MacOption("Anshumans-MacBook-Pro", "http://mbp.netbird.cloud:7777", 2, false)
            ),
            parseMacs(body, "http://100.1.1.1:7777"),
        )
    }

    private val studio = MacOption("Studio", "http://studio.example.com:7777", 1, current = true)
    private val laptop = KnownMac("Laptop", "http://laptop.example.com:7777")

    @Test fun aMacThatDoesNotAnswerStaysAsOffline() {
        val known = knownAfter(listOf(laptop, KnownMac("Studio", "http://old.example.com:7777")), listOf(studio))
        assertEquals(listOf(KnownMac("Studio", studio.url), laptop), known)
        val off = MacOption("Laptop", laptop.url, 0, current = false, offline = true)
        assertEquals(listOf(studio, off), macRows(known, listOf(studio), studio.url, failed = false))
    }

    @Test fun onlyTheMacInUseIsOfflineWhenItGivesNoList() {
        val rows = macRows(listOf(laptop), null, studio.url, failed = true)
        assertEquals(listOf("studio.example.com" to true, "Laptop" to false), rows.map { it.name to it.offline })
        assertEquals(listOf(false, false), macRows(listOf(laptop), null, laptop.url + "/", false).map { it.offline })
        assertEquals("Laptop", macName(listOf(laptop), laptop.url))
    }
}
