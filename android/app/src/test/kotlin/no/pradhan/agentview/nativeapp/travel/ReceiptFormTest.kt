package no.pradhan.agentview.nativeapp.travel

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class ReceiptFormTest {
    private val pending = Receipt("r", "t", read = "pending")
    private val read = pending.copy(merchant = "Taxi Lyon AS", amount = 40.0, currency = "EUR", read = "done")

    @Test fun aNameTypedWhileThePhotoIsReadStays() {
        val form = ReceiptForm(pending).type(ReceiptField.Merchant, "Taxi").follow(pending).follow(read)
        assertEquals("Taxi", form[ReceiptField.Merchant])
        assertEquals("40" to "EUR", form[ReceiptField.Amount] to form[ReceiptField.Currency])
        assertEquals("Taxi Lyon AS", form.offer(ReceiptField.Merchant))
        assertNull(form.offer(ReceiptField.Amount))
        assertEquals("""{"id":"r","merchant":"Taxi"}""", form.json("r"))
        val used = form.type(ReceiptField.Merchant, "Taxi Lyon AS")
        assertNull(used.offer(ReceiptField.Merchant))
        assertFalse(used.changed)
    }

    @Test fun aPhotoThatCannotBeReadChangesNothing() {
        val form = ReceiptForm(pending).type(ReceiptField.Amount, "12").follow(pending.copy(read = "failed"))
        assertEquals("12", form[ReceiptField.Amount])
        assertNull(form.offer(ReceiptField.Amount))
    }
}
