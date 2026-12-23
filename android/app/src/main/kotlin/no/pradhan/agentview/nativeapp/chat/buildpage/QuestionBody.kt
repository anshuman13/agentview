// The placeholder does not read all it gets yet.
@file:Suppress("UnusedParameter")

package no.pradhan.agentview.nativeapp.chat.buildpage

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import no.pradhan.agentview.nativeapp.net.EngineBuild
import no.pradhan.agentview.nativeapp.ui.EmptyState

// Screen 7: a question with the result of each answer. Placeholder.
@Composable
internal fun QuestionBody(page: BuildPage, build: EngineBuild, question: Question, modifier: Modifier = Modifier) =
    Box(modifier) { EmptyState(question.needs.text, question.needs.example) }

@Composable
internal fun QuestionBar(page: BuildPage, build: EngineBuild, question: Question) = TalkBar(page)
