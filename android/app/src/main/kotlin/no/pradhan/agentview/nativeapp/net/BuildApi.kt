package no.pradhan.agentview.nativeapp.net

import kotlinx.serialization.json.JsonObject

// What an answer from a notification needs of the server. The build's page asks through the hub (HubBuild.kt).
interface BuildRemote {
    suspend fun read(chat: String, run: String): EngineBuild?
    suspend fun tell(chat: String, run: String, act: JsonObject)
}

class BuildApi(private val api: Api) : BuildRemote {
    private fun route(run: String) = "/api/build/run?run=${enc(run)}"

    override suspend fun read(chat: String, run: String): EngineBuild? =
        protocolJson.decodeFromString(api.get(route(run), chat))

    override suspend fun tell(chat: String, run: String, act: JsonObject) {
        api.post(route(run), act.toString(), chat)
    }
}
