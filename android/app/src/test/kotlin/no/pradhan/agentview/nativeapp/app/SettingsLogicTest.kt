package no.pradhan.agentview.nativeapp.app

import org.junit.Assert.assertEquals
import org.junit.Test

class SettingsLogicTest {
    @Test fun notificationsSayWhichKindsAreOn() {
        assertEquals("Off", noticesText(emptySet()))
        assertEquals("On", noticesText(NoticeKind.entries.toSet()))
        assertEquals("Needs you, Failed", noticesText(setOf(NoticeKind.Failed, NoticeKind.Approval)))
    }

    @Test fun quietHoursAreShort() {
        assertEquals(listOf("22 to 07", "20 to 08"), QUIET_HOURS.map(::quietText))
    }

    @Test fun aSetupRowOpensTheAccounts() {
        assertEquals("accounts", settingsGroup("models"))
        assertEquals(null, settingsGroup(null))
    }
}
