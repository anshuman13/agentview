import Foundation

// Run by app/menubar/check.sh, compiled together with Health.swift.
let url = URL(string: "http://127.0.0.1:7777/api/health")!
func answer(_ status: Int) -> URLResponse? { HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil) }

let cases: [(String, URLResponse?, Bool)] = [
  ("200", answer(200), true),
  ("204", answer(204), true),
  ("no answer", nil, false),
  ("500", answer(500), false),
  ("503", answer(503), false),
  ("404", answer(404), false),
  ("not HTTP", URLResponse(url: url, mimeType: nil, expectedContentLength: 0, textEncodingName: nil), false),
]
var failed = 0
for (name, res, want) in cases where healthy(res) != want {
  print("FAIL healthy(\(name)) should be \(want)")
  failed += 1
}
print(failed == 0 ? "health: \(cases.count) cases pass" : "health: \(failed) of \(cases.count) cases fail")

// stopGroup on real children in their own process group: one that exits on SIGTERM, one that ignores it.
func spawnGroup(_ script: String) -> pid_t {
  var pid: pid_t = 0
  var attr: posix_spawnattr_t?
  posix_spawnattr_init(&attr)
  posix_spawnattr_setflags(&attr, Int16(POSIX_SPAWN_SETPGROUP))
  posix_spawnattr_setpgroup(&attr, 0)
  let argv = ["/bin/sh", "-c", script].map { strdup($0) } + [nil]
  posix_spawn(&pid, "/bin/sh", nil, &attr, argv, environ)
  argv.forEach { free($0) }
  posix_spawnattr_destroy(&attr)
  usleep(200_000)
  return pid
}
let polite = spawnGroup("while :; do sleep 0.05; done")
let t0 = Date()
if !stopGroup(polite, within: 2) || Date().timeIntervalSince(t0) > 1 {
  print("FAIL stopGroup should stop a child that exits on SIGTERM without waiting for the deadline")
  failed += 1
}
let stubborn = spawnGroup("trap '' TERM; while :; do sleep 0.05; done")
if stopGroup(stubborn, within: 0.3) || kill(stubborn, 0) == 0 {
  print("FAIL stopGroup should SIGKILL a child that ignores SIGTERM once the deadline passes")
  failed += 1
}
kill(-stubborn, SIGKILL) // never leave it holding check.sh's output open
// The agent host case: a leader that saves on SIGTERM, with a group member that ignores its parent's exit.
let marker = NSTemporaryDirectory() + "stopgroup-\(getpid())"
let host = spawnGroup("trap 'touch \(marker); exit 0' TERM; sh -c 'trap \"\" HUP; while :; do sleep 0.05; done' & while :; do sleep 0.05; done")
let pgrep = Process()
pgrep.executableURL = URL(fileURLWithPath: "/usr/bin/pgrep")
pgrep.arguments = ["-g", "\(host)"]
let found = Pipe()
pgrep.standardOutput = found
try? pgrep.run()
pgrep.waitUntilExit()
let members = String(data: found.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
let child = members.split(separator: "\n").compactMap { pid_t($0) }.first { $0 != host } ?? 0
if !stopGroup(host, within: 2, leaderFirst: true) || !FileManager.default.fileExists(atPath: marker) {
  print("FAIL stopGroup(leaderFirst:) should let the leader exit on its own SIGTERM")
  failed += 1
}
usleep(200_000)
if child == 0 || kill(child, 0) == 0 {
  print("FAIL stopGroup(leaderFirst:) should stop the rest of the group after the leader leaves")
  failed += 1
}
kill(-host, SIGKILL)
unlink(marker)
print(failed == 0 ? "stopGroup: 4 cases pass" : "stopGroup: failures above")

// openPlan: the desktop app when installed (with the link when it names something), else nothing to open.
let home = URL(string: "http://localhost:7777")!
let chatLink = URL(string: "http://localhost:7777/?chat=abc")!
let homeLink = URL(string: "http://localhost:7777/?view=home")!
let installed = URL(fileURLWithPath: "/Applications/Mekk.app")
let oldName = URL(fileURLWithPath: "/Applications/AgentView.app")
let trashed = URL(fileURLWithPath: "/Users/me/.Trash/Mekk.app")
let plans: [(String, URL, URL?, OpenPlan)] = [
  ("no app", home, nil, .notInstalled),
  ("no app, chat", chatLink, nil, .notInstalled),
  ("app", home, installed, .app(installed, link: nil)),
  ("app, chat", chatLink, installed, .app(installed, link: chatLink)),
  ("app, Home", homeLink, installed, .app(installed, link: homeLink)),
  ("app under its old name, chat", chatLink, oldName, .app(oldName, link: chatLink)),
  ("app, empty chat", URL(string: "http://localhost:7777/?chat=")!, installed, .app(installed, link: nil)),
  ("app in Trash", chatLink, trashed, .notInstalled),
]
var planFails = 0
for (name, url, app, want) in plans where openPlan(url, desktopApp: app) != want {
  print("FAIL openPlan(\(name)) should be \(want)")
  planFails += 1
}
failed += planFails
print(planFails == 0 ? "openPlan: \(plans.count) cases pass" : "openPlan: \(planFails) of \(plans.count) cases fail")
// The watchdog's failure count: a failed probe counts only once the run has answered (or is old), and never while a
// desktop build holds a live pid in app-build.pid, since the build is what slows the server.
let tmp = NSTemporaryDirectory() + "app-build-\(getpid()).pid"
func pidFile(_ text: String?, age: TimeInterval = 0) -> String {
  unlink(tmp)
  if let text {
    FileManager.default.createFile(atPath: tmp, contents: text.data(using: .utf8))
    try? FileManager.default.setAttributes([.modificationDate: Date().addingTimeInterval(-age)], ofItemAtPath: tmp)
  }
  return tmp
}
let builds: [(String, String?, TimeInterval, Bool)] = [
  ("no file", nil, 0, false),
  ("live pid", "\(getpid())\n", 0, true),
  ("dead pid", "999999", 0, false),
  ("not a pid", "x", 0, false),
  ("live pid past the build limit", "\(getpid())", 31 * 60, false),
]
var countFails = 0
for (name, text, age, want) in builds where buildRunning(pidFile(text, age: age)) != want {
  print("FAIL buildRunning(\(name)) should be \(want)")
  countFails += 1
}
unlink(tmp)
let counts: [(String, Int, Bool, Bool, Bool, Int)] = [
  // name, failures, healthy, counts, building, want
  ("healthy resets", 3, true, true, false, 0),
  ("failure counts", 2, false, true, false, 3),
  ("not answered yet", 2, false, false, false, 2),
  ("failure during a build", 3, false, true, true, 0),
  ("healthy during a build", 2, true, true, true, 0),
]
for (name, failures, ok, counted, building, want) in counts where nextFailures(failures, healthy: ok, counts: counted, building: building) != want {
  print("FAIL nextFailures(\(name)) should be \(want)")
  countFails += 1
}
failed += countFails
print(countFails == 0 ? "watchdog: \(builds.count + counts.count) cases pass" : "watchdog: \(countFails) cases fail")

// Quit asks while a chat works, or may work, and closes at once when none does.
let asks: [(String, [String]?, Bool, String?, String)] = [
  // name, chats at work, host runs, title, start of the detail
  ("no chat works", [], true, nil, ""),
  ("nothing runs", nil, false, nil, ""),
  ("no answer, host runs", nil, true, "Quit Mekk while chats may work?", "Mekk can't see"),
  ("one", ["Fix the bell"], true, "Quit Mekk while a chat works?", "Fix the bell stops now and goes on"),
  ("two", ["A", "B"], true, "Quit Mekk while 2 chats work?", "A and B stop now and go on"),
  ("five", ["A", "B", "C", "D", "E"], true, "Quit Mekk while 5 chats work?", "A, B, C, D and E stop now"),
  ("seven", ["A", "B", "C", "D", "E", "F", "G"], true, "Quit Mekk while 7 chats work?", "A, B, C, D and 3 more stop now"),
]
var quitFails = 0
for (name, chats, runs, title, detail) in asks {
  let q = quitQuestion(chats: chats, hostRuns: runs)
  if q?.title != title || !(q?.detail ?? "").hasPrefix(detail) {
    print("FAIL quitQuestion(\(name)) was \(String(describing: q))")
    quitFails += 1
  }
}
let busy: [(String, String, Int, [String]?)] = [
  ("none", #"{"chats":[]}"#, 200, []),
  ("two", #"{"chats":[{"id":"a","title":"A","why":"turn running"},{"id":"b","title":""}]}"#, 200, ["A", "Untitled chat"]),
  ("an older server", #"{"error":"Not found"}"#, 404, nil),
  ("no list", "{}", 200, nil),
]
for (name, body, status, want) in busy where busyChats(body.data(using: .utf8), answer(status)) != want {
  print("FAIL busyChats(\(name)) should be \(String(describing: want))")
  quitFails += 1
}
let bin = "/x/Mekk.app/Contents/MacOS/AgentView"
let handovers: [(String, String?, String, Bool)] = [
  ("opened by hand", "application.\(jobLabel).1.2", "\tprogram = \(bin)\n", true),
  ("started by launchd", jobLabel, "\tprogram = \(bin)\n", false),
  ("no job", nil, "", false),
  ("job of another copy", nil, "\tprogram = /old\(bin)\n", false),
]
for (name, service, job, want) in handovers where handsOver(service: service, job: job, program: bin) != want {
  print("FAIL handsOver(\(name)) should be \(want)")
  quitFails += 1
}
failed += quitFails
print(quitFails == 0 ? "quit: \(asks.count + busy.count + handovers.count) cases pass" : "quit: \(quitFails) cases fail")
exit(failed == 0 ? 0 : 1)
