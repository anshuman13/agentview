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
print(failed == 0 ? "stopGroup: 2 cases pass" : "stopGroup: failures above")
exit(failed == 0 ? 0 : 1)
