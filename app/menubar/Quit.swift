import Foundation

let jobLabel = "no.pradhan.agentview.bar"

struct QuitQuestion: Equatable {
  let title: String
  let detail: String
}

// What Quit asks, or nil when it closes Mekk at once. `chats` are the titles of the chats at work, nil when the server
// did not say. Then only an agent host that runs can have a chat at work.
func quitQuestion(chats: [String]?, hostRuns: Bool) -> QuitQuestion? {
  let away = "Until then the phone does not reach this Mac."
  guard let chats else {
    guard hostRuns else { return nil }
    return QuitQuestion(
      title: "Quit Mekk while chats may work?",
      detail: "Mekk can't see whether a chat works. One that does stops now and goes on when you open Mekk again. \(away)")
  }
  guard let first = chats.first else { return nil }
  if chats.count == 1 {
    return QuitQuestion(title: "Quit Mekk while a chat works?", detail: "\(first) stops now and goes on when you open Mekk again. \(away)")
  }
  let named = chats.count > 5 ? Array(chats.prefix(4)) : Array(chats.dropLast())
  let last = chats.count > 5 ? "\(chats.count - 4) more" : chats[chats.count - 1]
  return QuitQuestion(
    title: "Quit Mekk while \(chats.count) chats work?",
    detail: "\(named.joined(separator: ", ")) and \(last) stop now and go on when you open Mekk again. \(away)")
}

// The titles in the answer of GET /api/busy, nil when it is no such answer.
func busyChats(_ data: Data?, _ res: URLResponse?) -> [String]? {
  guard healthy(res), let data,
        let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
        let chats = body["chats"] as? [[String: Any]]
  else { return nil }
  return chats.map { ($0["title"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "Untitled chat" }
}

// launchd starts Mekk again after a crash only when it started that copy itself. So a copy opened by hand hands over to
// the launchd job, if that job runs this same program. `job` is what `launchctl print` says about it.
func handsOver(service: String?, job: String, program: String) -> Bool {
  service != jobLabel && job.split(separator: "\n").contains { $0.trimmingCharacters(in: .whitespaces) == "program = \(program)" }
}
