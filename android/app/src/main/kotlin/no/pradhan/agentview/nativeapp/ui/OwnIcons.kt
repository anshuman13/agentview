package no.pradhan.agentview.nativeapp.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp

private const val VIEW = 18f
private const val INSET = -1f
private const val LINE = 1.5f

// Drawn in a 20 x 20 box as in shared/text/lineIcons.ts. The middle 18 units fill the icon, so its ink is as large as
// that of Tilework's icons.
private fun lineIcon(name: String, path: String): ImageVector =
    ImageVector.Builder(name, 18.dp, 18.dp, VIEW, VIEW).run {
        addGroup(translationX = INSET, translationY = INSET)
        addPath(
            PathParser().parsePathString(path).toNodes(),
            stroke = SolidColor(Color.Black),
            strokeLineWidth = LINE,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round
        )
        clearGroup()
        build()
    }

// The icons that Tilework does not have.
val OwnIcons: Map<String, ImageVector> = mapOf(
    "project-empty" to lineIcon("project-empty", "M10 2.75l6.25 3.6v7.3l-6.25 3.6l-6.25-3.6v-7.3Z"),
    "sketch" to lineIcon(
        "sketch",
        "M4.25 3.5h3.5a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-3.5a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1Z" +
            "M12.5 3.5h3.25a1 1 0 0 1 1 1v3.25a1 1 0 0 1-1 1h-3.25a1 1 0 0 1-1-1v-3.25a1 1 0 0 1 " +
            "1-1ZM12.5 11.25h3.25a1 1 0 0 1 1 1v3.25a1 1 0 0 1-1 1h-3.25a1 1 0 0 1-1-1v-3.25a1 1 " +
            "0 0 1 1-1Z"
    ),
)
