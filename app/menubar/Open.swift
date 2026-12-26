import Foundation

// Where "Open Mekk", the status item reopen and a notification click send the user: the installed desktop app,
// raised, or a line saying it is not installed. A link with a `chat` or a `view` is handed to the desktop app, which
// opens it (`desktop/app/src/shell/link.rs`).
enum OpenPlan: Equatable {
  case app(URL, link: URL?)
  case notInstalled
}

func openPlan(_ url: URL, desktopApp: URL?) -> OpenPlan {
  guard let app = desktopApp, !app.path.contains("/.Trash/") else { return .notInstalled }
  let named = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.contains {
    ["chat", "view"].contains($0.name) && !($0.value ?? "").isEmpty
  }
  return .app(app, link: named == true ? url : nil)
}
