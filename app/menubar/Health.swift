import Foundation

// The watchdog's verdict on one probe: the server is healthy only when it answered with a 2xx status. No answer, or an
// answer like a 500 or a 503, counts as a failure.
func healthy(_ res: URLResponse?) -> Bool {
  guard let http = res as? HTTPURLResponse else { return false }
  return (200..<300).contains(http.statusCode)
}

// True while a desktop app build runs: the server keeps the build's pid in ~/.agentview/app-build.pid (DESK-04,
// server/src/integrations/selfUpdate.ts) and treats a dead pid, or a file older than the build's 30 minute limit, as
// stale. The same rule here keeps the watchdog from waiting on a build that is long gone.
func buildRunning(_ path: String, now: Date = Date(), limit: TimeInterval = 30 * 60) -> Bool {
  guard let text = try? String(contentsOfFile: path, encoding: .utf8), let pid = pid_t(text.trimmingCharacters(in: .whitespacesAndNewlines)), pid > 0,
        let changed = (try? FileManager.default.attributesOfItem(atPath: path))?[.modificationDate] as? Date
  else { return false }
  return kill(pid, 0) == 0 && now.timeIntervalSince(changed) <= limit
}

// The watchdog's failure count after one probe. A healthy answer resets it. A failure counts only when `counts` (the
// run has answered before, or is past its install window), and a build resets it: cargo and vite at nice 15 are what
// slow /api/health past the probe's timeout, and a restart then would only cost the server its chats.
func nextFailures(_ failures: Int, healthy: Bool, counts: Bool, building: Bool) -> Int {
  if healthy || building { return 0 }
  return counts ? failures + 1 : failures
}

// Stops a child's process group without the run loop, for the quit path where scheduled work never runs: SIGTERM, then
// poll until the child is gone or the deadline passes, then SIGKILL the group and reap it. Returns true when the child
// left on SIGTERM. waitpid reaps our own child (kill(p, 0) still sees a zombie); kill(p, 0) covers a pid we did not spawn.
// With leaderFirst only the leader gets the SIGTERM, so it can save before its group (the agent host's CLIs) is stopped.
@discardableResult
func stopGroup(_ p: pid_t, within seconds: TimeInterval, leaderFirst: Bool = false) -> Bool {
  func gone() -> Bool {
    var status: Int32 = 0
    return waitpid(p, &status, WNOHANG) == p || kill(p, 0) != 0
  }
  kill(leaderFirst ? p : -p, SIGTERM)
  let deadline = Date().addingTimeInterval(seconds)
  while Date() < deadline {
    if gone() { break }
    usleep(20_000)
  }
  if gone() {
    if leaderFirst { kill(-p, SIGTERM) }
    return true
  }
  kill(-p, SIGKILL)
  var status: Int32 = 0
  waitpid(p, &status, 0)
  return false
}
