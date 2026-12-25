package no.pradhan.agentview.nativeapp.chat

import no.pradhan.agentview.nativeapp.net.SubChatCommit

data class Brief(val n: Int, val of: Int, val spec: String)

private val BRIEF = Regex("""^Build run, task (\d+) of (\d+)\. Read (\S+)""")

fun parseBrief(prompt: String): Brief? = BRIEF.find(prompt.trim())?.let {
    Brief(it.groupValues[1].toInt(), it.groupValues[2].toInt(), it.groupValues[3])
}

fun commitText(c: SubChatCommit?) = if (c == null) "" else "${c.hash.take(SHORT_HASH)} ${c.subject}"

private const val SHORT_HASH = 7
