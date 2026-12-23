package no.pradhan.agentview.nativeapp.codex

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import no.pradhan.agentview.nativeapp.app.BarEvent
import no.pradhan.agentview.nativeapp.app.BarState
import no.pradhan.agentview.nativeapp.app.FEATURES
import no.pradhan.agentview.nativeapp.app.appCounts
import no.pradhan.agentview.nativeapp.app.barHidden
import no.pradhan.agentview.nativeapp.app.barState
import no.pradhan.agentview.nativeapp.app.chatNotice
import no.pradhan.agentview.nativeapp.app.countChat
import no.pradhan.agentview.nativeapp.app.featureRows
import no.pradhan.agentview.nativeapp.app.shownFeature
import no.pradhan.agentview.nativeapp.app.splitText
import no.pradhan.agentview.nativeapp.chat.START_MODES
import no.pradhan.agentview.nativeapp.chat.build.BuildCardOpen
import no.pradhan.agentview.nativeapp.chat.build.BuildCardResume
import no.pradhan.agentview.nativeapp.chat.build.buildCard
import no.pradhan.agentview.nativeapp.chat.build.buildRows
import no.pradhan.agentview.nativeapp.chat.can
import no.pradhan.agentview.nativeapp.chat.checkedModel
import no.pradhan.agentview.nativeapp.chat.composer.ChecklistItem
import no.pradhan.agentview.nativeapp.chat.composer.FileEdit
import no.pradhan.agentview.nativeapp.chat.composer.Part
import no.pradhan.agentview.nativeapp.chat.composer.blockedRule
import no.pradhan.agentview.nativeapp.chat.composer.buildHistory
import no.pradhan.agentview.nativeapp.chat.composer.canSwitchToAuto
import no.pradhan.agentview.nativeapp.chat.composer.editFiles
import no.pradhan.agentview.nativeapp.chat.composer.ghostFor
import no.pradhan.agentview.nativeapp.chat.composer.joinMarks
import no.pradhan.agentview.nativeapp.chat.composer.latestChecklist
import no.pradhan.agentview.nativeapp.chat.composer.markLabel
import no.pradhan.agentview.nativeapp.chat.composer.modelRow
import no.pradhan.agentview.nativeapp.chat.composer.planApproveModes
import no.pradhan.agentview.nativeapp.chat.composer.planFeedback
import no.pradhan.agentview.nativeapp.chat.composer.planParagraphs
import no.pradhan.agentview.nativeapp.chat.composer.rememberPrompt
import no.pradhan.agentview.nativeapp.chat.composer.splitMarks
import no.pradhan.agentview.nativeapp.chat.composer.userParts
import no.pradhan.agentview.nativeapp.chat.failedLine
import no.pradhan.agentview.nativeapp.chat.findInChat
import no.pradhan.agentview.nativeapp.chat.findStart
import no.pradhan.agentview.nativeapp.chat.mergeTail
import no.pradhan.agentview.nativeapp.chat.recentInRepo
import no.pradhan.agentview.nativeapp.chat.startModeFor
import no.pradhan.agentview.nativeapp.chat.startTexts
import no.pradhan.agentview.nativeapp.chat.statusLine
import no.pradhan.agentview.nativeapp.chat.transcript.AgentFacts
import no.pradhan.agentview.nativeapp.chat.transcript.AgentNames
import no.pradhan.agentview.nativeapp.chat.transcript.Claim
import no.pradhan.agentview.nativeapp.chat.transcript.FoldRow
import no.pradhan.agentview.nativeapp.chat.transcript.Item
import no.pradhan.agentview.nativeapp.chat.transcript.Proposal
import no.pradhan.agentview.nativeapp.chat.transcript.RestorePlan
import no.pradhan.agentview.nativeapp.chat.transcript.StatusStep
import no.pradhan.agentview.nativeapp.chat.transcript.StepState
import no.pradhan.agentview.nativeapp.chat.transcript.StepWords
import no.pradhan.agentview.nativeapp.chat.transcript.TimelineInput
import no.pradhan.agentview.nativeapp.chat.transcript.TimelineRow
import no.pradhan.agentview.nativeapp.chat.transcript.agentGroup
import no.pradhan.agentview.nativeapp.chat.transcript.agentMeta
import no.pradhan.agentview.nativeapp.chat.transcript.buildTranscript
import no.pradhan.agentview.nativeapp.chat.transcript.chatTranscriptView
import no.pradhan.agentview.nativeapp.chat.transcript.diagramSummary
import no.pradhan.agentview.nativeapp.chat.transcript.editCount
import no.pradhan.agentview.nativeapp.chat.transcript.exploreLabelOf
import no.pradhan.agentview.nativeapp.chat.transcript.exploreRunsOf
import no.pradhan.agentview.nativeapp.chat.transcript.foldTurns
import no.pradhan.agentview.nativeapp.chat.transcript.needsEarlier
import no.pradhan.agentview.nativeapp.chat.transcript.newMarker
import no.pradhan.agentview.nativeapp.chat.transcript.newReplies
import no.pradhan.agentview.nativeapp.chat.transcript.openAtNew
import no.pradhan.agentview.nativeapp.chat.transcript.planStep
import no.pradhan.agentview.nativeapp.chat.transcript.proposalState
import no.pradhan.agentview.nativeapp.chat.transcript.rememberedOf
import no.pradhan.agentview.nativeapp.chat.transcript.replyBefore
import no.pradhan.agentview.nativeapp.chat.transcript.restorePlan
import no.pradhan.agentview.nativeapp.chat.transcript.rewindReplies
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.chat.transcript.shipStep
import no.pradhan.agentview.nativeapp.chat.transcript.stepLabel
import no.pradhan.agentview.nativeapp.chat.transcript.stepState
import no.pradhan.agentview.nativeapp.chat.transcript.stepTone
import no.pradhan.agentview.nativeapp.chat.transcript.stepWords
import no.pradhan.agentview.nativeapp.chat.transcript.stripRound
import no.pradhan.agentview.nativeapp.chat.transcript.timelineRows
import no.pradhan.agentview.nativeapp.chat.transcript.turnAnswers
import no.pradhan.agentview.nativeapp.chat.transcript.usedClaimState
import no.pradhan.agentview.nativeapp.chat.transcript.withLive
import no.pradhan.agentview.nativeapp.chat.trimHeld
import no.pradhan.agentview.nativeapp.chat.turnEnd
import no.pradhan.agentview.nativeapp.codex.autopilot.runCost
import no.pradhan.agentview.nativeapp.codex.jobs.RoutineForm
import no.pradhan.agentview.nativeapp.codex.jobs.failedJobs
import no.pradhan.agentview.nativeapp.codex.jobs.formEdits
import no.pradhan.agentview.nativeapp.codex.jobs.heldUntil
import no.pradhan.agentview.nativeapp.codex.jobs.jobMeta
import no.pradhan.agentview.nativeapp.codex.jobs.jobState
import no.pradhan.agentview.nativeapp.codex.jobs.money
import no.pradhan.agentview.nativeapp.codex.jobs.newRoutineFields
import no.pradhan.agentview.nativeapp.codex.jobs.parseSchedule
import no.pradhan.agentview.nativeapp.codex.jobs.routineForm
import no.pradhan.agentview.nativeapp.codex.jobs.runAsk
import no.pradhan.agentview.nativeapp.codex.jobs.scheduleOf
import no.pradhan.agentview.nativeapp.codex.jobs.tasksOf
import no.pradhan.agentview.nativeapp.codex.jobs.toggleConnector
import no.pradhan.agentview.nativeapp.codex.meetings.FoldEntry
import no.pradhan.agentview.nativeapp.codex.meetings.FoldFacts
import no.pradhan.agentview.nativeapp.codex.meetings.actionCount
import no.pradhan.agentview.nativeapp.codex.meetings.displayName
import no.pradhan.agentview.nativeapp.codex.meetings.filterMeetings
import no.pradhan.agentview.nativeapp.codex.meetings.foldMeetings
import no.pradhan.agentview.nativeapp.codex.meetings.groupMeetings
import no.pradhan.agentview.nativeapp.codex.meetings.inSeries
import no.pradhan.agentview.nativeapp.codex.meetings.isEvent
import no.pradhan.agentview.nativeapp.codex.meetings.isLate
import no.pradhan.agentview.nativeapp.codex.meetings.markSegments
import no.pradhan.agentview.nativeapp.codex.meetings.matchLabel
import no.pradhan.agentview.nativeapp.codex.meetings.meetingState
import no.pradhan.agentview.nativeapp.codex.meetings.notesTemplateCaret
import no.pradhan.agentview.nativeapp.codex.meetings.notesTemplateChips
import no.pradhan.agentview.nativeapp.codex.meetings.notesTemplateText
import no.pradhan.agentview.nativeapp.codex.meetings.pageMeta
import no.pradhan.agentview.nativeapp.codex.meetings.personInbox
import no.pradhan.agentview.nativeapp.codex.meetings.sameName
import no.pradhan.agentview.nativeapp.codex.meetings.seriesTitle
import no.pradhan.agentview.nativeapp.codex.meetings.stepMatch
import no.pradhan.agentview.nativeapp.codex.meetings.unanswered
import no.pradhan.agentview.nativeapp.codex.memory.MemoryFile
import no.pradhan.agentview.nativeapp.codex.memory.MemoryFolder
import no.pradhan.agentview.nativeapp.codex.memory.MemoryMark
import no.pradhan.agentview.nativeapp.codex.memory.appendRule
import no.pradhan.agentview.nativeapp.codex.memory.chatLearned
import no.pradhan.agentview.nativeapp.codex.memory.memoryGroups
import no.pradhan.agentview.nativeapp.codex.memory.memoryMark
import no.pradhan.agentview.nativeapp.codex.overview.SyncPaused
import no.pradhan.agentview.nativeapp.codex.overview.afterNextMeeting
import no.pradhan.agentview.nativeapp.codex.overview.nextFreeSlot
import no.pradhan.agentview.nativeapp.codex.sheets.composeDue
import no.pradhan.agentview.nativeapp.codex.sheets.monthCells
import no.pradhan.agentview.nativeapp.codex.sheets.quickDays
import no.pradhan.agentview.nativeapp.codex.sheets.repeatLabel
import no.pradhan.agentview.nativeapp.codex.tasks.cadenceLine
import no.pradhan.agentview.nativeapp.codex.tasks.cadenceOf
import no.pradhan.agentview.nativeapp.codex.tasks.groupOrder
import no.pradhan.agentview.nativeapp.codex.tasks.linkDomain
import no.pradhan.agentview.nativeapp.codex.tasks.linkPath
import no.pradhan.agentview.nativeapp.codex.tasks.linksIn
import no.pradhan.agentview.nativeapp.codex.tasks.moveRule
import no.pradhan.agentview.nativeapp.codex.tasks.taskGroup
import no.pradhan.agentview.nativeapp.codex.tasks.taskOrigin
import no.pradhan.agentview.nativeapp.codex.wiki.ProposalSource
import no.pradhan.agentview.nativeapp.codex.wiki.ReviewFilter
import no.pradhan.agentview.nativeapp.codex.wiki.approveAllChanges
import no.pradhan.agentview.nativeapp.codex.wiki.editedClaimText
import no.pradhan.agentview.nativeapp.codex.wiki.givenPreferences
import no.pradhan.agentview.nativeapp.codex.wiki.isOld
import no.pradhan.agentview.nativeapp.codex.wiki.memoryClaim
import no.pradhan.agentview.nativeapp.codex.wiki.neverStore
import no.pradhan.agentview.nativeapp.codex.wiki.pastAge
import no.pradhan.agentview.nativeapp.codex.wiki.proposalSource
import no.pradhan.agentview.nativeapp.codex.wiki.rejectChanges
import no.pradhan.agentview.nativeapp.codex.wiki.replaceTarget
import no.pradhan.agentview.nativeapp.codex.wiki.restatedClaim
import no.pradhan.agentview.nativeapp.codex.wiki.reviewList
import no.pradhan.agentview.nativeapp.codex.wiki.similarClaim
import no.pradhan.agentview.nativeapp.codex.wiki.staleFacts
import no.pradhan.agentview.nativeapp.codex.wiki.wikiAskText
import no.pradhan.agentview.nativeapp.net.ApiError
import no.pradhan.agentview.nativeapp.net.BinnedSession
import no.pradhan.agentview.nativeapp.net.Capabilities
import no.pradhan.agentview.nativeapp.net.ChatEvent
import no.pradhan.agentview.nativeapp.net.ChatRun
import no.pradhan.agentview.nativeapp.net.Connector
import no.pradhan.agentview.nativeapp.net.Finding
import no.pradhan.agentview.nativeapp.net.LiveAgent
import no.pradhan.agentview.nativeapp.net.LiveChat
import no.pradhan.agentview.nativeapp.net.LiveRun
import no.pradhan.agentview.nativeapp.net.McpServer
import no.pradhan.agentview.nativeapp.net.ModelInfo
import no.pradhan.agentview.nativeapp.net.Repo
import no.pradhan.agentview.nativeapp.net.SavedSession
import no.pradhan.agentview.nativeapp.net.SpawnedBuild
import no.pradhan.agentview.nativeapp.net.Worktree
import no.pradhan.agentview.nativeapp.net.menuModes
import no.pradhan.agentview.nativeapp.net.modeSteps
import no.pradhan.agentview.nativeapp.net.newestModels
import no.pradhan.agentview.nativeapp.net.protocolJson
import no.pradhan.agentview.nativeapp.ops.McpCounts
import no.pradhan.agentview.nativeapp.ops.McpFilter
import no.pradhan.agentview.nativeapp.ops.McpLogin
import no.pradhan.agentview.nativeapp.ops.McpMenu
import no.pradhan.agentview.nativeapp.ops.McpRow
import no.pradhan.agentview.nativeapp.ops.mcpDetailState
import no.pradhan.agentview.nativeapp.ops.mcpFilterCounts
import no.pradhan.agentview.nativeapp.ops.mcpList
import no.pradhan.agentview.nativeapp.ops.mcpMatches
import no.pradhan.agentview.nativeapp.ops.mcpStatusCounts
import no.pradhan.agentview.nativeapp.ops.mcpValidFilter
import no.pradhan.agentview.nativeapp.ops.setupPrompt
import no.pradhan.agentview.nativeapp.sessions.Workspace
import no.pradhan.agentview.nativeapp.sessions.binLeft
import no.pradhan.agentview.nativeapp.sessions.binMatches
import no.pradhan.agentview.nativeapp.sessions.binToggle
import no.pradhan.agentview.nativeapp.sessions.buildFact
import no.pradhan.agentview.nativeapp.sessions.chatBranch
import no.pradhan.agentview.nativeapp.sessions.chatMatches
import no.pradhan.agentview.nativeapp.sessions.chatPlace
import no.pradhan.agentview.nativeapp.sessions.foldedState
import no.pradhan.agentview.nativeapp.sessions.groupIdle
import no.pradhan.agentview.nativeapp.sessions.heldOrder
import no.pradhan.agentview.nativeapp.sessions.items
import no.pradhan.agentview.nativeapp.sessions.queryWords
import no.pradhan.agentview.nativeapp.sessions.since
import no.pradhan.agentview.nativeapp.sessions.withNew
import no.pradhan.agentview.nativeapp.ui.FilePath
import no.pradhan.agentview.nativeapp.ui.filePath
import no.pradhan.agentview.nativeapp.ui.loadErrorText
import no.pradhan.agentview.nativeapp.workspace.fileDiff
import no.pradhan.agentview.nativeapp.workspace.fileMention
import no.pradhan.agentview.nativeapp.workspace.findingFixPrompt
import no.pradhan.agentview.nativeapp.workspace.findingsFixPrompt
import no.pradhan.agentview.nativeapp.workspace.isSketchPath
import no.pradhan.agentview.nativeapp.workspace.isSpecPath
import no.pradhan.agentview.nativeapp.workspace.linesQuote
import no.pradhan.agentview.nativeapp.workspace.mentionOf
import no.pradhan.agentview.nativeapp.workspace.pathCopies
import no.pradhan.agentview.nativeapp.workspace.revertBlock
import no.pradhan.agentview.nativeapp.workspace.sketchDoc
import no.pradhan.agentview.nativeapp.workspace.sketchMatches
import no.pradhan.agentview.nativeapp.workspace.sketchProblem
import no.pradhan.agentview.nativeapp.workspace.sketchRename
import no.pradhan.agentview.nativeapp.workspace.specProgress
import no.pradhan.agentview.nativeapp.workspace.specPrompt
import no.pradhan.agentview.nativeapp.workspace.specSlug
import no.pradhan.agentview.nativeapp.workspace.specTasks
import no.pradhan.agentview.nativeapp.workspace.splitDiff
import no.pradhan.agentview.nativeapp.workspace.startTaskPrompt
import no.pradhan.agentview.nativeapp.workspace.withoutOpenTasks
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.io.File
import java.io.IOException
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZonedDateTime

// The cases in shared/fixtures also run in the desktop app's or shared/'s suites, so a case added there is
// checked against each implementation.
class SharedCasesTest {
    @Before fun zone() { codexZone = ZoneId.of("UTC") }

    private fun cases(file: String): List<JsonObject> =
        Json.parseToJsonElement(File("../../shared/fixtures/$file.json").readText()).jsonArray.map { it.jsonObject }

    private fun JsonObject.str(k: String) = getValue(k).jsonPrimitive.content

    private fun meetingRow(m: JsonObject, now: Long): Row {
        val f = SYNCED_FIELDS.getValue("meetings").associateWith { JsonNull as JsonElement }.toMutableMap()
        f["title"] = toJson(m.str("title"))
        f["starts_at"] = toJson(now + m.getValue("startsInHours").jsonPrimitive.long * 3_600_000)
        return Row(
            "meetings",
            m.str("title"),
            m.str("profile"),
            deleted = m["deleted"]?.jsonPrimitive?.booleanOrNull == true,
            f = f
        )
    }

    @Test fun question() {
        for (c in cases("question")) {
            val expected = c.getValue("expected").jsonPrimitive.boolean
            assertEquals(c.str("name"), expected, isQuestion(c.str("text")))
        }
    }

    @Test fun guessProfile() {
        val now = 1_800_000_000_000
        for (c in cases("guess-profile")) {
            val meetings = c.getValue("meetings").jsonArray.map { meetingRow(it.jsonObject, now) }
            assertEquals(
                c.str("name"),
                c.str("expected"),
                guessProfile(c.str("question"), meetings, c.str("fallback"), now)
            )
        }
    }

    @Test fun chatNotices() {
        val base = buildJsonObject {
            put("id", "a")
            put("title", "Fix tests")
            put("cwd", "/Users/me/agentview/")
        }
        for (c in cases("chat-notices")) {
            val before = JsonObject(base + c.getValue("before").jsonObject).decode<LiveChat>()
            val now = JsonObject(base + c.getValue("now").jsonObject).decode<LiveChat>()
            val n = chatNotice(before, now, c.getValue("muted").jsonPrimitive.boolean)
            val actual = n?.let {
                buildJsonObject {
                    put("kind", it.kind.name.lowercase())
                    put("title", it.title)
                    put("body", it.body)
                    if (it.sub.isNotEmpty()) put("sub", it.sub)
                }
            } ?: JsonNull
            assertEquals(c.str("name"), c.getValue("expected"), actual)
        }
    }

    @Test fun editCount() {
        for (c in cases("edit-count")) {
            val expected = c["expected"]?.takeIf {
                it !is JsonNull
            }?.jsonObject?.let {
                it.getValue("add").jsonPrimitive.long.toInt() to it.getValue("del").jsonPrimitive.long.toInt()
            }
            assertEquals(c.str("name"), expected, editCount(c.str("tool"), c.getValue("input").jsonObject))
        }
    }

    @Test fun editFileCases() {
        for (c in cases("edit-files")) {
            val expected = c.getValue("files").jsonArray.map { it.jsonObject }.map {
                val all = it.getValue("all").jsonPrimitive.boolean
                FileEdit(it.str("path"), it.str("mark"), it.str("to"), it.str("old"), it.str("new"), all)
            }
            assertEquals(c.str("name"), expected, editFiles(c.str("tool"), c.getValue("input").jsonObject))
        }
    }

    @Test fun editMarks() {
        for (c in cases("edit-marks")) {
            val n = c.getValue("count").jsonObject
            val want = c.getValue("expected").jsonObject.let { it.str("add") to it.str("del") }
            assertEquals(
                c.str("name"),
                want,
                no.pradhan.agentview.nativeapp.chat.transcript.editMarks(
                    n.getValue("add").jsonPrimitive.int,
                    n.getValue("del").jsonPrimitive.int
                )
            )
        }
    }

    @Test fun timelineRows() {
        val f = Json.parseToJsonElement(File("../../shared/fixtures/timeline-rows.json").readText()).jsonObject
        fun flag(o: JsonObject, k: String) = o[k]?.jsonPrimitive?.boolean ?: false
        for (c in f.getValue("states").jsonArray.map { it.jsonObject }) {
            val i = c.getValue("in").jsonObject
            val got = stepState(
                flag(i, "ended"),
                flag(i, "error"),
                flag(i, "denied"),
                flag(i, "stopped"),
                flag(i, "live")
            )
            assertEquals(c.str("name"), c.str("state"), got.wire)
        }
        for (c in f.getValue("rows").jsonArray.map { it.jsonObject }) {
            val input = c.getValue("in").jsonArray.map { it.jsonObject }.map { r ->
                TimelineInput(
                    r.str("id"),
                    r.str("name"),
                    StepState.entries.first { it.wire == r.str("state") },
                    flag(r, "agent")
                )
            }
            val want = c.getValue("out").jsonArray.map { it.jsonObject }.map { r ->
                val ids = r.getValue("ids").jsonArray.map { it.jsonPrimitive.content }
                when (r.str("kind")) {
                    "explored" -> TimelineRow.Explored(ids, r.str("label"))
                    "agents" -> TimelineRow.Agents(ids)
                    else -> TimelineRow.Step(ids, StepState.entries.first { it.wire == r.str("state") })
                }
            }
            assertEquals(c.str("name"), want, timelineRows(input))
        }
        for (c in f.getValue("words").jsonArray.map { it.jsonObject }) {
            val input = c.getValue("in").jsonArray.map { it.jsonObject }.mapIndexed { i, r ->
                val state = r["state"]?.jsonPrimitive?.content ?: "done"
                TimelineInput(
                    "$i",
                    r.str("name"),
                    StepState.entries.first { it.wire == state },
                    path = r["path"]?.jsonPrimitive?.content.orEmpty()
                )
            }
            assertEquals(
                c.str("name"),
                StepWords(c.str("text"), c["failed"]?.jsonPrimitive?.int ?: 0),
                stepWords(input)
            )
        }
    }

    @Test fun agentRows() {
        val f = Json.parseToJsonElement(File("../../shared/fixtures/agent-rows.json").readText()).jsonObject
        fun facts(o: JsonObject) = AgentFacts(
            o.str("type"),
            o.getValue("steps").jsonPrimitive.int,
            o.getValue("tokens").takeIf { it !is JsonNull }?.jsonPrimitive?.long,
            o.getValue("ms").jsonPrimitive.long,
        )
        for (c in f.getValue("meta").jsonArray.map { it.jsonObject }) {
            assertEquals(c.str("name"), c.str("text"), agentMeta(facts(c.getValue("in").jsonObject)))
        }
        for (c in f.getValue("groups").jsonArray.map { it.jsonObject }) {
            val g = agentGroup(c.getValue("in").jsonArray.map { facts(it.jsonObject) })
            assertEquals(c.str("name"), c.getValue("shown").jsonPrimitive.int, g.shown)
            assertEquals(c.str("name"), c.str("more"), g.more)
            assertEquals(c.str("name"), c.str("combined"), g.combined)
        }
        fun names(o: JsonObject) = AgentNames(
            o.getValue("startedAt").jsonPrimitive.long,
            o.str("description"),
            o.str("type")
        )
        for (c in f.getValue("live").jsonArray.map { it.jsonObject }) {
            val live = c.getValue("live").takeIf { it !is JsonNull }?.jsonObject?.let { names(it) }
            val got = withLive(names(c.getValue("own").jsonObject), c.getValue("known").jsonPrimitive.boolean, live)
            assertEquals(c.str("name"), names(c.getValue("out").jsonObject), got)
        }
        for (c in f.getValue("elapsed").jsonArray.map { it.jsonObject }) {
            assertEquals(c.str("text"), no.pradhan.agentview.nativeapp.ops.elapsed(c.getValue("ms").jsonPrimitive.long))
        }
    }

    @Test fun exploreRuns() {
        for (c in cases("explore-runs")) {
            val rows = c.getValue("rows").jsonArray.map { it.jsonObject }
            val runs = exploreRunsOf(
                rows.map { r ->
                    r["name"]?.takeIf {
                        it !is JsonNull
                    }?.jsonPrimitive?.content to r.getValue("ok").jsonPrimitive.boolean
                }
            )
            assertEquals(
                c.str("name"),
                c.getValue(
                    "runs"
                ).jsonArray.map {
                    it.jsonObject.let { r ->
                        r.getValue("start").jsonPrimitive.int until r.getValue("end").jsonPrimitive.int
                    }
                },
                runs
            )
            assertEquals(
                c.str("name"),
                c.getValue("labels").jsonArray.map { it.jsonPrimitive.content },
                runs.map { r -> exploreLabelOf(rows.slice(r).map { it.str("name") }) }
            )
        }
    }

    @Test fun openAtNew() {
        for (c in cases("open-at-new")) {
            val items = c.getValue("rows").jsonArray.map { it.jsonObject }.map { r ->
                if (r.str("kind") == "assistant") {
                    Item.Assistant(
                        r.str("id"),
                        "",
                        r.getValue("streaming").jsonPrimitive.boolean
                    )
                } else {
                    Item.System(r.str("id"), "")
                }
            }
            val newId = c.getValue("newId").takeIf { it !is JsonNull }?.jsonPrimitive?.content
            assertEquals(
                c.str("name"),
                c["expected"]?.takeIf { it !is JsonNull }?.jsonPrimitive?.content,
                openAtNew(items, newId)
            )
        }
    }

    @Test fun stepLabels() {
        for (c in cases("step-label")) {
            val l = stepLabel(c.str("tool"), c.getValue("input").jsonObject, c.str("cwd"))
            val expected = listOf(
                c.str("verb"),
                c.str("object"),
                c["mono"]?.jsonPrimitive?.boolean == true,
                c["cmd"]?.jsonPrimitive?.content,
                c.str("tone")
            )
            assertEquals(
                c.str("name"),
                expected,
                listOf(l.verb, l.obj, l.mono, l.cmd, stepTone(c.str("tool")).name.lowercase())
            )
        }
    }

    @Test fun shipStepCases() {
        for (c in cases("ship-step")) {
            val result = c.nullable(
                "result"
            )?.let {
                ChatEvent(
                    id = "r",
                    kind = "tool_result",
                    text = it.jsonPrimitive.content,
                    isError = c["isError"]?.jsonPrimitive?.boolean == true
                )
            }
            val l = shipStep(c.str("command"), result)
            val expected = c.nullable(
                "verb"
            )?.let { listOf(it.jsonPrimitive.content, c.str("object"), c.nullable("url")?.jsonPrimitive?.content) }
            assertEquals(c.str("name"), expected, l?.let { listOf(it.verb, it.obj, it.url) })
        }
    }

    @Test fun planStepCases() {
        for (c in cases("plan-step")) {
            val result = c.nullable(
                "result"
            )?.let {
                ChatEvent(
                    id = "r",
                    kind = "tool_result",
                    text = it.jsonPrimitive.content,
                    isError = c["isError"]?.jsonPrimitive?.boolean == true
                )
            }
            val l = planStep(c.str("plan"), result)
            assertEquals(
                c.str("name"),
                listOf(c.str("verb"), c.str("object"), c.nullable("note")?.jsonPrimitive?.content),
                listOf(l.verb, l.obj, l.note)
            )
        }
    }

    @Test fun newMarkerCases() {
        val f = Json.parseToJsonElement(File("../../shared/fixtures/new-marker.json").readText()).jsonObject
        val rows = f.getValue("rows").jsonArray.map { it.jsonObject }
        val items = rows.map { r ->
            when (r.str("kind")) {
                "user" -> Item.User(r.str("id"), "", r.getValue("at").jsonPrimitive.long, false, false)
                "assistant" -> Item.Assistant(r.str("id"), "", r["streaming"]?.jsonPrimitive?.boolean == true)
                else -> Item.System(r.str("id"), "")
            }
        }
        val ats = rows.associate { it.str("id") to it.getValue("at").jsonPrimitive.long }
        for (c in f.getValue("marker").jsonArray.map { it.jsonObject }) {
            assertEquals(
                c.str("name"),
                c.getValue("expected").takeIf { it !is JsonNull }?.jsonPrimitive?.content,
                newMarker(items, ats, c.getValue("seen").jsonPrimitive.long, c.getValue("openedAt").jsonPrimitive.long)
            )
        }
        for (c in f.getValue("replies").jsonArray.map { it.jsonObject }) {
            assertEquals(c.str("name"), c.getValue("expected").jsonPrimitive.int, newReplies(items, c.str("lastSeen")))
        }
    }

    @Test fun planComments() {
        val f = Json.parseToJsonElement(File("../../shared/fixtures/plan-comments.json").readText()).jsonObject
        fun strings(e: JsonElement) = e.jsonArray.map { it.jsonPrimitive.content }
        for (c in f.getValue(
            "paragraphs"
        ).jsonArray.map { it.jsonObject }) assertEquals(
            c.str("name"),
            strings(c.getValue("expected")),
            planParagraphs(c.str("plan"))
        )
        for (c in f.getValue("feedback").jsonArray.map { it.jsonObject }) {
            val notes = c.getValue(
                "notes"
            ).jsonObject.entries.associate { it.key.toInt() to it.value.jsonPrimitive.content }
            assertEquals(c.str("name"), c.str("expected"), planFeedback(strings(c.getValue("paragraphs")), notes))
        }
        for (c in f.getValue(
            "blocked"
        ).jsonArray.map { it.jsonObject }) assertEquals(c.str("rule"), c.str("expected"), blockedRule(c.str("rule")))
        for (c in f.getValue(
            "switchToAuto"
        ).jsonArray.map { it.jsonObject }) assertEquals(
            c.str("name"),
            c.getValue("expected").jsonPrimitive.boolean,
            canSwitchToAuto(c.str("tool"), c.str("mode"), c.str("provider"))
        )
        for (c in f.getValue(
            "planApprove"
        ).jsonArray.map { it.jsonObject }) assertEquals(
            c.str("name"),
            strings(c.getValue("expected")),
            planApproveModes(c.str("mode"), c.str("provider")).map { it.first }
        )
    }

    @Test fun needsEarlierCases() {
        for (c in cases("needs-earlier")) {
            fun n(k: String) = c.getValue(k).jsonPrimitive.int
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonPrimitive.boolean,
                needsEarlier(n("replies"), n("earlier"), n("autoLoads"))
            )
        }
    }

    @Test fun workFold() {
        for (c in cases("work-fold")) {
            val events = c.getValue("events").jsonArray.map { it.decode<ChatEvent>() }
            val rows = foldTurns(buildTranscript(events), events)
            assertEquals(
                c.str("name"),
                c.getValue("rows").jsonArray.map { it.jsonPrimitive.content },
                rows.map { it.key }
            )
            val lines = rows.filterIsInstance<FoldRow.Fold>().map { it.words }
            assertEquals(
                c.str("name"),
                c.getValue(
                    "lines"
                ).jsonArray.map {
                    it.jsonObject.let { t ->
                        StepWords(
                            t.str("text"),
                            t["failed"]?.jsonPrimitive?.int ?: 0
                        )
                    }
                },
                lines
            )
            c["steps"]?.let { expected ->
                val want = expected.jsonArray.map { turn ->
                    turn.jsonArray.map { s ->
                        s.jsonObject.let {
                            StatusStep(
                                it.str("id"),
                                it.str("title"),
                                it["done"]?.jsonPrimitive?.boolean == true
                            )
                        }
                    }
                }
                assertEquals(c.str("name"), want, rows.filterIsInstance<FoldRow.Fold>().map { it.steps })
            }
            c["proposed"]?.let { expected ->
                val want = expected.jsonArray.map { turn ->
                    turn.jsonArray.map { p ->
                        p.jsonObject.let {
                            Proposal(
                                it.str("id"),
                                it.str("text")
                            )
                        }
                    }
                }
                assertEquals(c.str("name"), want, rows.filterIsInstance<FoldRow.Fold>().map { it.proposed })
            }
            c["now"]?.let { expected ->
                assertEquals(
                    c.str("name"),
                    expected.jsonArray.map { it.jsonPrimitive.content },
                    rows.filterIsInstance<FoldRow.Fold>().map { it.now }
                )
            }
            c["claims"]?.let { expected ->
                val want = expected.jsonArray.map { turn ->
                    turn.jsonArray.map { p ->
                        p.jsonObject.let {
                            Claim(
                                it.str("id"),
                                it.str("text"),
                                it.str("where")
                            )
                        }
                    }
                }
                assertEquals(c.str("name"), want, rows.filterIsInstance<FoldRow.Fold>().map { it.claims })
            }
            c["edits"]?.let { expected ->
                assertEquals(
                    c.str("name"),
                    expected.jsonArray.map {
                        it.jsonObject.let { e ->
                            e.getValue("add").jsonPrimitive.int to e.getValue("del").jsonPrimitive.int
                        }
                    },
                    rows.filterIsInstance<FoldRow.Fold>().map { it.work.add to it.work.del }
                )
            }
        }
    }

    @Test fun buildCards() {
        for (c in cases("build-card")) {
            val input = c.getValue("input").jsonObject
            fun opt(k: String) = (input[k] as? JsonPrimitive)?.contentOrNull ?: ""
            val builds = c.getValue("builds").jsonArray.map { it.decode<SpawnedBuild>() }
            val got = buildCard(
                opt("spec"),
                opt("request"),
                c.nullable("result")?.jsonPrimitive?.content,
                c.getValue("index").jsonPrimitive.int,
                builds
            )
            val want = c.getValue("expected").jsonObject
            val open = (want["open"] as? JsonObject)?.let { o ->
                o["chat"]?.let {
                    BuildCardOpen.Chat(it.jsonPrimitive.content)
                } ?: BuildCardOpen.Session(o.str("session"))
            }
            val resume = (want["resume"] as? JsonObject)?.let { r ->
                BuildCardResume(r.str("chat"), r.str("run"), r.str("label"))
            }
            assertEquals(
                c.str("name"),
                listOf(
                    want.str("title"),
                    want.str("status"),
                    want.str("tasks"),
                    want.str("round"),
                    open,
                    want.getValue("found").jsonPrimitive.boolean,
                    resume,
                    want.nullable("spec")?.jsonPrimitive?.content
                ),
                listOf(got.title, got.status, got.tasks, got.round, got.open, got.found, got.resume, got.spec)
            )
        }
    }

    @Test fun taskGroupCases() {
        for (c in cases("task-groups")) {
            val task = c["task"]?.jsonObject
            val got: Any? = if (task != null) {
                taskGroup(
                    task.nullable("status")?.jsonPrimitive?.contentOrNull,
                    task.nullable("at")?.jsonPrimitive?.longOrNull,
                    task.nullable("group_name")?.jsonPrimitive?.contentOrNull,
                    c.getValue("endOfToday").jsonPrimitive.long
                )
            } else {
                groupOrder(c.getValue("groups").jsonArray.map { it.jsonPrimitive.content })
            }
            val e = c.getValue("expected")
            val want: Any? = if (e is JsonArray) e.map { it.jsonPrimitive.content } else e.jsonPrimitive.contentOrNull
            assertEquals(c.str("name"), want, got)
        }
    }

    @Test fun suggestionCases() {
        for (c in cases("suggestions")) {
            val r = c.getValue("row").jsonObject
            val got = no.pradhan.agentview.nativeapp.codex.tasks.suggestionsOf(
                r["draft"]?.jsonPrimitive?.contentOrNull,
                r["solutions"]?.jsonPrimitive?.contentOrNull
            )
                .map { listOf(it.label, it.draft) }
            val want = c.getValue("expected").jsonArray.map {
                listOf(it.jsonObject.str("label"), it.jsonObject.str("draft"))
            }
            assertEquals(c.str("name"), want, got)
        }
    }

    @Test fun meetingFoldCases() {
        for (c in cases("meeting-fold")) {
            val rows = c.getValue("rows").jsonArray.map { it.jsonObject }
            val flag = { r: JsonObject, k: String -> r[k]?.jsonPrimitive?.booleanOrNull == true }
            val got = foldMeetings(rows) {
                val f = listOf("series", "notes", "recorded", "actions", "live").map { k -> flag(it, k) }
                FoldFacts(f[0], f[1], f[2], f[3], f[4])
            }.map { e ->
                when (e) {
                    is FoldEntry.Fold -> e.rows.map { it.str("id") }
                    is FoldEntry.One -> e.m.str("id")
                }
            }
            val want = c.getValue("expected").jsonArray.map { e ->
                if (e is JsonArray) e.map { it.jsonPrimitive.content } else e.jsonPrimitive.content
            }
            assertEquals(c.str("name"), want, got)
        }
    }

    @Test fun sessionRowCases() {
        for (c in cases("session-row")) {
            val row = c["row"]?.jsonObject
            val group = c["group"]?.jsonObject
            val got: Any? = when {
                row?.str("kind") == "chat" -> since(
                    row.getValue("lastModified").jsonPrimitive.long,
                    c.getValue("now").jsonPrimitive.long
                )
                row != null -> buildFact(
                    row.str("state"),
                    row.getValue("done").jsonPrimitive.int,
                    row.getValue("total").jsonPrimitive.int
                )
                group != null -> groupIdle(
                    group.getValue("open").jsonPrimitive.int,
                    group.getValue("last").jsonPrimitive.long,
                    c.getValue("now").jsonPrimitive.long
                )
                else -> foldedState(c.getValue("states").jsonArray.map { it.jsonPrimitive.content })?.name?.lowercase()
            }
            val want: Any? = c.nullable("expected")?.jsonPrimitive?.let { it.booleanOrNull ?: it.content }
            assertEquals(c.str("name"), want, got)
        }
    }

    @Test fun buildRowsCases() {
        for (c in cases("build-rows")) {
            val got = buildRows(c.getValue("builds").jsonArray.map { it.decode<SpawnedBuild>() })
            val want = c.getValue(
                "expected"
            ).jsonArray.map { it.jsonObject }.map { w ->
                listOf(
                    w.str("sessionId"),
                    w.nullable("chatId")?.jsonPrimitive?.content,
                    w.str("title"),
                    w.str("status"),
                    w.getValue("needs").jsonPrimitive.boolean,
                    w.str("meta"),
                    w.nullable("spec")?.jsonPrimitive?.content,
                    (w["resume"] as? JsonObject)?.let { r ->
                        BuildCardResume(r.str("chat"), r.str("run"), r.str("label"))
                    }
                )
            }
            assertEquals(
                c.str("name"),
                want,
                got.map { listOf(it.sessionId, it.chatId, it.title, it.status, it.needs, it.meta, it.spec, it.resume) }
            )
        }
    }

    @Test fun remembered() {
        for (c in cases("remembered")) {
            val events = c.getValue("events").jsonArray.map { it.decode<ChatEvent>() }
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonArray.map { it.jsonPrimitive.content },
                rememberedOf(buildTranscript(events))
            )
        }
    }

    @Test fun memoryMarks() {
        for (c in cases("memory-marks")) {
            val facts = c.getValue("facts").jsonArray.map { it.jsonObject }.map { o ->
                val f = SYNCED_FIELDS.getValue("facts").associateWith { JsonNull as JsonElement }.toMutableMap()
                for (k in listOf("text", "state")) o[k]?.let { f[k] = it }
                Row("facts", o.str("id"), o.str("profile"), f = f)
            }
            val want = c.nullable("expected")?.jsonObject?.let { MemoryMark(it.str("mark"), it.str("claim")) }
            assertEquals(
                c.str("name"),
                want,
                memoryMark(
                    c.getValue("file").decode<MemoryFile>(),
                    facts,
                    c.str("profile"),
                    c.getValue("now").jsonPrimitive.long
                )
            )
        }
    }

    @Test fun memoryGroups() {
        for (c in cases("memory-groups")) {
            val facts = c.getValue("facts").jsonArray.map { it.jsonObject }.map { o ->
                val f = SYNCED_FIELDS.getValue("facts").associateWith { JsonNull as JsonElement }.toMutableMap()
                for (k in listOf("text", "at", "used_at", "pinned", "state", "page_id", "superseded_by")) {
                    o[k]?.let { f[k] = it }
                }
                Row("facts", o.str("id"), "work", deleted = "deleted" in o, f = f)
            }
            val g = memoryGroups(
                facts,
                c.getValue("folders").decode<List<MemoryFolder>>(),
                c.str("query"),
                c.getValue("now").jsonPrimitive.long
            )
            assertEquals(
                c.str("name"),
                c.getValue("expected").decode<Map<String, List<String>>>(),
                mapOf(
                    "waiting" to g.waiting.map { it.id },
                    "yours" to g.yours.map { it.id },
                    "stale" to g.stale.map { it.id },
                    "projects" to g.projects.map { it.path },
                    "retired" to g.retired.map { it.id }
                )
            )
        }
    }

    @Test fun chatLearned() {
        for (c in cases("chat-learned")) {
            val facts = c.getValue("facts").jsonArray.map { it.jsonObject }.map { o ->
                val f = SYNCED_FIELDS.getValue("facts").associateWith { JsonNull as JsonElement }.toMutableMap()
                for (k in listOf("text", "added_by", "at", "state", "page_id", "superseded_by")) o[k]?.let { f[k] = it }
                Row("facts", o.str("id"), "work", deleted = "deleted" in o, f = f)
            }
            val want = c.getValue("want").jsonArray.map { it.jsonObject }.map { o ->
                o.str("id") to o.str("text")
            }
            val turn = c.getValue("turn").jsonPrimitive.long.takeUnless { c.getValue("running").jsonPrimitive.boolean }
            val got = chatLearned(facts, c.str("chat"), turn)
            assertEquals(c.str("name"), want, got.map { it.fact.id to it.line })
        }
    }

    @Test fun mergeTail() {
        fun events(
            c: JsonObject,
            k: String
        ) = c.getValue(k).jsonArray.map { ChatEvent(id = it.jsonPrimitive.content, kind = "user") }
        for (c in cases("merge-tail")) {
            val (merged, earlier) = mergeTail(
                events(c, "held"),
                c.getValue("heldEarlier").jsonPrimitive.int,
                events(c, "tail"),
                c.getValue("earlier").jsonPrimitive.int
            )
            assertEquals(c.str("name"), events(c, "expected").map { it.id }, merged.map { it.id })
            assertEquals(c.str("name"), c.getValue("expectedEarlier").jsonPrimitive.int, earlier)
        }
    }

    @Test fun trimHeld() {
        fun events(
            c: JsonObject,
            k: String
        ) = c.getValue(k).jsonArray.map { ChatEvent(id = it.jsonPrimitive.content, kind = "user") }
        for (c in cases("trim-held")) {
            val (kept, earlier) = trimHeld(
                events(c, "events"),
                c.getValue("earlier").jsonPrimitive.int,
                c.getValue("max").jsonPrimitive.int,
                c.getValue("keep").jsonPrimitive.int
            )
            assertEquals(c.str("name"), events(c, "expected").map { it.id }, kept.map { it.id })
            assertEquals(c.str("name"), c.getValue("expectedEarlier").jsonPrimitive.int, earlier)
        }
    }

    @Test fun stripRound() {
        for (c in cases("strip-round")) assertEquals(c.str("name"), c.str("expected"), stripRound(c.str("text")))
    }

    @Test fun hubRetryWaits() {
        for (c in cases("hub-retry")) {
            val status = c.nullable("status")?.jsonPrimitive?.int
            val error = when (status) { null -> IllegalStateException(
                "rejected"
            )
                0 -> IOException("timeout")
                else -> ApiError("failed", status) }
            assertEquals(
                c.str("name"),
                c.nullable("expected")?.jsonPrimitive?.long,
                hubRetry(c.getValue("failures").jsonPrimitive.int, error)
            )
        }
    }

    @Test fun loadErrors() {
        for (c in cases("load-error")) assertEquals(c.str("name"), c.str("expected"), loadErrorText(c.str("raw")))
    }

    private fun JsonObject.nullable(k: String) = this[k]?.takeIf { it !is JsonNull }

    private inline fun <reified T> JsonElement.decode(): T = protocolJson.decodeFromJsonElement(this)

    @Test fun attachments() {
        for (c in cases("attachments")) {
            val s = splitMarks(c.str("text"))
            assertEquals(c.str("name"), c.str("body"), s.body)
            assertEquals(c.str("name"), c.getValue("marks").jsonArray.map { it.jsonPrimitive.content }, s.marks)
            assertEquals(
                c.str("name"),
                c.getValue("names").jsonArray.map { it.jsonPrimitive.content },
                s.marks.map { markLabel(it) }
            )
            assertEquals(c.str("name"), c.str("joined"), joinMarks(s.body, s.marks))
        }
    }

    @Test fun userParts() {
        for (c in cases("user-parts")) {
            val expected = c.getValue("parts").jsonArray.map {
                val p = it.jsonObject
                p["image"]?.let { i -> Part.Image(i.jsonPrimitive.content) } ?: Part.Text(p.str("text"))
            }
            assertEquals(c.str("name"), expected, userParts(c.str("text")))
        }
    }

    @Test fun latestChecklist() {
        for (c in cases("checklist-events")) {
            val events = c.getValue("events").jsonArray.map { it.decode<ChatEvent>() }
            val expected = c.nullable(
                "expected"
            )?.jsonArray?.map {
                ChecklistItem(
                    it.jsonObject.str("content"),
                    it.jsonObject.str("activeForm"),
                    it.jsonObject.str("status")
                )
            }
            assertEquals(c.str("name"), expected, latestChecklist(events))
        }
    }

    @Test fun startMode() {
        for (c in cases("start-mode")) {
            val mode = c.nullable("mode")?.jsonPrimitive?.content
            assertEquals(
                c.str("name"),
                c.nullable("expected")?.jsonPrimitive?.content,
                startModeFor(mode, c.nullable("provider")?.jsonPrimitive?.content)
            )
        }
    }

    @Test fun startTextsCases() {
        for (c in cases("start-texts")) {
            val m = START_MODES.first { it.label == c.str("start") }
            assertEquals(c.str("name"), c.nullable("mode")?.jsonPrimitive?.content, m.mode)
            val draft = c.nullable("draft")?.jsonPrimitive?.content
            assertEquals(
                c.str("name"),
                draft to c.nullable("first")?.jsonPrimitive?.content,
                startTexts(m, c.nullable("text")?.jsonPrimitive?.content)
            )
        }
    }

    @Test fun recentInRepoCases() {
        for (c in cases("recent-in-repo")) {
            val saved = c.getValue(
                "saved"
            ).jsonArray.map {
                it.jsonObject.let { s ->
                    SavedSession(
                        s.str("sessionId"),
                        cwd = s.str("cwd"),
                        lastModified = s.getValue("lastModified").jsonPrimitive.long
                    )
                }
            }
            val open = c.getValue("open").jsonArray.map { it.jsonPrimitive.content }
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonArray.map { it.jsonPrimitive.content },
                recentInRepo(saved, open, c.str("cwd")).map { it.sessionId }
            )
        }
    }

    @Test fun chatPlaces() {
        val world = Json.parseToJsonElement(File("../../shared/fixtures/chat-place.json").readText()).jsonObject
        val ws = Workspace(
            repos = world.getValue("repos").jsonArray.map { Repo(it.jsonObject.str("name"), it.jsonObject.str("cwd")) },
            trees = world.getValue(
                "trees"
            ).jsonArray.map {
                Worktree(
                    repo = it.jsonObject.str("repo"),
                    cwd = it.jsonObject.str("cwd"),
                    name = it.jsonObject.str("name")
                )
            },
        )
        for (c in world.getValue(
            "cases"
        ).jsonArray.map { it.jsonObject }) assertEquals(c.str("name"), c.str("expected"), chatPlace(ws, c.str("cwd")))
    }

    @Test fun taskChatPrompt() {
        for (c in cases("task-chat-prompt")) {
            val t = c.getValue("task").jsonObject
            assertEquals(
                c.str("name"),
                c.str("expected"),
                taskChatPrompt(
                    t.nullable("id")?.jsonPrimitive?.content,
                    t.nullable("status")?.jsonPrimitive?.content,
                    t.nullable("title")?.jsonPrimitive?.content,
                    t.nullable("text")?.jsonPrimitive?.content,
                    t.nullable("sourceUrl")?.jsonPrimitive?.content,
                    t.nullable("sameProfile")?.jsonPrimitive?.boolean ?: false
                )
            )
        }
    }

    @Test fun chatSessionOf() {
        for (c in cases(
            "chat-session-of"
        )) assertEquals(
            c.str("name"),
            c.nullable("expected")?.jsonPrimitive?.content,
            chatSessionOf(c.nullable("url")?.jsonPrimitive?.content)
        )
    }

    @Test fun turnEnd() {
        for (c in cases("turn-end")) {
            val events = c.getValue(
                "events"
            ).jsonArray.mapIndexed { i, e ->
                JsonObject(
                    mapOf("id" to toJson("e$i")) + e.jsonObject
                ).decode<ChatEvent>()
            }
            assertEquals(c.str("name"), c.str("turnEnd"), turnEnd(events, c.str("label")))
            assertEquals(
                c.str("name"),
                c.getValue("failedLine").jsonPrimitive.contentOrNull,
                failedLine(events, c.str("label"))
            )
        }
    }

    @Test fun promptHistory() {
        for (c in cases("prompt-history")) {
            val stored = c.getValue("stored").jsonArray.map { it.jsonPrimitive.content }
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonArray.map { it.jsonPrimitive.content },
                rememberPrompt(c.str("text"), stored)
            )
        }
    }

    @Test fun ghostFor() {
        for (c in cases("ghost-for")) {
            val events = c.getValue(
                "events"
            ).jsonArray.mapIndexed { i, e ->
                JsonObject(
                    mapOf("id" to toJson("e$i")) + e.jsonObject
                ).decode<ChatEvent>()
            }
            val saved = c.getValue("saved").jsonArray.map { it.jsonPrimitive.content }
            assertEquals(c.str("name"), c.str("expected"), ghostFor(c.str("text"), buildHistory(events, saved)))
        }
    }

    @Test fun turnAnswers() {
        for (c in cases("turn-answers")) {
            val events = c.getValue("events").jsonArray.map { it.decode<ChatEvent>() }
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonArray.map { it.jsonPrimitive.content }.toSet(),
                turnAnswers(buildTranscript(events), c["running"]?.jsonPrimitive?.boolean == true)
            )
        }
    }

    @Test fun rewindRepliesCases() {
        for (c in cases("rewind-replies")) {
            val events = c.getValue("events").jsonArray.map { it.decode<ChatEvent>() }
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonObject.mapValues { it.value.jsonPrimitive.content },
                rewindReplies(buildTranscript(events)).mapValues { it.value.id }
            )
        }
    }

    @Test fun restorePlanCases() {
        for (c in cases("rewind-restore")) {
            val strs = { k: String -> c.getValue(k).jsonArray.map { it.jsonPrimitive.content } }
            val bool = { k: String -> c.getValue(k).jsonPrimitive.boolean }
            assertEquals(
                c.str("name"),
                RestorePlan(strs("choices"), bool("files"), bool("fork")),
                restorePlan(c.str("choice"), bool("canFork"), bool("hasBefore"))
            )
        }
    }

    @Test fun runsInTerminalCases() {
        for (c in cases(
            "run-in-terminal"
        )) assertEquals(
            c.str("name"),
            c.getValue("run").jsonPrimitive.boolean,
            no.pradhan.agentview.nativeapp.ui.runsInTerminal(c.str("lang"))
        )
    }

    @Test fun chatTranscriptViewCases() {
        for (c in cases("transcript-view-chat")) {
            val picks = c.getValue("picks").jsonObject.mapValues { it.value.jsonPrimitive.content }
            assertEquals(c.str("name"), c.str("view"), chatTranscriptView(picks, c.str("chat"), c.str("fallback")))
        }
    }

    @Test fun replyBeforeCases() {
        for (c in cases("reply-before")) {
            val events = c.getValue("events").jsonArray.map { it.decode<ChatEvent>() }
            assertEquals(
                c.str("name"),
                c["expected"]?.jsonPrimitive?.contentOrNull,
                replyBefore(buildTranscript(events), c.str("prompt"))
            )
        }
    }

    @Test fun chatFind() {
        for (c in cases("chat-find")) {
            val events = c.getValue("events").jsonArray.map { it.decode<ChatEvent>() }
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonArray.map { it.jsonPrimitive.content },
                findInChat(events, c.str("query"), c["at"]?.jsonPrimitive?.long)
            )
        }
    }

    @Test fun findStartCases() {
        for (c in cases("find-start")) {
            val events = c.getValue("events").jsonArray.map { it.decode<ChatEvent>() }
            val hits = c.getValue("hits").jsonArray.map { it.jsonPrimitive.content }
            val at = c.getValue("at").takeIf { it !is JsonNull }?.jsonPrimitive?.long
            assertEquals(c.str("name"), c.getValue("expected").jsonPrimitive.int, findStart(events, hits, at))
        }
    }

    @Test fun filePathCases() {
        for (c in cases("file-path")) {
            val expected = c.getValue(
                "expected"
            ).takeIf { it !is JsonNull }?.jsonObject?.let { FilePath(it.str("path"), it["line"]?.jsonPrimitive?.int) }
            assertEquals(
                c.str("name"),
                expected,
                filePath(c.str("text"), c["link"]?.jsonPrimitive?.booleanOrNull == true)
            )
        }
    }

    @Test fun chatSearchCases() {
        for (c in cases("chat-search")) {
            val saved = c.getValue("saved").takeIf { it !is JsonNull }?.jsonObject?.let { o ->
                fun opt(k: String) = o[k]?.jsonPrimitive?.content
                SavedSession(
                    "s",
                    opt("title") ?: "",
                    firstPrompt = opt("firstPrompt"),
                    summary = opt("summary"),
                    gitBranch = opt("gitBranch")
                )
            }
            val repo = c.getValue("repo").takeIf { it !is JsonNull }?.jsonPrimitive?.content
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonPrimitive.boolean,
                chatMatches(queryWords(c.str("query")), c.str("title"), saved, repo)
            )
        }
    }

    @Test fun binSearchCases() {
        for (c in cases("bin-search")) {
            val bin = c.getValue("bin").jsonArray.map {
                it.jsonObject.let { o -> BinnedSession(o.str("title"), o.str("title"), o.str("cwd")) }
            }
            val shown = binMatches(c.str("query"), bin) { it.cwd.substringAfterLast("/") }
            val expected = c.getValue("expected").jsonArray.map { it.jsonPrimitive.content }
            assertEquals(c.str("name"), expected, shown.map { it.title })
            val open = c.getValue("open").jsonPrimitive.boolean
            assertEquals(c.str("name"), c.str("toggle"), binToggle(open, shown.size))
        }
    }

    @Test fun proposalState() {
        for (c in cases("proposal-state")) {
            val fact = (c["fact"] as? JsonObject)?.let { f ->
                Row(
                    "facts",
                    "f",
                    "work",
                    deleted = f["deleted"]?.jsonPrimitive?.booleanOrNull == true,
                    f = mapOf("state" to f.getValue("state"))
                )
            }
            assertEquals(c.str("name"), c.str("expected"), proposalState(fact))
        }
    }

    @Test fun usedClaimState() {
        for (c in cases("used-claim-state")) {
            val facts = c.getValue("facts").jsonArray.map { it.jsonObject }.map { o ->
                val f = SYNCED_FIELDS.getValue("facts").associateWith { JsonNull as JsonElement }.toMutableMap()
                for (k in listOf("state", "superseded_by", "contested")) o[k]?.let { f[k] = it }
                Row("facts", o.str("id"), "work", deleted = o["deleted"]?.jsonPrimitive?.booleanOrNull == true, f = f)
            }
            assertEquals(c.str("name"), c.str("expected"), usedClaimState(facts, c.str("id")))
        }
    }

    @Test fun chatState() {
        for (c in cases("chat-state")) {
            val chat = c.getValue("chat").jsonObject
            val run = chat.nullable("run")?.jsonObject
            val nextAt = run?.nullable(
                "nextAtLocal"
            )?.jsonPrimitive?.content?.let { LocalDateTime.parse(it).atZone(codexZone).toInstant().toEpochMilli() }
            val agents = List(chat.nullable("agents")?.jsonPrimitive?.int ?: 0) { LiveAgent("a$it") }
            val live = LiveChat(
                "c",
                running = chat.nullable("running")?.jsonPrimitive?.booleanOrNull == true,
                pending = chat.nullable("pending")?.jsonPrimitive?.int ?: 0,
                status = chat.nullable("status")?.jsonPrimitive?.content ?: "",
                failed = chat.nullable("failed")?.jsonPrimitive?.booleanOrNull == true,
                stalled = chat.nullable("stalled")?.jsonPrimitive?.booleanOrNull == true,
                agentList = agents,
                run = run?.let {
                    LiveRun(
                        "r",
                        state = it.str("state"),
                        why = it.nullable("why")?.jsonPrimitive?.content,
                        nextAt = nextAt
                    )
                },
            )
            val e = c.getValue("expected").jsonObject
            val got = statusLine(live, null)
            assertEquals(c.str("name"), e.str("text") to e.str("tone"), got.text to got.tone.name.lowercase())
        }
    }

    @Test fun appCounts() {
        for (c in cases("counts")) {
            val chats = c.getValue("chats").jsonArray.map { countChat(it.decode<LiveChat>()) }
            val mcp = c.nullable("mcp")?.jsonArray?.map {
                McpServer(it.jsonObject.str("name"), it.jsonObject.str("status"))
            } ?: emptyList()
            val hidden = c.nullable("hidden")?.jsonObject?.mapValues { it.value.jsonPrimitive.content } ?: emptyMap()
            val got = appCounts(
                chats,
                c.str("viewing"),
                c.nullable("attention")?.jsonPrimitive?.int ?: 0,
                mcp,
                hidden
            )
            val e = c.getValue("expected").jsonObject
            val m = e.getValue("mcp").jsonObject
            val want = listOf("chats", "waiting", "running", "agents").map {
                e.getValue(it).jsonPrimitive.int
            } + listOf("connected", "total", "needsYou").map { m.getValue(it).jsonPrimitive.int }
            assertEquals(
                c.str("name"),
                want,
                listOf(
                    got.chats,
                    got.waiting,
                    got.running,
                    got.agents,
                    got.mcp.connected,
                    got.mcp.total,
                    got.mcp.needsYou
                )
            )
        }
    }

    @Test fun specTasks() {
        for (c in cases("spec-tasks")) {
            val tasks = specTasks(c.str("md"))
            val expected = c.getValue(
                "tasks"
            ).jsonArray.map {
                it.jsonObject.let { t ->
                    listOf(
                        t.getValue("n").jsonPrimitive.long.toInt(),
                        t.str("text"),
                        t.getValue("done").jsonPrimitive.booleanOrNull,
                        t.getValue("doing").jsonPrimitive.booleanOrNull
                    )
                }
            }
            assertEquals(c.str("name"), expected, tasks.map { listOf(it.n, it.text, it.done, it.doing) })
            assertEquals(c.str("name"), c.getValue("isSpec").jsonPrimitive.booleanOrNull, isSpecPath(c.str("path")))
            assertEquals(c.str("name"), c.str("progress"), specProgress(tasks))
            assertEquals(
                c.str("name"),
                c.nullable("start")?.jsonPrimitive?.content,
                tasks.firstOrNull { !it.done }?.let { startTaskPrompt(it, c.str("path")) }
            )
        }
    }

    @Test fun findingPrompts() {
        for (c in cases("finding-prompts")) {
            val findings = c.getValue("findings").jsonArray.map { protocolJson.decodeFromJsonElement<Finding>(it) }
            c.nullable(
                "one"
            )?.let { assertEquals(c.str("name"), it.jsonPrimitive.content, findingFixPrompt(findings[0])) }
            c.nullable(
                "all"
            )?.let { assertEquals(c.str("name"), it.jsonPrimitive.content, findingsFixPrompt(findings)) }
        }
    }

    @Test fun specOpenTasks() {
        for (c in cases(
            "spec-open-tasks"
        )) assertEquals(c.str("name"), c.str("expected"), withoutOpenTasks(c.str("md")))
    }

    @Test fun jobTasks() {
        for (c in cases("job-tasks")) {
            val job = c.getValue("job").jsonObject
            val profile = job.str("profile")
            val f = SYNCED_FIELDS.getValue("jobs").associateWith { JsonNull as JsonElement } +
                ("name" to job.getValue("name"))
            val items = c.getValue("items").jsonArray.map { it.jsonObject }.map { i ->
                val fields = SYNCED_FIELDS.getValue("items").associateWith { JsonNull as JsonElement } + mapOf(
                    "status" to i.getValue("status"),
                    "source" to (i["source"] ?: toJson("job")),
                    "people" to (i["people"] ?: job.getValue("name")),
                )
                Row(
                    "items",
                    i.str("id"),
                    i.prim("profile")?.content ?: profile,
                    updatedAt = i.getValue("madeAt").jsonPrimitive.long,
                    deleted = i.prim("deleted")?.boolean == true,
                    f = fields
                )
            }
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonArray.map { it.jsonPrimitive.content },
                tasksOf(items, Row("jobs", "j", profile, f = f)).map { it.id }
            )
        }
    }

    @Test fun jobHeld() {
        for (c in cases("job-held")) {
            val paused = c.getValue(
                "paused"
            ).jsonArray.map { it.jsonObject }.map {
                SyncPaused(
                    it.str("scan"),
                    it.getValue("until").jsonPrimitive.long
                )
            }
            val o = c.getValue("job").jsonObject
            val job = Row("jobs", "j", o.str("profile"), f = mapOf("account" to (o["account"] ?: JsonNull)))
            assertEquals(
                c.str("name"),
                c.prim("expected")?.long,
                heldUntil(job, paused, c.getValue("now").jsonPrimitive.long)
            )
        }
    }

    @Test fun jobNoPrompt() {
        fun time(s: String) = java.time.LocalDateTime.parse(s).atZone(codexZone).toInstant().toEpochMilli()
        for (c in cases("job-no-prompt")) {
            val o = c.getValue("job").jsonObject
            val next = o.nullable("next")?.let { toJson(time(it.jsonPrimitive.content)) } ?: JsonNull
            val job = Row("jobs", "j", "work", f = o - "next" + ("next_run_at" to next))
            val runs = listOfNotNull(c.nullable("run")?.let { Row("runs", "r", "work", f = it.jsonObject) })
            val now = time(c.str("now"))
            assertEquals(c.str("name"), c.prim("state")?.content, jobState(job, runs, now)?.label)
            assertEquals(c.str("name"), c.str("phone"), jobMeta(job, runs, emptyList(), now))
        }
    }

    @Test fun failedJobsRule() {
        fun row(table: String, o: JsonObject, fields: List<String>): Row {
            val f = SYNCED_FIELDS.getValue(table).associateWith { JsonNull as JsonElement }.toMutableMap()
            for (k in fields) o[k]?.let { f[k] = it }
            if (table == "jobs" && o["enabled"] == null) f["enabled"] = toJson(1L)
            return Row(table, o.str("id"), o.str("profile"), deleted = o["deleted"]?.jsonPrimitive?.long == 1L, f = f)
        }
        for (c in cases("failed-jobs")) {
            val jobs = c.getValue("jobs").jsonArray.map { row("jobs", it.jsonObject, listOf("enabled", "next_run_at")) }
            val runs = c.getValue(
                "runs"
            ).jsonArray.map { row("runs", it.jsonObject, listOf("job_id", "status", "started_at", "finished_at")) }
            val expected = c.getValue("expected").jsonArray.map { it.jsonObject.str("job") to it.jsonObject.str("run") }
            assertEquals(
                c.str("name"),
                expected,
                failedJobs(jobs, runs, c.getValue("now").jsonPrimitive.long).map { it.job.id to it.run.id }
            )
        }
    }

    @Test fun jobEdit() {
        for (c in cases("job-edit")) {
            val from = c.nullable("job")?.let { routineForm(Row("jobs", "j", "work", f = it.jsonObject)) }
            val to = c.nullable("form")?.let { formOf(from ?: RoutineForm(), it.jsonObject) }
                ?: from!!.copy(name = c.str("name_in"), prompt = c.str("prompt_in"))
            val saved = if (from == null) newRoutineFields(to) else formEdits(from, to)
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonObject,
                JsonObject(saved.mapValues { toJson(it.value) })
            )
        }
    }

    private fun formOf(from: RoutineForm, o: JsonObject): RoutineForm {
        fun text(k: String, old: String) = o.nullable(k)?.jsonPrimitive?.content ?: old
        fun optional(k: String, old: String?) = if (k in o) o.nullable(k)?.jsonPrimitive?.content else old
        return from.copy(
            name = text("name", from.name),
            prompt = text("prompt", from.prompt),
            kind = text("kind", from.kind),
            day = text("day", from.day),
            time = text("time", from.time),
            account = optional("account", from.account),
            tools = optional("tools", from.tools),
            quiet = o["quiet"]?.jsonPrimitive?.boolean ?: from.quiet
        )
    }

    @Test fun taskOrigin() {
        val fixture = Json.parseToJsonElement(File("../../shared/fixtures/task-origin.json").readText()).jsonObject
        val titles = fixture.getValue("meetings").jsonObject.mapValues { it.value.jsonPrimitive.content }
        for (c in fixture.getValue("cases").jsonArray.map { it.jsonObject }) {
            val r = c.getValue("row").jsonObject
            assertEquals(
                c.str("name"),
                c.str("out"),
                taskOrigin(
                    r.prim("meeting")?.content,
                    r.prim("source")?.content,
                    r.prim("people")?.content
                ) { titles[it] }
            )
        }
    }

    @Test fun taskMetaOrigin() {
        val f = mapOf(
            "status" to "open",
            "source" to "slack",
            "people" to "Ada · DM",
            "meeting_id" to "m1"
        ).mapValues { toJson(it.value) }
        assertEquals(
            "AI sync",
            taskMetaParts(Row("items", "t", "work", f = f)) { if (it == "work:m1") "AI sync" else null }.origin
        )
        assertEquals("", taskMetaParts(Row("items", "t", "work", f = f)).origin)
        assertEquals(
            "",
            taskMetaParts(Row("items", "t", "work", f = f + ("status" to toJson("done")))) { "AI sync" }.origin
        )
    }

    @Test fun jobSchedule() {
        for (c in cases("job-schedule")) {
            val p = parseSchedule(c.prim("schedule")?.content)
            val name = c.str("name")
            assertEquals(name, listOf(c.str("kind"), c.str("day"), c.str("time")), listOf(p.kind, p.day, p.time))
            c.prim("written")?.let { assertEquals(name, it.content, scheduleOf(p.kind, p.day, p.time)) }
        }
    }

    @Test fun specSlug() {
        for (c in cases("spec-slug")) assertEquals(c.str("name"), c.str("slug"), specSlug(c.str("path")))
    }

    @Test fun viewedRows() {
        fun map(e: JsonElement?) = e?.jsonObject?.mapValues { it.value.jsonPrimitive.content } ?: emptyMap()
        for (c in cases("viewed")) {
            val got = no.pradhan.agentview.nativeapp.workspace.viewedAfter(
                map(c["saved"]),
                map(c["hashes"]),
                (c["toggle"] as? JsonPrimitive)?.contentOrNull
            )
            assertEquals(c.str("name"), map(c["out"]), got)
        }
    }

    @Test fun copyPath() {
        for (c in cases("copy-path")) {
            val got = pathCopies(c.str("path"), c.str("cwd"))
            assertEquals(c.str("name"), c.str("absolute"), got.absolute)
            assertEquals(c.str("name"), (c["relative"] as? JsonPrimitive)?.contentOrNull, got.relative)
            assertEquals(c.str("name"), c.str("base"), got.name)
            assertEquals(
                c.str("name"),
                "@" + ((c["relative"] as? JsonPrimitive)?.contentOrNull ?: c.str("absolute")),
                mentionOf(c.str("path"), c.str("cwd"))
            )
        }
    }

    @Test fun fileMentions() {
        for (c in cases("file-mention")) assertEquals(c.str("name"), c.str("mention"), fileMention(c.str("path")))
    }

    @Test fun sketchPath() {
        for (c in cases(
            "sketch-path"
        )) assertEquals(c.str("name"), c.getValue("sketch").jsonPrimitive.booleanOrNull, isSketchPath(c.str("path")))
    }

    @Test fun sketchProblems() {
        for (c in cases("sketch-problem")) {
            fun of(key: String) = c.getValue(key).jsonPrimitive
            val got = sketchProblem(of("length").content.toInt(), of("mtime").doubleOrNull, of("binary").boolean)
            assertEquals(c.str("name"), of("problem").contentOrNull, got)
        }
    }

    @Test fun sketchFilter() {
        for (c in cases(
            "sketch-filter"
        )) assertEquals(
            c.str("name"),
            c.getValue("shown").jsonArray.map { it.jsonPrimitive.content },
            c.getValue("names").jsonArray.map { it.jsonPrimitive.content }.filter { sketchMatches(it, c.str("query")) }
        )
    }

    @Test fun sketchRenameFile() {
        for (c in cases(
            "sketch-rename"
        )) assertEquals(c.str("name"), c.nullable("file")?.jsonPrimitive?.content, sketchRename(c.str("input")))
    }

    @Test fun sketchDoc() {
        for (c in cases(
            "sketch-doc"
        )) assertEquals(c.str("name"), c.str("doc"), sketchDoc(c.str("html"), c.str("theme")))
    }

    @Test fun appendRule() {
        for (c in cases(
            "append-rule"
        )) assertEquals(
            c.str("name"),
            c.nullable("expected")?.jsonPrimitive?.content,
            appendRule(c.str("text"), c.str("rule"))
        )
    }

    @Test fun heldOrder() {
        fun strings(e: JsonElement) = e.jsonArray.map { it.jsonPrimitive.content }
        for (c in cases(
            "held-order"
        )) assertEquals(
            c.str("name"),
            strings(c.getValue("expected")),
            heldOrder(c.nullable("held")?.let(::strings), strings(c.getValue("keys")))
        )
    }

    // Sessions S7 rule 4: across refreshes a listed chat keeps its place; new chats go first once.
    @Test fun sessionOrder() {
        fun strings(e: JsonElement) = e.jsonArray.map { it.jsonPrimitive.content }
        for (c in cases("session-order")) {
            var held = strings(c.getValue("held"))
            for (s in c.getValue("steps").jsonArray.map { it.jsonObject }) {
                val now = strings(s.getValue("now"))
                held = held.withNew(now)
                assertEquals(c.str("name"), strings(s.getValue("expected")), heldOrder(held, now))
            }
        }
    }

    @Test fun reopenPatch() {
        for (c in cases("reopen-patch")) {
            val expected = c.getValue("expected").jsonObject.mapValues { it.value.jsonPrimitive.content }
            val patch = reopenPatch(c.prim("tags")?.contentOrNull, c.str("status"))
            assertEquals(c.str("name"), expected, patch)
            c.prim("toast")?.contentOrNull?.let { assertEquals(c.str("name"), it, restoreToast(patch["status"])) }
        }
    }

    @Test fun closedByCodex() {
        for (c in cases("closed-by-codex")) {
            val e = c.nullable("expected")?.jsonObject
            val expected = e?.let { ClosedByCodex(it.str("label"), it.str("reason"), it.prim("url")?.contentOrNull) }
            assertEquals(
                c.str("name"),
                expected,
                closedByCodex(c.prim("tags")?.contentOrNull, c.prim("text")?.contentOrNull)
            )
        }
    }

    @Test fun closedMeta() {
        val note = "Ship it\nClosed by the done check: PR merged https://github.com/org/api/pull/41"
        fun row(
            status: String,
            tags: String,
            text: String = note
        ) = item("t", status, null, WORK, "tags" to tags, "text" to text)
        assertEquals(
            ClosedMeta("Closed by Codex · PR merged", "https://github.com/org/api/pull/41"),
            closedMeta(row("done", "auto-done"))
        )
        assertEquals("Closed by Codex · PR merged", closedMeta(row("dismissed", "auto-done"))?.text)
        assertEquals(null, closedMeta(row("open", "auto-done")))
        assertEquals(null, closedMeta(row("done", "keep-open")))
        assertEquals(ClosedMeta("Closed by Codex", null), closedMeta(row("done", "auto-done", "Ship it")))
        val maybe = "Maybe done: replied https://x.slack.com/archives/C1/p1"
        assertEquals(
            ClosedMeta("Maybe done · replied", "https://x.slack.com/archives/C1/p1"),
            closedMeta(row("open", "maybe-done", maybe))
        )
        assertEquals(null, closedMeta(row("done", "maybe-done", maybe)))
    }

    @Test fun maybeDone() {
        for (c in cases("maybe-done")) {
            val e = c.nullable("expected")?.jsonObject
            val expected = e?.let { ClosedByCodex(it.str("label"), it.str("reason"), it.prim("url")?.contentOrNull) }
            assertEquals(
                c.str("name"),
                expected,
                maybeDone(c.prim("tags")?.contentOrNull, c.prim("text")?.contentOrNull)
            )
        }
    }

    @Test fun notDonePatch() {
        for (c in cases("not-done")) {
            val e = c.getValue("expected").jsonObject
            assertEquals(
                c.str("name"),
                mapOf("tags" to e.str("tags"), "text" to e.str("text")),
                notDonePatch(c.prim("tags")?.contentOrNull, c.prim("text")?.contentOrNull)
            )
        }
    }

    @Test fun neverStore() {
        for (c in cases("never-store")) assertEquals(
            c.str("name"),
            c.nullable("expected")?.jsonPrimitive?.content,
            neverStore(c.str("text"))
        )
    }

    @Test fun claimAge() {
        for (c in cases("claim-age")) {
            val f = SYNCED_FIELDS.getValue("facts").associateWith { JsonNull as JsonElement }.toMutableMap()
            c.nullable("state")?.let { f["state"] = toJson(it.jsonPrimitive.content) }
            c.nullable("at")?.let { f["at"] = toJson(it.jsonPrimitive.long) }
            c.nullable("used_at")?.let { f["used_at"] = toJson(it.jsonPrimitive.long) }
            c.nullable("page_id")?.let { f["page_id"] = it }
            val row = Row("facts", "f", "work", f = f)
            val now = c.getValue("now").jsonPrimitive.long
            assertEquals(c.str("name"), c.getValue("expected").jsonPrimitive.boolean, isOld(row, now))
            assertEquals(c.str("name"), c.getValue("stale").jsonPrimitive.boolean, pastAge(row, now))
        }
    }

    @Test fun similarClaim() {
        for (c in cases("similar-claim")) {
            val claims = c.getValue("claims").jsonArray.map { it.jsonObject.str("id") to it.jsonObject.str("text") }
            assertEquals(
                c.str("name"),
                c.nullable("expected")?.jsonPrimitive?.content,
                similarClaim(c.str("text"), claims) { it.second }?.first
            )
        }
    }

    @Test fun restatedClaim() {
        for (c in cases("remember")) {
            val facts = c.getValue("facts").jsonArray.map { it.jsonObject }.map { o ->
                val f = SYNCED_FIELDS.getValue("facts").associateWith { JsonNull as JsonElement }.toMutableMap()
                for (k in listOf("text", "page_id", "state", "superseded_by")) o[k]?.let { f[k] = it }
                Row("facts", o.str("id"), o.str("profile"), f = f)
            }
            assertEquals(
                c.str("name"),
                c.nullable("expected")?.jsonPrimitive?.content,
                restatedClaim(c.str("text"), facts, c.str("profile"))?.id
            )
        }
    }

    @Test fun memoryClaim() {
        for (c in cases("memory-claim")) {
            val fact = memoryClaim(c.str("text"), c.str("profile"), c.getValue("now").jsonPrimitive.long)
            val expected = c.nullable("expected")?.jsonObject
            assertEquals(c.str("name"), expected == null, fact == null)
            if (fact == null || expected == null) continue
            for ((k, v) in expected) assertEquals(
                "${c.str("name")}: $k",
                v.takeIf { it !is JsonNull }?.jsonPrimitive?.content,
                if (k == "profile") fact.profile else fact.str(k)
            )
        }
    }

    @Test fun replaceTarget() {
        for (c in cases("replace-target")) {
            val facts = c.getValue("facts").jsonArray.map { it.jsonObject }.map { o ->
                val f = SYNCED_FIELDS.getValue("facts").associateWith { JsonNull as JsonElement }.toMutableMap()
                for (k in listOf("state", "superseded_by")) o[k]?.let { f[k] = it }
                Row("facts", o.str("id"), "work", deleted = o["deleted"]?.jsonPrimitive?.booleanOrNull == true, f = f)
            }
            assertEquals(
                c.str("name"),
                c.nullable("expected")?.jsonPrimitive?.content,
                replaceTarget(facts, c.str("id"), "work")?.id
            )
        }
    }

    @Test fun proposalSource() {
        for (c in cases("proposal-source")) {
            val want = c.nullable("expected")?.jsonObject?.let { ProposalSource(it.str("key"), it.str("label")) }
            assertEquals(
                c.str("name"),
                want,
                proposalSource(c.str("id"), c.nullable("added_by")?.jsonPrimitive?.content)
            )
        }
    }

    @Test fun reviewBatch() {
        fun row(table: String, o: JsonObject, fields: List<String>, defaults: Map<String, Any?>): Row {
            val f = SYNCED_FIELDS.getValue(table).associateWith { JsonNull as JsonElement }.toMutableMap()
            for (k in fields) (o[k] ?: defaults[k]?.let { toJson(it) })?.let { f[k] = it }
            return Row(
                table,
                o.str("id"),
                o["profile"]?.jsonPrimitive?.content ?: "work",
                deleted = o["deleted"]?.jsonPrimitive?.booleanOrNull == true,
                f = f
            )
        }
        fun json(m: Map<String, Any?>) = JsonObject(m.mapValues { toJson(it.value) })
        for (c in cases("review-batch")) {
            val name = c.str("name")
            val pages = c.getValue(
                "pages"
            ).jsonArray.map { row("pages", it.jsonObject, listOf("title", "state"), emptyMap()) }
            val facts = c.getValue(
                "facts"
            ).jsonArray.map {
                row(
                    "facts",
                    it.jsonObject,
                    listOf("page_id", "replaces", "added_by", "at", "state"),
                    mapOf("state" to "proposed", "at" to 0)
                )
            }
            c["expected"]?.jsonObject?.let { want ->
                val v = reviewList(pages, facts, c.str("filter"))
                assertEquals(
                    name,
                    want.getValue(
                        "filters"
                    ).jsonArray.map {
                        it.jsonObject.let { f ->
                            ReviewFilter(
                                f.str("key"),
                                f.str("label"),
                                f.getValue("count").jsonPrimitive.int
                            )
                        }
                    },
                    v.filters
                )
                assertEquals(name, want.str("filter"), v.filter)
                assertEquals(
                    name,
                    want.getValue(
                        "sections"
                    ).jsonArray.map {
                        it.jsonObject.str("title") to
                            it.jsonObject.getValue("claims").jsonArray.map { id -> id.jsonPrimitive.content }
                    },
                    v.sections.map { s -> s.title to s.claims.map { it.id } }
                )
            }
            c["decide"]?.jsonObject?.let { d ->
                val list = d.getValue("ids").jsonArray.map { id -> facts.first { it.id == id.jsonPrimitive.content } }
                val at = d.getValue("now").jsonPrimitive.long
                val changes = if (d.str("action") == "approve") {
                    approveAllChanges(
                        list,
                        pages,
                        facts,
                        at
                    )
                } else {
                    rejectChanges(list, pages, facts, d.nullable("reason")?.jsonPrimitive?.content, at)
                }
                val want = c.getValue(
                    "changes"
                ).jsonArray.map { it.jsonObject.let { x -> listOf(x["table"], x["id"], x["patch"], x["undo"]) } }
                assertEquals(
                    name,
                    want,
                    changes.map {
                        listOf(
                            JsonPrimitive(it.row.table),
                            JsonPrimitive(it.row.id),
                            json(it.patch),
                            json(it.undo)
                        )
                    }
                )
            }
        }
    }

    private fun preferenceFacts(c: JsonObject) = c.getValue("facts").jsonArray.map { it.jsonObject }.map { o ->
        val f = SYNCED_FIELDS.getValue("facts").associateWith { JsonNull as JsonElement }.toMutableMap()
        for (k in listOf(
            "text",
            "page_id",
            "state",
            "superseded_by",
            "contested",
            "at",
            "used_at",
            "pinned"
        )) o[k]?.let { f[k] = it }
        Row("facts", o.str("id"), o.str("profile"), f = f)
    }

    @Test fun givenPreferences() {
        for (c in cases("preferences")) {
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonArray.map { it.jsonPrimitive.content },
                givenPreferences(preferenceFacts(c), c.str("profile")).given.map { it.id }
            )
        }
    }

    @Test fun leftOutPreferences() {
        for (c in cases("preferences-left")) {
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonPrimitive.int,
                givenPreferences(preferenceFacts(c), c.str("profile")).left.size
            )
        }
    }

    @Test fun wikiAskText() {
        val c = Json.parseToJsonElement(File("../../shared/fixtures/wiki-ask.json").readText()).jsonObject
        val pages = c.getValue(
            "pages"
        ).jsonArray.map { it.jsonObject }.map {
            Row(
                "pages",
                it.str("id"),
                "work",
                f = mapOf("title" to it.getValue("title"))
            )
        }
        val facts = c.getValue("facts").jsonArray.map { it.jsonObject }.map { o ->
            val sources = buildJsonArray {
                o.getValue(
                    "sources"
                ).jsonArray.forEach { s ->
                    add(
                        buildJsonObject {
                            put("kind", "doc")
                            put("label", s.jsonPrimitive.content)
                        }
                    )
                }
            }.toString()
            val f = SYNCED_FIELDS.getValue("facts").associateWith { JsonNull as JsonElement }.toMutableMap()
            listOf("text", "page_id", "at", "state", "contested").forEach { f[it] = o.getValue(it) }
            f["sources"] = toJson(sources)
            Row("facts", o.str("id"), "work", updatedAt = o.getValue("updated_at").jsonPrimitive.long, f = f)
        }
        val now = c.getValue("now").jsonPrimitive.long
        for (x in c.getValue("cases").jsonArray.map { it.jsonObject }) {
            assertEquals(
                x.str("name"),
                x.str("expected"),
                wikiAskText(x.str("question"), pages, facts, x.nullable("pageId")?.jsonPrimitive?.content, now)
            )
        }
    }

    @Test fun claimEdit() {
        for (c in cases(
            "claim-edit"
        )) assertEquals(
            c.str("name"),
            c.nullable("expected")?.jsonPrimitive?.content,
            editedClaimText(c.nullable("old")?.jsonPrimitive?.content, c.str("next"))
        )
    }

    @Test fun cadence() {
        val c = Json.parseToJsonElement(File("../../shared/fixtures/cadence.json").readText()).jsonObject
        fun time(
            o: JsonObject,
            k: String
        ) = o.nullable(
            k
        )?.jsonPrimitive?.content?.let {
            java.time.LocalDateTime.parse(
                it
            ).atZone(codexZone).toInstant().toEpochMilli()
        }
        for (l in c.getValue(
            "lines"
        ).jsonArray.map { it.jsonObject }) assertEquals(
            l.str("name"),
            l.str("expected"),
            cadenceLine(l.str("cadence"), time(l, "at"), time(l, "now")!!)
        )
        for (r in c.getValue(
            "reads"
        ).jsonArray.map { it.jsonObject }) assertEquals(
            r.str("name"),
            r.str("expected"),
            cadenceOf(r.nullable("text")?.jsonPrimitive?.content, time(r, "at"), 0L)
        )
        for (m in c.getValue(
            "moves"
        ).jsonArray.map { it.jsonObject }) assertEquals(
            m.str("name"),
            m.nullable("expected")?.jsonPrimitive?.content,
            moveRule(m.str("text"), time(m, "from"), time(m, "to"), 0L)
        )
    }

    @Test fun dateSheet() {
        val c = Json.parseToJsonElement(File("../../shared/fixtures/date-sheet.json").readText()).jsonObject
        fun local(s: String) = java.time.LocalDateTime.parse(s).atZone(codexZone).toInstant().toEpochMilli()
        fun text(e: JsonElement) = (e as? JsonPrimitive)?.contentOrNull
        for (k in c.getValue(
            "compose"
        ).jsonArray.map { it.jsonObject }) assertEquals(
            k.str("name"),
            k.nullable("expected")?.jsonPrimitive?.content?.let(::local),
            composeDue(
                java.time.LocalDate.parse(k.str("day")),
                k.nullable("time")?.jsonPrimitive?.content,
                local(k.str("now"))
            )
        )
        for (k in c.getValue(
            "quick"
        ).jsonArray.map { it.jsonObject }) assertEquals(
            k.str("name"),
            k.getValue("expected").jsonArray.map { e -> e.jsonArray.map(::text) },
            quickDays(local(k.str("now"))).map { listOf(it.label, it.day.toString(), it.time) }
        )
        for (k in c.getValue("month").jsonArray.map { it.jsonObject }) {
            val cells = monthCells(java.time.YearMonth.parse(k.str("month")))
            val lead = k.getValue("lead").jsonPrimitive.int
            assertEquals(
                k.str("month"),
                listOf(lead, k.getValue("count").jsonPrimitive.int, 1),
                listOf(cells.count { it == null }, cells.size - lead, cells[lead]!!.dayOfMonth)
            )
        }
        for (r in c.getValue(
            "repeat"
        ).jsonArray) assertEquals(text(r.jsonArray[1]), repeatLabel(text(r.jsonArray[0])!!))
    }

    @Test fun staleClaims() {
        val c = Json.parseToJsonElement(File("../../shared/fixtures/stale-claims.json").readText()).jsonObject
        val now = c.getValue("now").jsonPrimitive.long
        fun rows(
            table: String,
            key: String,
            fill: (JsonObject, MutableMap<String, JsonElement>) -> Unit
        ) = c.getValue(key).jsonArray.map { it.jsonObject }.map { o ->
            val f = SYNCED_FIELDS.getValue(table).associateWith { JsonNull as JsonElement }.toMutableMap()
            fill(o, f)
            Row(table, o.str("id"), "work", deleted = o["deleted"]?.jsonPrimitive?.booleanOrNull == true, f = f)
        }
        val pages = rows("pages", "pages") { o, f -> f["title"] = o.getValue("title") }
        val meetings = rows("meetings", "meetings") { o, f ->
            for (k in listOf("title", "summary", "decisions")) o[k]?.let { f[k] = it }
            f["starts_at"] = toJson(now - o.getValue("startsAgoDays").jsonPrimitive.long * DAY_MS)
        }
        val facts = rows(
            "facts",
            "facts"
        ) { o, f -> for (k in listOf("page_id", "at", "used_at", "superseded_by", "state")) o[k]?.let { f[k] = it } }
        assertEquals(
            c.getValue("expected").jsonArray.map { it.jsonPrimitive.content },
            staleFacts(facts, pages, meetings, now).map { it.id }
        )
    }

    @Test fun actionGroups() {
        for (c in cases("action-groups")) {
            val rows = c.getValue("rows").jsonArray.map { it.jsonObject }.map { r ->
                val f = SYNCED_FIELDS.getValue("items").associateWith { JsonNull as JsonElement }.toMutableMap()
                r.nullable("meeting_id")?.let { f["meeting_id"] = it }
                f["source"] = r.getValue("source")
                Row("items", r.str("id"), r.str("profile"), f = f)
            }
            val got = no.pradhan.agentview.nativeapp.codex.meetings.actionGroups(
                rows
            ).map { it.key to it.rows.map { r -> r.id } }
            val want = c.getValue(
                "groups"
            ).jsonArray.map {
                it.jsonObject
            }.map { g -> g.str("key") to g.getValue("ids").jsonArray.map { it.jsonPrimitive.content } }
            assertEquals(c.str("name"), want, got)
        }
    }

    @Test fun latePromise() {
        fun at(
            c: JsonObject,
            k: String
        ) = c.getValue(
            k
        ).jsonArray.map { it.jsonPrimitive.int }.let { (y, m, d, h) ->
            ZonedDateTime.of(
                y,
                m,
                d,
                h,
                0,
                0,
                0,
                codexZone
            ).toInstant().toEpochMilli()
        }
        for (c in cases(
            "late-promise"
        )) assertEquals(
            c.str("name"),
            c.getValue("expected").jsonPrimitive.boolean,
            isLate(at(c, "since"), at(c, "now"))
        )
    }

    @Test fun personInboxOfAPerson() {
        fun rows(c: JsonObject, k: String, table: String) = c.getValue(k).jsonArray.map { it.jsonObject }.map { r ->
            val id = r["id"]?.jsonPrimitive?.content ?: ""
            Row(table, id, WORK, deleted = r["deleted"]?.jsonPrimitive?.int == 1, f = r)
        }
        for (c in cases("person-inbox")) {
            val got = personInbox(
                c.str("person"),
                rows(c, "items", "items"),
                rows(c, "chats", "chats"),
                unanswered(rows(c, "briefs", "briefs"))
            )
            val want = c.getValue("expected").jsonObject
            fun ids(k: String) = want.getValue(k).jsonArray.map { it.jsonPrimitive.content }
            assertEquals(c.str("name"), want.getValue("dm").jsonPrimitive.contentOrNull, got.dm?.id)
            assertEquals(c.str("name"), ids("asks"), got.asks.map { it.id })
            assertEquals(c.str("name"), ids("promises"), got.promises.map { it.id })
            assertEquals(c.str("name"), ids("mail"), got.mail.map { it.thread })
        }
    }

    @Test fun freeSlot() {
        fun at(
            a: JsonElement
        ) = a.jsonArray.map { it.jsonPrimitive.int }.let { (h, m) ->
            ZonedDateTime.of(
                2026,
                10,
                30,
                h,
                m,
                0,
                0,
                codexZone
            ).toInstant().toEpochMilli()
        }
        fun time(k: String, c: JsonObject) = c.nullable(k)?.let(::at)
        for (c in cases("free-slot")) {
            val busy = c.getValue("busy").jsonArray.map { it.jsonArray.let { s -> at(s[0]) to at(s[1]) } }
            val now = at(c.getValue("now"))
            assertEquals(c.str("name"), time("afterNext", c), afterNextMeeting(busy, now))
            assertEquals(c.str("name"), time("freeSlot", c), nextFreeSlot(busy, now))
        }
    }

    @Test fun eventRule() {
        for (c in cases("event-rule")) {
            val f = SYNCED_FIELDS.getValue("meetings").associateWith { JsonNull as JsonElement }.toMutableMap()
            f["people"] = toJson(c.str("people"))
            c.nullable("links")?.let { f["links"] = toJson(it.jsonPrimitive.content) }
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonPrimitive.boolean,
                isEvent(Row("meetings", c.str("id"), "work", f = f))
            )
        }
    }

    private fun JsonObject.prim(k: String) = nullable(k)?.jsonPrimitive

    private val meetingCases get() = Json.parseToJsonElement(
        File("../../shared/fixtures/meetings.json").readText()
    ).jsonObject

    private fun specMeeting(m: JsonObject, now: Long): Row {
        val f = SYNCED_FIELDS.getValue("meetings").associateWith { JsonNull as JsonElement }.toMutableMap()
        m.prim("title")?.let { f["title"] = it }
        m.prim("startsInHours")?.let { f["starts_at"] = toJson(now + it.long * 3_600_000) }
        m.prim("endsInHours")?.let { f["ends_at"] = toJson(now + it.long * 3_600_000) }
        for ((field, key) in listOf(
            "people" to "people",
            "transcript" to "transcript",
            "summary" to "summary",
            "state" to "state"
        )) m.prim(key)?.let { f[field] = it }
        m.prim("organizerMe")?.let { f["organizer_me"] = it }
        return Row(
            "meetings",
            m.str("id"),
            m.prim("profile")?.content ?: "work",
            deleted = m.prim("deleted")?.boolean == true,
            f = f
        )
    }

    private fun specItem(r: JsonObject): Row {
        val f = SYNCED_FIELDS.getValue("items").associateWith { JsonNull as JsonElement }.toMutableMap()
        f["meeting_id"] = toJson(r.str("meeting"))
        f["status"] = toJson(r.str("status"))
        r.prim("assignee")?.let { f["assignee"] = it }
        return Row(
            "items",
            "i",
            r.prim("profile")?.content ?: "work",
            deleted = r.prim("deleted")?.boolean == true,
            f = f
        )
    }

    private fun copyMeeting(c: JsonObject): Row {
        val f = SYNCED_FIELDS.getValue("meetings").associateWith { JsonNull as JsonElement }.toMutableMap()
        f.putAll(c.getValue("meeting").jsonObject)
        return Row("meetings", "m", "work", f = f)
    }

    private fun copyActions(c: JsonObject) =
        c.getValue(
            "actions"
        ).jsonArray.map { it.jsonObject }.mapIndexed { i, a ->
            Row(
                "items",
                a["title"]?.jsonPrimitive?.contentOrNull ?: "a$i",
                "work",
                f = listOf("title", "text", "status").associateWith { a[it] ?: JsonNull }
            )
        }

    @Test fun meetingAskText() {
        for (c in cases(
            "meeting-ask"
        )) assertEquals(
            c.str("name"),
            c.str("expected"),
            meetingAsk(copyMeeting(c), copyActions(c), c.getValue("now").jsonPrimitive.long)
        )
    }

    @Test fun runAskText() {
        fun xs(s: String) = Regex("\\{x(\\d+)\\}").replace(s) { "x".repeat(it.groupValues[1].toInt()) }
        for (c in cases(
            "run-ask"
        )) assertEquals(
            c.str("name"),
            xs(c.str("expected")),
            runAsk(c.str("job"), c.getValue("started_at").jsonPrimitive.long, xs(c.str("output")))
        )
    }

    @Test fun linksInNotes() {
        for (c in cases("links-in")) {
            val expected = c.getValue(
                "expected"
            ).jsonArray.map { it.jsonObject.let { o -> listOf(o.str("url"), o.str("domain"), o.str("path")) } }
            assertEquals(
                c.str("name"),
                expected,
                linksIn(c.str("notes")).map { listOf(it, linkDomain(it), linkPath(it)) }
            )
        }
    }

    @Test fun linesQuoteCases() {
        for (c in cases(
            "lines-quote"
        )) assertEquals(
            c.str("name"),
            c.str("expected"),
            linesQuote(
                c.str("path"),
                c.getValue("start").jsonPrimitive.int,
                c.getValue("end").jsonPrimitive.int,
                c.str("text")
            )
        )
    }

    @Test fun shellRowsCases() {
        for (c in cases("shell-rows")) {
            fun rows(
                k: String
            ) = c.getValue(
                k
            ).jsonArray.map { r ->
                r.jsonObject.let { o ->
                    no.pradhan.agentview.nativeapp.chat.ShellRow(
                        o.str("toolUseId"),
                        o.str("label"),
                        o.str("time"),
                        o.getValue("failed").jsonPrimitive.boolean,
                        o.str("detail")
                    )
                }
            }
            val shells = c.getValue(
                "shells"
            ).jsonArray.map {
                protocolJson.decodeFromJsonElement<no.pradhan.agentview.nativeapp.net.BackgroundShell>(
                    it
                )
            }
            assertEquals(
                c.str("name"),
                no.pradhan.agentview.nativeapp.chat.ShellRows(rows("running"), rows("finished")),
                no.pradhan.agentview.nativeapp.chat.shellRows(shells, c.getValue("now").jsonPrimitive.long)
            )
        }
    }

    @Test fun chatBranchCases() {
        for (c in cases(
            "chat-branch"
        )) assertEquals(
            c.str("name"),
            c.prim("expected")?.contentOrNull,
            chatBranch(c.prim("saved")?.contentOrNull, c.prim("repo")?.contentOrNull)
        )
    }

    @Test fun toggleConnectorCases() {
        for (c in cases(
            "toggle-connector"
        )) assertEquals(c.str("name"), c.str("expected"), toggleConnector(c.str("tools"), c.str("id")))
    }

    @Test fun mcpDetail() {
        for (c in cases("mcp-detail")) {
            val r = c.getValue("row").jsonObject
            fun flag(o: JsonObject, k: String) = o[k]?.jsonPrimitive?.booleanOrNull == true
            val row = McpRow(
                McpServer(
                    r.str("name"),
                    r.str("status"),
                    type = r.prim("type")?.contentOrNull,
                    error = r.prim("error")?.contentOrNull
                ),
                live = flag(r, "live"),
                account = r.prim("account")?.contentOrNull,
                connector = if (flag(r, "connector")) Connector(r.str("name"), status = "needs-auth") else null
            )
            val st = mcpDetailState(row, flag(c, "canEdit"), flag(c, "connectors"))
            val e = c.getValue("expected").jsonObject
            val login = when (
                e.prim(
                    "login"
                )?.contentOrNull
            ) { "claudeai" -> McpLogin.ClaudeAi
                "oauth" -> McpLogin.OAuth
                else -> null }
            val nt = e.getValue("noTools").jsonObject
            val name = c.str("name")
            assertEquals(name, login, st.login)
            assertEquals(name, flag(e, "reconnect"), st.reconnect)
            assertEquals(name, e.prim("toggle")?.contentOrNull, st.toggle)
            assertEquals(name, flag(e, "use"), st.use)
            assertEquals(name, flag(e, "manage"), st.manage)
            assertEquals(name, flag(e, "showError"), st.showError)
            assertEquals(name, e.str("inChat"), st.inChat)
            assertEquals(name, nt.str("title") to nt.prim("hint")?.contentOrNull, st.noTools)
        }
    }

    @Test fun mcpGroups() {
        for (c in cases("mcp-groups")) {
            val rows = c.getValue("rows").jsonArray.map { it.jsonObject }.map { r ->
                McpRow(
                    McpServer(
                        r.str("name"),
                        r.str("status"),
                        scope = r.prim("scope")?.contentOrNull,
                        type = r.prim("type")?.contentOrNull,
                        error = r.prim("error")?.contentOrNull
                    ),
                    live = r["live"]?.jsonPrimitive?.boolean == true,
                    account = r.prim("account")?.contentOrNull
                )
            }.filter { mcpMatches(it, c.prim("query")?.contentOrNull ?: "") }
            val hidden = c["hidden"]?.jsonArray?.map { it.jsonPrimitive.content } ?: emptyList()
            val isHidden = { r: McpRow -> r.name in hidden }
            val f = c["filter"]?.jsonObject?.let { McpFilter(it.str("show"), it.str("where")) } ?: McpFilter()
            val menu = mcpFilterCounts(rows, f, isHidden)
            val expected = c.getValue("expected").jsonArray.map { it.jsonPrimitive.content }
            assertEquals(c.str("name"), expected, mcpList(rows, mcpValidFilter(f, menu), isHidden).map { it.name })
            c["counts"]?.jsonObject?.let { n ->
                fun i(k: String) = n.getValue(k).jsonPrimitive.content.toInt()
                assertEquals(c.str("name"), McpCounts(i("connected"), i("total"), i("needsYou")), mcpStatusCounts(rows))
            }
            c["menu"]?.jsonObject?.let { n ->
                fun pairs(
                    k: String
                ) = n.getValue(
                    k
                ).jsonArray.map {
                    it.jsonArray[0].jsonPrimitive.content to it.jsonArray[1].jsonPrimitive.content.toInt()
                }
                assertEquals(c.str("name"), McpMenu(pairs("show"), pairs("where")), menu)
            }
        }
    }

    @Test fun meetingStates() {
        val now = 1_800_000_000_000
        for (c in meetingCases.getValue("state").jsonArray.map { it.jsonObject }) {
            assertEquals(
                c.str("name"),
                c.str("expected"),
                meetingState(specMeeting(c.getValue("meeting").jsonObject, now), now).name.lowercase()
            )
        }
    }

    @Test fun meetingGroups() {
        val now = 1_800_000_000_000
        for (c in meetingCases.getValue("groups").jsonArray.map { it.jsonObject }) {
            val groups = groupMeetings(c.getValue("meetings").jsonArray.map { specMeeting(it.jsonObject, now) }, now)
            val expected = c.getValue("expected").jsonArray.map { it.jsonObject }
            assertEquals(
                c.str("name"),
                expected.map {
                    it.getValue("today").jsonPrimitive.boolean to
                        it.getValue("ids").jsonArray.map { id -> id.jsonPrimitive.content }
                },
                groups.map { (it.label == "Today") to it.rows.map { m -> m.id } }
            )
        }
    }

    @Test fun meetingSeriesTitles() {
        for (c in meetingCases.getValue(
            "seriesTitle"
        ).jsonArray.map { it.jsonObject }) assertEquals(
            c.str("name"),
            c.str("expected"),
            seriesTitle(c.prim("title")?.content)
        )
    }

    @Test fun meetingPageMeta() {
        val now = 1_800_000_000_000
        for (c in meetingCases.getValue("pageMeta").jsonArray.map { it.jsonObject }) assertEquals(
            c.str("name"),
            c.str("expected"),
            pageMeta(specMeeting(c.getValue("meeting").jsonObject, now))
        )
    }

    @Test fun meetingsInSeries() {
        val now = 1_800_000_000_000
        for (c in meetingCases.getValue("inSeries").jsonArray.map { it.jsonObject }) {
            val meetings = c.getValue("meetings").jsonArray.map { specMeeting(it.jsonObject, now) }
            val keys = inSeries(meetings)
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonArray.map { it.jsonPrimitive.content },
                meetings.filter { it.key in keys }.map { it.id }
            )
        }
    }

    @Test fun personNames() {
        for (c in meetingCases.getValue("names").jsonArray.map { it.jsonObject }) {
            assertEquals(c.str("name"), c.str("display"), displayName(c.str("a")))
            assertEquals(c.str("name"), c.getValue("same").jsonPrimitive.boolean, sameName(c.str("a"), c.str("b")))
        }
    }

    @Test fun meetingActionCounts() {
        val meeting = Row("meetings", "cal:a", "work")
        for (c in meetingCases.getValue("actionCount").jsonArray.map { it.jsonObject }) {
            val n = actionCount(c.getValue("items").jsonArray.map { specItem(it.jsonObject) }, meeting)
            val expected = c.getValue("expected").jsonObject.mapValues { it.value.jsonPrimitive.int }
            assertEquals(
                c.str("name"),
                expected,
                mapOf(
                    "total" to n.total,
                    "done" to n.done,
                    "review" to n.review,
                    "unassigned" to n.unassigned,
                    "dismissed" to n.dismissed
                )
            )
        }
    }

    @Test fun meetingFilters() {
        val now = 1_800_000_000_000
        val filter = meetingCases.getValue("filter").jsonObject
        val meetings = filter.getValue("meetings").jsonArray.map { specMeeting(it.jsonObject, now) }
        val items = filter.getValue("items").jsonArray.map { specItem(it.jsonObject) }
        for (c in filter.getValue("cases").jsonArray.map { it.jsonObject }) {
            val chips = c.getValue("chips").jsonArray.map { it.jsonPrimitive.content }.toSet()
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonArray.map { it.jsonPrimitive.content },
                filterMeetings(meetings, items, chips, now).map { it.id }
            )
        }
    }

    @Test fun revertBlock() {
        for (c in cases(
            "revert-block"
        )) assertEquals(
            c.str("name"),
            c.str("expected"),
            revertBlock(fileDiff(c.str("original"), c.str("content")), c.getValue("block").jsonPrimitive.int)
        )
    }

    @Test fun splitDiff() {
        for (c in cases(
            "split-diff"
        )) assertEquals(
            c.str("name"),
            c.getValue("expected").jsonObject.entries.map { it.key to it.value.jsonPrimitive.content },
            splitDiff(c.str("diff")).toList()
        )
    }

    @Test fun specPrompt() {
        for (c in cases("spec-prompt")) assertEquals(c.str("name"), c.str("expected"), specPrompt(c.str("request")))
    }

    @Test fun diagramSummary() {
        for (c in cases("diagram-summary")) assertEquals(c.str("name"), c.str("summary"), diagramSummary(c.str("src")))
    }

    @Test fun setupPrompt() {
        for (c in cases(
            "setup-prompts"
        )) assertEquals(
            c.str("name"),
            c.str("expected"),
            setupPrompt(c.str("kind"), c.str("repo"), c.str("mcpCommand"))
        )
    }

    @Test fun parseWhen() {
        for (c in cases("parse-when")) {
            val w = parseWhen(c.str("text"), Instant.parse(c.str("now")).toEpochMilli())
            val actual = w?.let {
                listOf(
                    it.at?.let { at -> Instant.ofEpochMilli(at).toString() },
                    it.spans.map { r -> r.first to r.last + 1 },
                    stripWhen(c.str("text"), it)
                )
            }
            val e = c.nullable("expected")?.jsonObject
            val expected = e?.let {
                listOf(
                    it.nullable("at")?.jsonPrimitive?.content,
                    it.getValue(
                        "spans"
                    ).jsonArray.map { s ->
                        s.jsonArray[0].jsonPrimitive.long.toInt() to s.jsonArray[1].jsonPrimitive.long.toInt()
                    },
                    it.str("stripped")
                )
            }
            assertEquals(c.str("name"), expected, actual)
        }
    }

    @Test fun taskChecklist() {
        for (c in cases("task-checklist")) {
            val n = c["toggle"]?.jsonPrimitive?.int
            assertEquals(
                c.str("name"),
                c.str("expected"),
                if (n == null) addCheck(c.str("text"), c.str("add")) else toggleCheck(c.str("text"), n)
            )
        }
    }

    @Test fun capabilities() {
        for (c in cases("capabilities")) {
            val caps = c.nullable("capabilities")?.let { protocolJson.decodeFromJsonElement<Capabilities>(it) }
                ?: Capabilities()
            for ((k, v) in c.getValue(
                "can"
            ).jsonObject) assertEquals(c.str("name") + ": " + k, v.jsonPrimitive.booleanOrNull, caps.can(k))
        }
    }

    @Test fun menuModesCases() {
        for (c in cases("menu-modes")) {
            val m = menuModes(
                c.nullable("provider")?.jsonPrimitive?.content,
                c.str("mode"),
                c.getValue("review").jsonPrimitive.boolean
            )
            assertEquals(
                c.str("name"),
                c.getValue("list").jsonArray.map { it.jsonPrimitive.content },
                m.list.map { it.value }
            )
            assertEquals(c.str("name"), c.str("checked"), m.checked)
            assertEquals(c.str("name"), c.str("label"), m.label)
        }
    }

    @Test fun newestModelsCases() {
        for (c in cases("newest-models")) {
            val models = c.getValue(
                "models"
            ).jsonArray.map { ModelInfo(it.jsonPrimitive.content, it.jsonPrimitive.content) }
            val shown = newestModels(models, c.nullable("current")?.jsonPrimitive?.content).map { it.value }
            assertEquals(c.str("name"), c.getValue("shown").jsonArray.map { it.jsonPrimitive.content }, shown)
        }
    }

    @Test fun modelRowCases() {
        for (c in cases("model-row")) {
            val shown = c.getValue(
                "shown"
            ).jsonArray.map {
                val p = it.jsonArray
                ModelInfo(p[0].jsonPrimitive.content, p[1].jsonPrimitive.content)
            }
            assertEquals(
                c.str("name"),
                c.nullable("row")?.jsonPrimitive?.content,
                modelRow(shown, c.nullable("model")?.jsonPrimitive?.content)
            )
        }
    }

    @Test fun checkedModelCases() {
        for (c in cases("checked-model")) {
            val shown = c.getValue(
                "shown"
            ).jsonArray.map { ModelInfo(it.jsonPrimitive.content, it.jsonPrimitive.content) }
            assertEquals(
                c.str("name"),
                c.nullable("checked")?.jsonPrimitive?.content,
                checkedModel(shown, c.nullable("model")?.jsonPrimitive?.content)
            )
        }
    }

    @Test fun modeStepsCases() {
        for (c in cases("mode-steps")) {
            val (mode, review) = modeSteps(c.str("mode"), c.getValue("review").jsonPrimitive.boolean, c.str("picked"))
            val send = c.getValue("send").jsonObject
            assertEquals(c.str("name"), send.nullable("mode")?.jsonPrimitive?.content, mode)
            assertEquals(c.str("name"), send.nullable("review")?.jsonPrimitive?.boolean, review)
        }
    }

    @Test fun binLeftCases() {
        val now = 1_000_000_000_000L
        for (c in cases(
            "bin-left"
        )) assertEquals(c.str("name"), c.str("expected"), binLeft(now - c.getValue("agoMs").jsonPrimitive.long, now))
    }

    @Test fun runCostCases() {
        for (c in cases("run-cost")) {
            val run = c.getValue("run").jsonObject
            val tokens = run.nullable("tokens")?.decode<no.pradhan.agentview.nativeapp.net.TurnTokens>()
            val provider = run.nullable("provider")?.jsonPrimitive?.content
            assertEquals(c.str("name"), c.str("expected"), runCost(ChatRun("r", tokens = tokens, provider = provider)))
        }
    }

    @Test fun moneyByBilling() {
        for (c in cases(
            "money"
        )) assertEquals(
            c.str("name"),
            c.str("expected"),
            money(c.getValue("n").jsonPrimitive.content.toDouble(), c.str("billing"))
        )
    }

    private fun fixture(file: String) = Json.parseToJsonElement(
        File("../../shared/fixtures/$file.json").readText()
    ).jsonObject

    @Test fun notesTemplates() {
        val fx = fixture("notes-templates")
        for (c in fx.getValue("templates").jsonArray.map { it.jsonObject }) {
            assertEquals(c.str("name"), c.str("text"), notesTemplateText(c.str("key")))
            assertEquals(c.str("name"), c.getValue("caret").jsonPrimitive.int, notesTemplateCaret(c.str("key")))
        }
        for (c in fx.getValue("chips").jsonArray.map { it.jsonObject }) {
            val f = SYNCED_FIELDS.getValue("meetings").associateWith { JsonNull as JsonElement }.toMutableMap()
            f["title"] = c.getValue("title")
            val row = Row("meetings", c.str("id"), c.str("profile"), f = f)
            val picks = c.getValue("picks").jsonObject.mapValues { it.value.jsonPrimitive.content }
            val chips = notesTemplateChips(row, picks).map { it.key to it.selected }
            assertEquals(
                c.str("name"),
                c.getValue(
                    "expected"
                ).jsonArray.map { e ->
                    e.jsonObject.let { it.str("key") to it.getValue("selected").jsonPrimitive.boolean }
                },
                chips
            )
        }
    }

    @Test fun markSegments() {
        val fx = fixture("mark-segments")
        for (c in fx.getValue("segments").jsonArray.map { it.jsonObject }) {
            val got = markSegments(
                c.str("text"),
                c.getValue("words").jsonArray.map { it.jsonPrimitive.content }
            ).map { it.text to it.hit }
            assertEquals(
                c.str("name"),
                c.getValue(
                    "expected"
                ).jsonArray.map { e -> e.jsonArray.let { it[0].jsonPrimitive.content to it[1].jsonPrimitive.boolean } },
                got
            )
        }
        for (c in fx.getValue(
            "labels"
        ).jsonArray.map { it.jsonObject }) assertEquals(
            c.str("expected"),
            matchLabel(c.getValue("n").jsonPrimitive.int)
        )
        for (c in fx.getValue("steps").jsonArray.map { it.jsonObject }) {
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonPrimitive.int,
                stepMatch(
                    c.getValue("cur").jsonPrimitive.int,
                    c.getValue("dir").jsonPrimitive.int,
                    c.getValue("count").jsonPrimitive.int
                )
            )
        }
    }

    @Test fun bottomBar() {
        for (c in cases("bottom-bar")) {
            val events = c.getValue(
                "events"
            ).jsonArray.map { e -> BarEvent.valueOf(e.jsonPrimitive.content.replaceFirstChar { it.uppercase() }) }
            val hidden = events.runningFold(BarState(), ::barState).drop(1).map(::barHidden)
            assertEquals(c.str("name"), c.getValue("hidden").jsonArray.map { it.jsonPrimitive.boolean }, hidden)
        }
    }

    @Test fun syncedFieldsMatchHubTables() {
        val tables = Json.parseToJsonElement(File("../../shared/fixtures/tables.json").readText()).jsonObject
        for ((table, fields) in SYNCED_FIELDS) assertEquals(
            table,
            tables.getValue(table).jsonArray.map { it.jsonPrimitive.content },
            fields
        )
    }

    @Test fun featureUse() {
        val fixture = Json.parseToJsonElement(File("../../shared/fixtures/feature-use.json").readText()).jsonObject
        assertEquals(fixture.getValue("ids").jsonArray.map { it.jsonPrimitive.content }, FEATURES.map { it.id })
        assertEquals(
            fixture.getValue("hideable").jsonArray.map { it.jsonPrimitive.content },
            FEATURES.filter { it.hideable }.map { it.id }
        )
        for (c in fixture.getValue("shown").jsonArray.map { it.jsonObject }) {
            val hidden = c.getValue("hidden").jsonArray.map { it.jsonPrimitive.content }
            assertEquals(c.str("id"), c.getValue("expected").jsonPrimitive.boolean, shownFeature(c.str("id"), hidden))
        }
        for (c in fixture.getValue("rows").jsonArray.map { it.jsonObject }) {
            val days = c.getValue(
                "days"
            ).jsonObject.mapValues { (_, v) -> v.jsonObject.mapValues { it.value.jsonPrimitive.int } }
            val rows = featureRows(days, c.str("today"), c.getValue("window").jsonPrimitive.int)
            assertEquals(
                c.str("name"),
                c.getValue("never").jsonArray.map { it.jsonPrimitive.content },
                rows.never.map { it.id }
            )
            val used = rows.used.map { listOf(it.feature.id, it.n7, it.n30, it.last) }
            assertEquals(
                c.str("name"),
                c.getValue(
                    "used"
                ).jsonArray.map { u ->
                    u.jsonArray.let {
                        listOf(
                            it[0].jsonPrimitive.content,
                            it[1].jsonPrimitive.int,
                            it[2].jsonPrimitive.int,
                            it[3].jsonPrimitive.content
                        )
                    }
                },
                used
            )
        }
        for (c in fixture.getValue("splitText").jsonArray.map { it.jsonObject }) {
            assertEquals(c.str("name"), c.str("expected"), splitText(c.getValue("split").counts()))
        }
        for (c in fixture.getValue("splits").jsonArray.map { it.jsonObject }) {
            val days = c.getValue("days").jsonObject.mapValues { (_, v) -> v.counts() }
            val clients = c.getValue("clients").jsonObject.mapValues { (_, v) ->
                v.jsonObject.mapValues { it.value.counts() }
            }
            val rows = featureRows(days, c.str("today"), 30, clients)
            assertEquals(
                c.str("name"),
                c.getValue("expected").jsonArray.map { e -> e.jsonArray.map { it.jsonPrimitive.content } },
                rows.used.map { listOf(it.feature.id, splitText(it.split7), splitText(it.split30)) }
            )
        }
    }

    private fun JsonElement.counts() = jsonObject.mapValues { it.value.jsonPrimitive.int }
}
