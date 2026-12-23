package no.pradhan.agentview.nativeapp.codex.overview

import no.pradhan.agentview.nativeapp.codex.Row
import no.pradhan.agentview.nativeapp.codex.replyDrafts
import no.pradhan.agentview.nativeapp.net.LiveChat

// One thing that waits for you.
sealed interface Need {
    val key: String
    val at: Long

    // What the thread and Go through count as needing you.
    sealed interface Home : Need

    data class Chat(val chat: LiveChat) : Home {
        override val key get() = "chat:${chat.id}"
        override val at get() = chat.lastActive
    }

    // Something a person asked for in Slack or mail; drafted when a reply can be sent as it is.
    data class Ask(val row: Row) : Home {
        override val key get() = taskKey(row)
        override val at get() = row.madeAt
        val drafted get() = replyDrafts(row).isNotEmpty()
    }

    // A task Mordin found and you have not taken yet.
    data class Confirm(val row: Row) : Home {
        override val key get() = taskKey(row)
        override val at get() = row.madeAt
    }

    // A memory that waits for your OK. The Memory page goes through these; the thread leaves them out.
    data class Claim(val fact: Row) : Need {
        override val key get() = "claim:${fact.key}"
        override val at get() = fact.long("at") ?: 0L
    }
}

private fun taskKey(r: Row) = taskKey(r.key)

fun taskKey(row: String) = "task:$row"

fun needOf(r: Row): Need.Home = if (isAsk(r)) Need.Ask(r) else Need.Confirm(r)
