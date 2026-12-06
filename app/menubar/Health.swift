import Foundation

// The watchdog's verdict on one probe: the server is healthy only when it answered with a 2xx status. No answer, or an
// answer like a 500 or a 503, counts as a failure.
func healthy(_ res: URLResponse?) -> Bool {
  guard let http = res as? HTTPURLResponse else { return false }
  return (200..<300).contains(http.statusCode)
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
