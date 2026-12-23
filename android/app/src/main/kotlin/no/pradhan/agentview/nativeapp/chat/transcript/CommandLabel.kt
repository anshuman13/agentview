package no.pradhan.agentview.nativeapp.chat.transcript

// The desktop's `chat/transcript/rows/command.rs` words commands the same; both run shared/fixtures/step-label.json.
private val SETUP = setOf("cd", "export", "set", "source", ".", "true", "sleep")

private val GIT = mapOf(
    "status" to ("Checked" to "git status"),
    "diff" to ("Looked at" to "the changes"),
    "log" to ("Looked at" to "the git history"),
    "show" to ("Looked at" to "a commit"),
    "add" to ("Staged" to "changes"),
    "commit" to ("Committed" to "changes"),
    "push" to ("Pushed" to "to the remote"),
    "pull" to ("Pulled" to "from the remote"),
    "fetch" to ("Fetched" to "from the remote"),
    "checkout" to ("Switched" to "branch"),
    "switch" to ("Switched" to "branch"),
    "branch" to ("Listed" to "branches"),
    "stash" to ("Stashed" to "changes"),
    "rebase" to ("Rebased" to "the branch"),
    "worktree" to ("Managed" to "worktrees"),
)

private val FIXED = mapOf(
    "ls" to ("Listed" to "files"),
    "find" to ("Listed" to "files"),
    "mkdir" to ("Made" to "a folder"),
)

private val READERS = setOf("cat", "head", "tail", "less", "sed", "wc", "jq")
private val RUNNERS = setOf("bun", "npm", "yarn", "pnpm", "bunx", "npx")

private fun base(p: String) = p.substringAfterLast('/')

private fun unquote(s: String) = s.removePrefix("\"").removePrefix("'").removeSuffix("\"").removeSuffix("'")

// The words of the first command that says what the step does: setup steps are skipped, and `date` when more follows.
private fun firstCommand(cmd: String): List<String> {
    val parts = cmd.split(Regex("&&|\\|\\||[;|\\n]"))
        .map { part ->
            part.trim().split(Regex("\\s+"))
                .filter { it.isNotEmpty() }
                .dropWhile { Regex("^\\w+=").containsMatchIn(it) }
        }
        .filter { it.isNotEmpty() && it[0] !in SETUP }
    return parts.firstOrNull { it[0] != "date" } ?: parts.firstOrNull().orEmpty()
}

private fun runLabel(args: List<String>): Pair<String, String> {
    val first = args.getOrElse(0) { "" }
    val second = args.getOrElse(1) { "" }
    return when {
        first == "test" || (first == "run" && second == "test") -> "Ran" to "the tests"
        first == "run" && second.isNotEmpty() -> "Ran" to second
        first == "install" || first == "i" || first == "add" -> "Installed" to "packages"
        else -> "Ran" to base(first).ifEmpty { "a script" }
    }
}

private fun curlLabel(rest: List<String>): Pair<String, String> {
    val url = rest.map(::unquote).firstOrNull { it.startsWith("http://") || it.startsWith("https://") }.orEmpty()
    return "Called" to url.replace(Regex("^https?://"), "").substringBefore('?').ifEmpty { "a URL" }
}

private fun fileLabel(name: String, args: List<String>): Pair<String, String>? = when (name) {
    "rm" -> "Deleted" to args.joinToString(", ") { base(it) }.ifEmpty { "files" }
    "mv" -> "Moved" to base(args.firstOrNull() ?: "files")
    "cp" -> "Copied" to base(args.firstOrNull() ?: "files")
    else -> null
}

// A plain sentence for a command the agent gave no description.
fun commandLabel(cmd: String): Pair<String, String> {
    val words = firstCommand(cmd)
    val rest = words.drop(1)
    val args = rest.filterNot { it.startsWith("-") }
    val name = base(words.firstOrNull().orEmpty())
    val sub = args.firstOrNull().orEmpty()
    return FIXED[name] ?: fileLabel(name, args) ?: when {
        name == "git" -> GIT[sub] ?: ("Ran" to "git $sub".trim())
        name in READERS && args.isNotEmpty() -> "Read" to base(unquote(args.last()))
        name == "grep" || name == "rg" -> "Searched for" to "\"${unquote(sub)}\""
        name == "curl" -> curlLabel(rest)
        name in RUNNERS -> runLabel(args)
        else -> "Ran" to name.ifEmpty { "a command" }
    }
}
