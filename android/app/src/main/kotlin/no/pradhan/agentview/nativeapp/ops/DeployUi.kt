package no.pradhan.agentview.nativeapp.ops

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import kotlinx.coroutines.delay
import no.pradhan.agentview.nativeapp.app.TellPage
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.deployJob
import no.pradhan.agentview.nativeapp.app.hub.deployStatus
import no.pradhan.agentview.nativeapp.app.hub.rollbackDeploy
import no.pradhan.agentview.nativeapp.app.hub.runDeploy
import no.pradhan.agentview.nativeapp.app.pageText
import no.pradhan.agentview.nativeapp.net.attempt
import no.pradhan.agentview.nativeapp.ui.BadgeTone
import no.pradhan.agentview.nativeapp.ui.Button
import no.pradhan.agentview.nativeapp.ui.ButtonRow
import no.pradhan.agentview.nativeapp.ui.ButtonVariant
import no.pradhan.agentview.nativeapp.ui.ChoiceRow
import no.pradhan.agentview.nativeapp.ui.ConfirmDialog
import no.pradhan.agentview.nativeapp.ui.EmptyState
import no.pradhan.agentview.nativeapp.ui.FactRow
import no.pradhan.agentview.nativeapp.ui.GroupHeading
import no.pradhan.agentview.nativeapp.ui.IconBtn
import no.pradhan.agentview.nativeapp.ui.ItemRow
import no.pradhan.agentview.nativeapp.ui.ListRow
import no.pradhan.agentview.nativeapp.ui.LoadState
import no.pradhan.agentview.nativeapp.ui.Loaded
import no.pradhan.agentview.nativeapp.ui.Mono
import no.pradhan.agentview.nativeapp.ui.MoreRow
import no.pradhan.agentview.nativeapp.ui.PageBody
import no.pradhan.agentview.nativeapp.ui.PageHeader
import no.pradhan.agentview.nativeapp.ui.RowLead
import no.pradhan.agentview.nativeapp.ui.Sheet
import no.pradhan.agentview.nativeapp.ui.Text
import no.pradhan.agentview.nativeapp.ui.TextDialog
import no.pradhan.agentview.nativeapp.ui.Tokens
import no.pradhan.agentview.nativeapp.ui.Type
import no.pradhan.agentview.nativeapp.ui.WhileStarted
import no.pradhan.agentview.nativeapp.ui.agoShort
import no.pradhan.agentview.nativeapp.ui.av
import no.pradhan.agentview.nativeapp.ui.isoMillis
import no.pradhan.agentview.nativeapp.ui.openLink
import no.pradhan.agentview.nativeapp.ui.rememberLoad
import no.pradhan.agentview.nativeapp.ui.select
import no.pradhan.agentview.nativeapp.ui.stateLine

private const val JOB_POLL_MS = 3000L
private const val STATUS_POLL_MS = 60_000L

private data class DeployAsk(
    val title: String,
    val detail: String,
    val action: String,
    val run: (String) -> Unit,
    val input: String? = null
)

@Composable
private fun envMetaLine(env: DeployEnv, s: DeployStatus, now: Long): AnnotatedString {
    val badge = envBadge(env)
    val color = when (badge?.second) { BadgeTone.Done -> av.ok
        BadgeTone.Failed -> av.err
        else -> av.agent }
    return buildAnnotatedString {
        if (badge != null) {
            withStyle(SpanStyle(color = color)) { append(badge.first) }
            append(" · ")
        }
        append(envMeta(env, s, now))
    }
}

@Composable
private fun PollDeployJob(hub: Hub, job: MutableState<DeployJob?>, reload: () -> Unit) {
    WhileStarted(job.value?.id) {
        var j = job.value ?: return@WhileStarted
        while (!j.done && j.id.isNotEmpty()) {
            delay(JOB_POLL_MS)
            val was = j
            j = attempt { hub.deployJob(was.id) }
                .getOrElse { was.copy(lines = was.lines + (it.message ?: "Lost the deploy"), done = true) }
            job.value = j
        }
        reload()
    }
}

// Deploy: the deploy app's environments, what runs where, deploy and roll back with a confirm.
@Composable
fun DeployScreen(hub: Hub, onBack: () -> Unit) {
    val shownId by hub.store.state.select { it.shownId }
    val chat = shownId
    var app by rememberSaveable(chat) { mutableStateOf("") }
    val (load, reload) = rememberLoad(chat, app) { hub.deployStatus(app) }
    WhileStarted(chat, app) {
        while (true) {
            delay(STATUS_POLL_MS)
            reload()
        }
    }
    val job = remember(chat) { mutableStateOf<DeployJob?>(null) }
    var ask by remember { mutableStateOf<DeployAsk?>(null) }
    var picking by remember { mutableStateOf(false) }
    var env by rememberSaveable(chat, app) { mutableStateOf<String?>(null) }
    val link = openLink()
    val s = load.data
    TellPage {
        pageText("Deploy", app) {
            fact("App", app)
            fact("Environment", env)
        }
    }
    PollDeployJob(hub, job, reload)

    Column(Modifier.fillMaxSize()) {
        PageHeader("Deploy", onBack) { IconBtn("refresh", "Refresh", reload) }
        PageBody {
            LazyColumn(Modifier.fillMaxSize()) {
                if (s == null || load.error.isNotEmpty()) item { DeployProblem(hub, load, reload) }
                if (s != null) deployEnvs(s, { picking = true }) { env = it }
                job.value?.let { item { DeployJobRows(it, link) { job.value = null } } }
                if (s != null && s.serviceUrl.isNotEmpty()) {
                    item { MoreRow("Open the deploy service", { link(s.serviceUrl) }, start = Tokens.listPad) }
                }
                item { Spacer(Modifier.padding(bottom = Tokens.sp16)) }
            }
        }
    }
    if (picking && s != null) AppSheet(s, { app = it }) { picking = false }
    s?.envs?.firstOrNull { it.name == env }?.let { e ->
        val asks = EnvAsks(hub, s, e) { j -> if (j != null) job.value = j }
        EnvSheet(e, s, asks, { ask = it }) { env = null }
    }
    ask?.let { DeployDialog(it) { ask = null } }
}

@Composable
private fun DeployProblem(hub: Hub, load: Loaded<DeployStatus>, reload: () -> Unit) {
    if (load.error.contains("no deploy app")) {
        EmptyState("No deploy app here", "This repo has no .deploy/app.yaml", small = false, action = {
            SetupButton(hub, "deploy")
        })
    } else {
        LoadState("the deploys", load, reload)
    }
}

private fun LazyListScope.deployEnvs(s: DeployStatus, onApps: () -> Unit, onEnv: (String) -> Unit) {
    if (s.apps.size > 1) {
        item { FactRow("App", s.app, leads = true, onClick = onApps) }
    } else if (s.app.isNotEmpty()) {
        item { GroupHeading(s.app) }
    }
    items(s.envs, key = { it.name }) { e ->
        val line = envMetaLine(e, s, System.currentTimeMillis())
        ItemRow(e.label, { onEnv(e.name) }, RowLead.None, line = line)
    }
}

@Composable
private fun AppSheet(s: DeployStatus, onPick: (String) -> Unit, onDismiss: () -> Unit) =
    Sheet(onDismiss, "App", padded = false, full = false) {
        s.apps.forEach { a ->
            ChoiceRow(a, checked = a == s.app, onClick = {
                onDismiss()
                onPick(a)
            })
        }
    }

@Composable
private fun DeployDialog(a: DeployAsk, onDismiss: () -> Unit) {
    if (a.input != null) {
        val run = { v: String -> if (v.isNotBlank()) a.run(v.trim()) }
        TextDialog(a.title, a.input, a.action, run, onDismiss = onDismiss, detail = a.detail)
    } else {
        ConfirmDialog(a.title, a.detail, a.action, { a.run("") }, danger = true, onDismiss = onDismiss)
    }
}

// What Deploy and Roll back ask before they run.
private class EnvAsks(
    private val hub: Hub,
    private val s: DeployStatus,
    private val env: DeployEnv,
    private val started: (DeployJob?) -> Unit
) {
    private val warn = deployWarning(env)?.let { " $it" }.orEmpty()

    // Null asks for the branch or commit first.
    fun deploy(ref: String?): DeployAsk {
        val what = if (ref != null) {
            "Deploys ${shortSha(ref)} (HEAD of ${s.head.branch}) of ${s.app} to ${env.label} " +
                "through the deploy service."
        } else {
            "Branch or commit of ${s.app} to deploy to ${env.label} through the deploy service."
        }
        return DeployAsk(
            "Deploy to ${env.label}?",
            what + warn,
            "Deploy",
            { v -> hub.runDeploy(s.app, env.name, ref ?: v, started) },
            if (ref == null) s.head.branch else null,
        )
    }

    // Null when there is nothing to go back to.
    fun rollBack(): DeployAsk? {
        val to = env.rollbackTo
        val d = env.deployed
        if (to == null || d == null) return null
        val ago = agoShort(isoMillis(to.at), System.currentTimeMillis(), " ago")
        return DeployAsk(
            "Roll back ${env.label}?",
            "Redeploys ${shortSha(to.sha)} (deployed $ago) in place of ${shortSha(d.sha)}.$warn",
            "Roll back",
            { hub.rollbackDeploy(s.app, env.name, to.sha, started) },
        )
    }
}

// An environment: what runs there, and what to do with it.
@Composable
private fun EnvSheet(
    env: DeployEnv,
    s: DeployStatus,
    asks: EnvAsks,
    onAsk: (DeployAsk) -> Unit,
    onDismiss: () -> Unit
) {
    val link = openLink()
    val ask = { a: DeployAsk ->
        onDismiss()
        onAsk(a)
    }
    Sheet(onDismiss, env.label, padded = false, full = false) {
        Text(
            envMetaLine(env, s, System.currentTimeMillis()),
            Modifier.padding(horizontal = Tokens.listPad),
            style = Type.subheadline,
            color = av.fgMuted
        )
        ListRow("Deploy a branch or commit…", onClick = { ask(asks.deploy(null)) })
        env.deployed?.let { d ->
            ListRow("Open the commit on GitHub", onClick = {
                onDismiss()
                link("https://github.com/${s.repo}/commit/${d.sha}")
            })
        }
        ButtonRow(Modifier.padding(top = Tokens.sp4)) {
            asks.rollBack()?.let { a -> Button("Roll back", { ask(a) }, Modifier.weight(1f), fill = true) }
            Button("Deploy", {
                ask(asks.deploy(s.head.sha))
            }, Modifier.weight(1f), variant = ButtonVariant.Filled, fill = true)
        }
    }
}

// The deploy that was started here: its state, and its log behind a line.
@Composable
private fun DeployJobRows(j: DeployJob, link: (String) -> Unit, onClose: () -> Unit) {
    var log by rememberSaveable(j.id) { mutableStateOf(false) }
    val (state, color) = when {
        !j.done -> "Deploying" to av.agent
        j.ok -> "Deployed" to av.ok
        else -> "Failed" to av.err
    }
    ListRow("This deploy", stateLine(state, color), trailing = {
        if (j.done) IconBtn("close", "Close this deploy", onClose)
    })
    MoreRow(if (log) "Hide the log" else "Show the log", { log = !log }, start = Tokens.listPad)
    if (log) {
        Text(
            j.lines.joinToString("\n"),
            Modifier.horizontalScroll(rememberScrollState())
                .padding(horizontal = Tokens.listPad, vertical = Tokens.sp4),
            style = Mono,
            color = av.fg,
            softWrap = false
        )
    }
    if (j.url.isNotEmpty()) MoreRow("Open this deploy", { link(j.url) }, start = Tokens.listPad)
}
