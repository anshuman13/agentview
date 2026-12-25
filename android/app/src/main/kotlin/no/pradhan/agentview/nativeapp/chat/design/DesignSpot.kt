package no.pradhan.agentview.nativeapp.chat.design

import kotlinx.serialization.Serializable
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.workspace.SketchSettings
import no.pradhan.agentview.nativeapp.workspace.lockSketch
import kotlin.math.roundToInt

// The scroll and the whole size of a page, in pixels of the screen.
data class FrameBox(val x: Float = 0f, val y: Float = 0f, val width: Float = 0f, val height: Float = 0f)

// Where a spot of the page is in its frame.
fun FrameBox.place(px: Double, py: Double): Pair<Float, Float> =
    (width * px / PERCENT - x).toFloat() to (height * py / PERCENT - y).toFloat()

// A tapped spot, in percent of the whole page from its top left. view: what was chosen in the page there.
data class Spot(val x: Double, val y: Double, val reach: Reach, val under: String = "", val view: String = "")

// What a tap did in the page. stepped: it pressed a choice of the page, so it points at nothing.
@Serializable
data class Tapped(val stepped: Boolean = false, val under: String = "", val view: String = "")

private const val PERCENT = 100.0
private const val TENTHS = 10.0

private fun percent(at: Float, size: Float) =
    (at / size * PERCENT).coerceIn(0.0, PERCENT).let { (it * TENTHS).roundToInt() / TENTHS }

// x and y are in the frame and reach is how far a finger may miss a pin, all in pixels. Null before the page is drawn.
fun spotAt(box: FrameBox, x: Float, y: Float, reach: Float): Spot? {
    if (box.width <= 0f || box.height <= 0f) return null
    val near = Reach(reach * PERCENT / box.width, reach * PERCENT / box.height)
    return Spot(percent(box.x + x, box.width), percent(box.y + y, box.height), near)
}

private const val MAX_UNDER = 200

// Presses the choice at a spot, or reads the text of the nearest element around it that has some, by the rules of
// desktop/app/src/design/pins.js. x and y are parts of the frame; the visual viewport turns them into the page's own
// pixels at any zoom.
fun tapScript(x: Float, y: Float) = """
(() => {
  const chosen = () => [...document.querySelectorAll('input[type=radio], input[type=checkbox], details')]
    .flatMap((el, i) => (el.checked || el.open ? [el.id || '#' + (i + 1)] : [])).join(', ').slice(0, $MAX_UNDER);
  window.mekkFirst ??= chosen();
  const view = () => { const now = chosen(); return now === window.mekkFirst ? '' : now; };
  const v = window.visualViewport;
  const hit = document.elementFromPoint(v.offsetLeft + $x * v.width, v.offsetTop + $y * v.height);
  const near = hit?.closest('a, button, input, summary, label');
  const input = near?.localName === 'label' ? near.control : near;
  const ticks = input?.type === 'checkbox' || (input?.type === 'radio' && !input.checked);
  if (input && !input.disabled && (input.localName === 'summary' || ticks)) {
    input.click();
    return { stepped: true, view: view() };
  }
  for (let at = hit; at && at !== document.body && at !== document.documentElement; at = at.parentElement) {
    const shown = (at.innerText ?? at.textContent ?? '').trim();
    const said = shown || at.getAttribute('aria-label') || at.getAttribute('alt') || at.getAttribute('placeholder');
    const text = (said ?? '').replace(/\s+/g, ' ').trim();
    if (text) return { under: [...text].slice(0, $MAX_UNDER).join(''), view: view() };
  }
  return { view: view() };
})()
""".trim()

// What the script answered, as JSON.
fun tapped(answer: String?): Tapped = answer?.let {
    runCatching { protocolJson.decodeFromString<Tapped?>(it) }.getOrNull()
} ?: Tapped()

// A design's web view is locked as a sketch's is, except that the app may run its own script in it. The page's policy
// still stops every script of the page.
fun lockDesign(s: SketchSettings) {
    lockSketch(s)
    s.javaScript = true
}
