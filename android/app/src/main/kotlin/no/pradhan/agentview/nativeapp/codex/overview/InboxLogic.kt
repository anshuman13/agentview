package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.isSaid

private val ASK_SOURCES = setOf("slack", "gmail", "mail")

// Something a person asked for in Slack or mail. A date moves it to its day, as with any other task.
fun isAsk(r: Row) = !r.deleted && (r.status == "open" || r.status == "suggested") && r.at == null &&
    r.source in ASK_SOURCES && !isSaid(r) && !r.people.isNullOrBlank()

// people is "Ada Lovelace · DM" from Slack and the sender from mail.
fun askPerson(r: Row) = r.people.orEmpty().substringBefore(" · ").trim()

fun askPlace(r: Row) = r.people.orEmpty().substringAfter(" · ", "").trim()
