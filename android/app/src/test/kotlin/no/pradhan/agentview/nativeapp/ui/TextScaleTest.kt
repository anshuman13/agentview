package no.pradhan.agentview.nativeapp.ui

import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.junit.Assert.assertEquals
import org.junit.Test

class TextScaleTest {
    @Test
    fun sizeComesOnTopOfAndroidsFontScale() {
        val android = Density(2f, 1.3f)
        with(ScaledDensity(android, TextSize.Large.scale)) {
            assertEquals(1.4625f, fontScale, 0.001f)
            assertEquals(29.25f, 10.sp.toPx(), 0.001f)
            assertEquals(29, 10.sp.roundToPx())
            assertEquals(14.625f, 10.sp.toDp().value, 0.001f)
            // An icon sized in dp and drawn as text keeps its size.
            assertEquals(40f, 20.dp.toSp().toPx(), 0.001f)
            assertEquals(40f, 40.toSp().toPx(), 0.001f)
            assertEquals(40f, 20.dp.toPx(), 0.001f)
        }
    }
}
