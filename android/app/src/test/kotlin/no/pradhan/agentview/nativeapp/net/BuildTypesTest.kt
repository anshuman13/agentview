package no.pradhan.agentview.nativeapp.net

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// The plan and the build as the server says them, also with fields this app does not know or misses.
class BuildTypesTest {
    @Test fun readsAPlanWithoutACheckCommand() {
        val plan = protocolJson.decodeFromString<BuildPlan?>(
            """{"slug":"refunds","at":1766500000000.5,"rev":"r1","check":null,"new":{"a":1},"parts":[{"id":"list",""" +
                """"screens":[{"id":"s","app":"phone","versions":[{"version":2,"file":"s.v2.html"}],"version":2,""" +
                """"notes":[]}],"tasks":[{"n":1,"id":"t","what":"x","files":[],"done":"It opens"}]}],""" +
                """"decisions":[{"id":"c","what":"a","why":"b"}],"choices":[],"newCheck":true,"tasks":1}"""
        )!!
        assertNull(plan.check)
        assertEquals("s.v2.html", plan.parts[0].screens[0].versions[0].file)
        assertEquals("It opens", plan.parts[0].tasks[0].done)
        assertTrue(plan.newCheck)
        assertEquals("b", plan.decisions[0].why)
        assertNull(protocolJson.decodeFromString<BuildPlan?>("null"))
    }

    @Test fun readsABuild() {
        val build = protocolJson.decodeFromString<EngineBuild?>(
            """{"id":"b","state":"done","needsYou":false,"done":1,"total":2,"startedAt":5,"endedAt":9,"tasks":[""" +
                """{"n":1,"text":"One","state":"resting","commits":["abc"],"tries":[{"n":1,"start":5,"end":6}]}],""" +
                """"screens":[{"id":"s","tasks":[1],"drawing":{"version":1,"file":"s.v1.html","states":["filled"]},""" +
                """"real":{"at":7,"pictures":[{"state":"filled","theme":"dark","file":"s.filled.dark.png"}]},""" +
                """"compared":{"differences":[{"state":"filled","x":10,"y":2.5,"text":"Lower"}]},""" +
                """"back":{"text":"","differences":[]}}],""" +
                """"steps":[{"n":1001,"kind":"check","name":"The check","state":"done","tries":[]}],""" +
                """"result":{"parts":[{"id":"p","name":"P","state":"partly","try":"Open it"}],"left":[],""" +
                """"check":{"result":"passed"},"unchecked":["A real card"],"findings":[]},""" +
                """"problems":[{"id":"screen-s","texts":["Lower"],"serious":true,"task":1}]}"""
        )!!
        assertEquals("resting", build.tasks[0].state)
        assertEquals(7.0, build.screens[0].real!!.at, 0.0)
        assertEquals(2.5, build.screens[0].compared!!.differences[0].y, 0.0)
        assertEquals("Open it", build.result!!.parts[0].tryIt)
        assertEquals(1, build.problems[0].task)
        assertEquals(EngineBuild(), protocolJson.decodeFromString<EngineBuild?>("{}"))
    }

    @Test fun writesTheActsTheServerReads() {
        val note = DesignNote("filled", 0.0, 12.5, "Send", "Lower")
        val notes = """[{"state":"filled","x":0.0,"y":12.5,"under":"Send","text":"Lower"}]"""
        assertEquals(
            """{"op":"change","screen":"s","text":"Move it","notes":$notes}""",
            PlanActs.change("Move it", screen = "s", notes = listOf(note)).toString()
        )
        assertEquals("""{"op":"approve","rev":"r1"}""", PlanActs.approve(BuildPlan(rev = "r1")).toString())
        assertEquals(
            """{"op":"approve","rev":"r1","night":{"until":"07:00","more":"Look"}}""",
            PlanActs.approve(BuildPlan(rev = "r1"), "07:00", "Look").toString()
        )
        assertEquals("""{"op":"settle","question":"q","answer":"No"}""", PlanActs.settle("q", "No").toString())
        assertEquals("""{"op":"set_aside","feature":"a"}""", BuildActs.leaveOut("a").toString())
        assertEquals("""{"op":"remove","feature":"a"}""", BuildActs.remove("a").toString())
        assertEquals("""{"op":"check","run":true}""", BuildActs.check(null, true).toString())
        assertEquals("""{"op":"pause","feature":"a"}""", BuildActs.pause("a").toString())
        assertEquals("""{"op":"problem","id":"1002-0","again":true}""", BuildActs.problem("1002-0", true).toString())
        assertEquals("""{"op":"set","until":null}""", BuildActs.until(null).toString())
    }
}
