package no.pradhan.agentview.nativeapp.chat.voice

// Writes spoken text into a field at the caret and keeps replacing its own partial text until it is final.
// It also knows which parts of the field were dictated, so Cancel can take out only those.
class Dictation {
    private class Run(val pre: String, val post: String, var wrote: String)

    private class Span(val from: Int, val to: Int)

    private var run: Run? = null
    private var edited = false
    private var field = ""
    private var spans = emptyList<Span>()

    fun begin(current: String) {
        reset()
        field = current
        spans = emptyList()
    }

    // The field's new text and caret, or null when the user edited the field since the last partial result.
    fun apply(current: String, caret: Int, spoken: String, final: Boolean): Pair<String, Int>? {
        typed(current, caret)
        val r = run
        if (r != null && current != r.wrote) edited = true
        if (edited) {
            if (final) reset()
            return null
        }
        val at = caret.coerceIn(0, current.length)
        val pre = r?.pre ?: current.substring(0, at)
        val post = r?.post ?: current.substring(at)
        val say = if (touches(spoken, pre.lastOrNull())) " $spoken" else spoken
        val tail = if (touches(spoken, post.firstOrNull())) " " else ""
        val text = pre + say + tail + post
        val next = pre.length + say.length
        move(pre.length, current.length - post.length, text.length - current.length)
        field = text
        spans = (spans + Span(pre.length, next + tail.length)).filter { it.to > it.from }
        if (final) reset() else run = (r ?: Run(pre, post, "")).also { it.wrote = text }
        return text to next
    }

    // Moves the dictated parts along with a change to the field. What the user typed inside one is theirs. The caret
    // says which of two equal letters is the new one.
    fun typed(next: String, caret: Int) {
        val old = field
        if (next == old) return
        field = next
        val most = minOf(old.length, next.length)
        val after = next.substring(caret.coerceIn(0, next.length))
        var tail = if (old.endsWith(after)) after.length else 0
        var head = 0
        while (head < most - tail && old[head] == next[head]) head++
        while (tail < most - head && old[old.length - 1 - tail] == next[next.length - 1 - tail]) tail++
        move(head, old.length - tail, next.length - old.length)
    }

    // The text from `from` to `until` was replaced and the rest moved by `by`.
    private fun move(from: Int, until: Int, by: Int) {
        spans = spans.flatMap { s ->
            listOf(Span(s.from, minOf(s.to, from)), Span(maxOf(s.from, until) + by, s.to + by))
        }.filter { it.to > it.from }
    }

    // The field without what was dictated since begin, and its caret.
    fun undo(current: String, caret: Int): Pair<String, Int> {
        typed(current, caret)
        val gone = spans.sortedByDescending { it.from }
        val text = gone.fold(current) { t, s -> t.removeRange(s.from, s.to) }
        val before = gone.sumOf { (minOf(it.to, caret) - it.from).coerceAtLeast(0) }
        begin(text)
        return text to (caret - before).coerceIn(0, text.length)
    }

    private fun touches(spoken: String, next: Char?) = spoken.isNotEmpty() && next?.isWhitespace() == false

    private fun reset() {
        run = null
        edited = false
    }
}
