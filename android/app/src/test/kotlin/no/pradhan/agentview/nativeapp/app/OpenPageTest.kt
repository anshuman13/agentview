package no.pradhan.agentview.nativeapp.app

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import no.pradhan.agentview.nativeapp.app.menu.FINANCE_ROUTE
import no.pradhan.agentview.nativeapp.app.menu.listRoute
import no.pradhan.agentview.nativeapp.codex.CodexShown
import no.pradhan.agentview.nativeapp.codex.CodexState
import no.pradhan.agentview.nativeapp.codex.NOW
import no.pradhan.agentview.nativeapp.codex.board.BoardPlace
import no.pradhan.agentview.nativeapp.codex.codexPageOf
import no.pradhan.agentview.nativeapp.codex.codexPageText
import no.pradhan.agentview.nativeapp.codex.item
import no.pradhan.agentview.nativeapp.finance.MARKETS
import no.pradhan.agentview.nativeapp.finance.PORTFOLIO
import no.pradhan.agentview.nativeapp.finance.financeText
import no.pradhan.agentview.nativeapp.finance.markets.Bar
import no.pradhan.agentview.nativeapp.finance.markets.StockPage
import no.pradhan.agentview.nativeapp.finance.markets.WatchEntry
import no.pradhan.agentview.nativeapp.finance.stockText
import no.pradhan.agentview.nativeapp.net.KeyValue
import no.pradhan.agentview.nativeapp.net.ServerMessage
import no.pradhan.agentview.nativeapp.net.parseMessage
import no.pradhan.agentview.nativeapp.net.protocolJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OpenPageTest {
    private val chat = Place(CHAT_ROUTE, "c1")
    private val board = BoardPlace(object : KeyValue {
        override fun get(key: String): String? = null
        override fun put(key: String, value: String?) = Unit
    })
    private val st = CodexState(
        items = listOf(
            item("a1", "card", extra = arrayOf("title" to "Print labels", "text" to "One each", "board" to "ideas")),
            item("a2", "card", extra = arrayOf("title" to "Pick a font", "board" to "ideas", "parent" to "a1")),
            item("a3", "card", extra = arrayOf("title" to "Opening hours", "board" to "ideas"))
        ),
        loaded = true
    )

    private fun asks(picture: Boolean = false) =
        parseMessage("""{"type":"look_at_page","id":"p1","chat":"c1","picture":$picture}""") as ServerMessage.LookAtPage

    private fun JsonObject.str(k: String) = this[k]?.jsonPrimitive?.content

    private fun answer(page: PageText, picture: Boolean = false) =
        protocolJson.parseToJsonElement(openPageResult(asks(picture), "c1") { page }!!).jsonObject

    private fun codex(history: History): PageText {
        val (page, route) = codexPageOf(pageBefore(history)!!)!!
        return codexPageText(st, CodexShown(page, route), null, board, NOW)
    }

    @Test fun aCardOpenedBeforeTheChatIsReadWithItsId() {
        val list = Place(listRoute("board"))
        val card = History().go(list).go(Place(CARD_ROUTE + "work:a1")).go(Place(Tab.Sessions.route)).go(chat)
        val said = answer(codex(card))
        assertEquals("look_at_page_result", said.str("type"))
        assertEquals("p1", said.str("id"))
        assertEquals("Board, a card", said.str("page"))
        val text = said.str("text")!!
        for (part in listOf("Open card: Print labels\n", "Id: a1\n", "Text: One each\n", "Pick a font (id a2")) {
            assertTrue(text, part in text)
        }
        assertFalse(text, "a3" in text)
        val all = codex(History().go(list).go(chat))
        assertEquals("Board", all.name)
        assertTrue(all.text, "Opening hours (id a3" in all.text)
    }

    @Test fun aStockOpenedBeforeTheChatIsReadWithItsPeriod() {
        val history = History().go(Place(FINANCE_ROUTE)).go(chat)
        val pages = OpenPages()
        val stock = StockPage(
            WatchEntry("ACME", "Acme", currency = "USD"),
            bars = listOf(Bar("2026-12-01", 10.0), Bar("2026-12-22", 11.0))
        )
        pages.tell(history.places.first { it.route == FINANCE_ROUTE }.key) {
            stockText("ACME", stock, "1M", "2026-12-23")
        }
        val said = answer(pages.of(pageBefore(history)!!)!!)
        assertEquals("Finance, ACME", said.str("page"))
        val text = said.str("text")!!
        assertTrue(text, "Open stock: ACME\n" in text && "Period: 1M\n" in text)
        assertTrue(text, "from 10.0 on 2026-12-01 to 11.0 on 2026-12-22 (10.0%)" in text)
        // A place Back can no longer reach is forgotten.
        pages.keep(setOf(chat.key))
        assertNull(pages.of(pageBefore(history)!!))
    }

    @Test fun yourAmountsStayOnThePhone() {
        assertEquals(
            "Your amounts are not shared from the phone.\n",
            financeText(PORTFOLIO, null, null, null).text
        )
        assertEquals("Finance, Markets", financeText(MARKETS, null, null, null).name)
    }

    @Test fun anotherChatGetsNothing() {
        val page = { error("the page is not read") }
        assertNull(openPageResult(asks(), "c2", page))
        // In the background, or without a chat on the screen.
        assertNull(openPageResult(asks(), null, page))
    }

    @Test fun aPictureIsRefusedInWords() {
        assertEquals("the phone sends none", answer(pageText("Tasks"), picture = true).str("note"))
        assertNull(answer(pageText("Tasks")).str("note"))
    }
}
