import Foundation

// Where "Open AgentView", the status item reopen and a notification click send the user: the installed desktop app
// when there is one, so its window is raised instead of a browser tab, else the browser. A link carrying a `chat`
// target is handed to the desktop app, which opens that chat (`app/src-tauri/src/lib.rs`, `RunEvent::Opened`).
enum OpenPlan: Equatable {
  case app(URL, chat: URL?)
  case browser(URL)
}

func openPlan(_ url: URL, desktopApp: URL?) -> OpenPlan {
  guard let app = desktopApp, !app.path.contains("/.Trash/") else { return .browser(url) }
  let chat = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.contains { $0.name == "chat" && !($0.value ?? "").isEmpty }
  return .app(app, chat: chat == true ? url : nil)
}
