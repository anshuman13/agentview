package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.MINUTE_MS
import no.pradhan.agentview.nativeapp.codex.MORNING
import no.pradhan.agentview.nativeapp.codex.TYPED_MS
import no.pradhan.agentview.nativeapp.codex.hourOf
import no.pradhan.agentview.nativeapp.codex.minuteOf

// A task at 09:00 sharp only has a date. A 09:00 that somebody typed is saved a second later.
fun hasTime(at: Long?) = at != null && (hourOf(at) != MORNING || minuteOf(at) != 0 || at % MINUTE_MS == TYPED_MS)
