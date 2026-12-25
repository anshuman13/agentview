import AppKit
import IOKit.pwr_mgt
import ServiceManagement
import UserNotifications

// The bundle sits at <repo>/dist/bar.noindex/Mekk.app.
let repo = Bundle.main.bundleURL.resolvingSymlinksInPath()
  .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().path
// This app starts before the server, which moves the old folder: until then it uses the old one, later linked to the new.
let state: URL = {
  let home = FileManager.default.homeDirectoryForCurrentUser
  let now = home.appendingPathComponent(".mekk"), old = home.appendingPathComponent(".agentview")
  let moved = (try? FileManager.default.contentsOfDirectory(atPath: now.path))?.isEmpty == false
  return !moved && FileManager.default.fileExists(atPath: old.path) ? old : now
}()
let logs = state.appendingPathComponent("logs")
let buildPid = state.appendingPathComponent("app-build.pid").path

final class Child {
  let name: String
  let command: String
  var pid: pid_t = 0
  var started = Date()
  var delay = 1.0
  var stopping = false
  var source: DispatchSourceProcess?

  init(_ name: String, _ command: String) {
    self.name = name
    self.command = command
  }

  func start() {
    stopping = false
    let path = logs.appendingPathComponent("\(name).log").path
    // Over 20 MB the log moves to <name>.log.1, replacing the older copy, so it stays bounded (as host.log does).
    if let size = (try? FileManager.default.attributesOfItem(atPath: path))?[.size] as? Int, size > 20 << 20 {
      rename(path, path + ".1")
    }
    let fd = open(path, O_WRONLY | O_CREAT | O_APPEND, 0o600)
    var attr: posix_spawnattr_t?
    posix_spawnattr_init(&attr)
    posix_spawnattr_setflags(&attr, Int16(POSIX_SPAWN_SETPGROUP))
    posix_spawnattr_setpgroup(&attr, 0)
    var files: posix_spawn_file_actions_t?
    posix_spawn_file_actions_init(&files)
    posix_spawn_file_actions_addopen(&files, 0, "/dev/null", O_RDONLY, 0)
    posix_spawn_file_actions_adddup2(&files, fd, 1)
    posix_spawn_file_actions_adddup2(&files, fd, 2)
    posix_spawn_file_actions_addchdir_np(&files, repo)
    let cstr = { (s: String) -> UnsafeMutablePointer<CChar>? in s.withCString { strdup($0) } }
    let argv = ["/bin/zsh", "-ilc", "exec \(command)"].map(cstr) + [nil]
    let envp = ProcessInfo.processInfo.environment.map { cstr("\($0)=\($1)") } + [nil]
    started = Date()
    let rc = posix_spawn(&pid, "/bin/zsh", &files, &attr, argv, envp)
    argv.forEach { free($0) }
    envp.forEach { free($0) }
    posix_spawn_file_actions_destroy(&files)
    posix_spawnattr_destroy(&attr)
    close(fd)
    if rc != 0 { pid = 0; return again() }
    let s = DispatchSource.makeProcessSource(identifier: pid, eventMask: .exit, queue: .main)
    s.setEventHandler { [weak self] in self?.exited() }
    s.resume()
    source = s
  }

  func exited() {
    var status: Int32 = 0
    waitpid(pid, &status, 0)
    source?.cancel()
    source = nil
    pid = 0
    if !stopping { again() }
  }

  func again() {
    delay = Date().timeIntervalSince(started) > 30 ? 1 : min(delay * 2, 30)
    DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
      guard let self, !self.stopping, self.pid == 0 else { return }
      self.start()
    }
  }

  // The quit path: the run loop stops after applicationWillTerminate, so a SIGKILL scheduled on it would never run.
  func stopNow() {
    stopping = true
    guard pid > 0 else { return }
    source?.cancel()
    source = nil
    stopGroup(pid, within: 5)
    pid = 0
  }

  func restart() {
    guard pid > 0 else { return start() }
    stopping = false
    kill(-pid, SIGTERM)
    let p = pid
    DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in if self?.pid == p { kill(-p, SIGKILL) } }
  }
}

func output(_ tool: String, _ args: [String]) -> String {
  let p = Process()
  p.executableURL = URL(fileURLWithPath: tool)
  p.arguments = args
  let out = Pipe()
  p.standardOutput = out
  try? p.run()
  p.waitUntilExit()
  return String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
}

// Stops earlier Mekk processes on our ports, and nothing else.
// The server runs as `bun src/index.ts`, so its working directory names the repo, not its command.
func freePorts(_ ports: [Int]) {
  for port in ports {
    let pids = output("/usr/sbin/lsof", ["-ti", "tcp:\(port)", "-sTCP:LISTEN"]).split(separator: "\n").compactMap { pid_t($0) }
    for pid in pids where (output("/bin/ps", ["-o", "command=", "-p", "\(pid)"]) + output("/usr/sbin/lsof", ["-a", "-p", "\(pid)", "-d", "cwd", "-Fn"])).contains(repo) { kill(pid, SIGTERM) }
  }
}

// The agent host is detached from the server's group on purpose (a server restart keeps the chats running), so Quit
// stops it separately: the host writes its pid beside its socket, SIGTERM lets it save restore.json, then its CLIs go.
// The pid must still be a host from this repo, not a process that reused the number.
func hostPid(port: Int) -> pid_t? {
  let file = state.appendingPathComponent("host-\(port).sock.pid").path
  guard let text = try? String(contentsOfFile: file, encoding: .utf8), let p = pid_t(text.trimmingCharacters(in: .whitespacesAndNewlines)), p > 0 else { return nil }
  return output("/bin/ps", ["-o", "command=", "-p", "\(p)"]).contains("host/main.ts") ? p : nil
}

func stopHost(port: Int) {
  if let p = hostPid(port: port) { stopGroup(p, within: 5, leaderFirst: true) }
}

// Starts the launchd job once this copy is gone, since a second copy leaves at once.
func startJobAfterExit(_ job: String) -> Bool {
  let p = Process()
  p.executableURL = URL(fileURLWithPath: "/bin/sh")
  p.arguments = ["-c", "while kill -0 \"$0\" 2>/dev/null; do sleep 0.2; done; exec /bin/launchctl kickstart \"$1\"", "\(getpid())", job]
  return (try? p.run()) != nil
}

final class Notifier: NSObject, UNUserNotificationCenterDelegate {
  let path = logs.deletingLastPathComponent().appendingPathComponent("notify.fifo").path
  var buffer = Data()
  var onClick: () -> Void = {}

  func start() {
    let center = UNUserNotificationCenter.current()
    center.delegate = self
    center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
    unlink(path)
    mkfifo(path, 0o600)
    let fd = open(path, O_RDWR)
    guard fd >= 0 else { return }
    FileHandle(fileDescriptor: fd).readabilityHandler = { [weak self] h in
      let d = h.availableData
      DispatchQueue.main.async { self?.received(d) }
    }
  }

  func received(_ d: Data) {
    buffer.append(d)
    while let i = buffer.firstIndex(of: 10) {
      let line = Data(buffer[..<i])
      buffer = Data(buffer[(i + 1)...])
      guard let m = (try? JSONSerialization.jsonObject(with: line)) as? [String: String] else { continue }
      let content = UNMutableNotificationContent()
      content.title = m["title"] ?? "Mekk"
      content.subtitle = m["subtitle"] ?? ""
      content.body = m["body"] ?? ""
      content.sound = UNNotificationSound(named: UNNotificationSoundName("Glass"))
      if let url = m["url"] { content.userInfo = ["url": url] }
      UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
    }
  }

  func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
    done([.banner, .sound])
  }

  func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
    if let s = r.notification.request.content.userInfo["url"] as? String, let url = URL(string: s) { openAgentView(url) } else { onClick() }
    done()
  }
}

// Opens Mekk where the user works: the desktop app, raised, with the chat link when there is one.
func openAgentView(_ url: URL) {
  let ws = NSWorkspace.shared
  switch openPlan(url, desktopApp: ws.urlForApplication(withBundleIdentifier: "no.pradhan.agentview")) {
  case .notInstalled: showOpenProblem("The Mekk desktop app is not installed", "Run desktop/install.sh in the agentview folder.")
  case .app(let app, let chat):
    let config = NSWorkspace.OpenConfiguration()
    config.activates = true
    let done: (NSRunningApplication?, Error?) -> Void = { _, error in
      if let error { DispatchQueue.main.async { showOpenProblem("Mekk did not open", error.localizedDescription) } }
    }
    if let chat { ws.open([chat], withApplicationAt: app, configuration: config, completionHandler: done) } else { ws.openApplication(at: app, configuration: config, completionHandler: done) }
  }
}

func showOpenProblem(_ title: String, _ detail: String) {
  let alert = NSAlert()
  alert.messageText = title
  alert.informativeText = detail
  NSApp.activate(ignoringOtherApps: true)
  alert.runModal()
}

func confirmQuit(_ q: QuitQuestion) -> Bool {
  let alert = NSAlert()
  alert.messageText = q.title
  alert.informativeText = q.detail
  alert.addButton(withTitle: "Keep Mekk open")
  alert.addButton(withTitle: "Quit anyway")
  NSApp.activate(ignoringOtherApps: true)
  return alert.runModal() == .alertSecondButtonReturn
}

final class Bar: NSObject, NSApplicationDelegate {
  let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
  let awakeItem = NSMenuItem(title: "Keep Mac awake", action: #selector(toggleAwake), keyEquivalent: "")
  var assertion: IOPMAssertionID = 0
  let server = Child("server", "./scripts/serve.sh")
  let notifier = Notifier()
  var quitting = false

  func applicationDidFinishLaunching(_ n: Notification) {
    // launchd starts Mekk at login and after a crash, but not after Quit; a second copy leaves.
    if NSRunningApplication.runningApplications(withBundleIdentifier: Bundle.main.bundleIdentifier ?? "").contains(where: { $0.processIdentifier != getpid() && !$0.isTerminated }) { exit(0) }
    let job = "gui/\(getuid())/\(jobLabel)"
    if handsOver(service: ProcessInfo.processInfo.environment["XPC_SERVICE_NAME"], job: output("/bin/launchctl", ["print", job]), program: Bundle.main.executablePath ?? ""),
       startJobAfterExit(job) { exit(0) }
    if SMAppService.mainApp.status == .enabled { try? SMAppService.mainApp.unregister() }
    try? FileManager.default.createDirectory(at: logs, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: logs.deletingLastPathComponent().path)
    notifier.onClick = { [weak self] in self?.openApp() }
    notifier.start()
    let menu = NSMenu()
    menu.addItem(withTitle: "Open Mekk", action: #selector(openApp), keyEquivalent: "o").target = self
    menu.addItem(withTitle: "Restart server", action: #selector(restartServer), keyEquivalent: "r").target = self
    menu.addItem(withTitle: "Open Chrome remote debugging", action: #selector(openChrome), keyEquivalent: "").target = self
    menu.addItem(withTitle: "Show logs", action: #selector(showLogs), keyEquivalent: "").target = self
    menu.addItem(.separator())
    awakeItem.target = self
    menu.addItem(awakeItem)
    menu.addItem(.separator())
    menu.addItem(withTitle: "Quit Mekk", action: #selector(quit), keyEquivalent: "q").target = self
    item.menu = menu
    setAwake(true)
    freePorts([7777])
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
      self.server.start()
    }
    watch()
  }

  // Restarts a server that has stopped answering for two minutes. A run that has not answered yet may still be
  // installing and building, so its failures only count after 15 minutes. A desktop app build slows the server, so no
  // failure counts while one runs.
  func watch() {
    var failures = 0
    var answered: Date?
    Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
      guard let self, self.server.pid > 0 else { failures = 0; return }
      let started = self.server.started
      let age = Date().timeIntervalSince(started)
      guard age > 120 else { failures = 0; return }
      URLSession.shared.dataTask(with: URLRequest(url: URL(string: "http://127.0.0.1:7777/api/health")!, timeoutInterval: 10)) { _, res, _ in
        DispatchQueue.main.async {
          let ok = healthy(res)
          if ok { answered = started }
          failures = nextFailures(failures, healthy: ok, counts: answered == started || age > 900, building: buildRunning(buildPid))
          if failures >= 4 {
            failures = 0
            self.server.restart()
          }
        }
      }.resume()
    }
  }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
    openApp()
    return false
  }

  // Only the menu asks: signing out or shutting down the Mac ends the app without a question that would hold it up.
  @objc func quit() {
    guard !quitting else { return }
    quitting = true
    let url = URL(string: "http://127.0.0.1:7777/api/busy")!
    URLSession.shared.dataTask(with: URLRequest(url: url, timeoutInterval: 3)) { data, res, _ in
      let chats = busyChats(data, res)
      DispatchQueue.main.async {
        if let q = quitQuestion(chats: chats, hostRuns: hostPid(port: 7777) != nil), !confirmQuit(q) {
          self.quitting = false
          return
        }
        NSApp.terminate(nil)
      }
    }.resume()
  }

  func applicationWillTerminate(_ n: Notification) {
    server.stopNow()
    stopHost(port: 7777)
  }

  func setAwake(_ on: Bool) {
    if on {
      IOPMAssertionCreateWithName(kIOPMAssertPreventUserIdleSystemSleep as CFString, IOPMAssertionLevel(kIOPMAssertionLevelOn), "Mekk" as CFString, &assertion)
    } else if assertion != 0 {
      IOPMAssertionRelease(assertion)
      assertion = 0
    }
    awakeItem.state = on ? .on : .off
    item.button?.image = promptIcon(filled: on)
    item.button?.toolTip = on ? "Mekk: keeping Mac awake" : "Mekk"
  }

  // The app icon's >_ as a template image; filled while keeping the Mac awake.
  func promptIcon(filled: Bool) -> NSImage {
    let img = NSImage(size: NSSize(width: 18, height: 18), flipped: true) { r in
      NSColor.black.set()
      let chevron = NSBezierPath()
      chevron.lineWidth = 1.8
      chevron.lineCapStyle = .round
      chevron.lineJoinStyle = .round
      chevron.move(to: NSPoint(x: 5, y: 5.5))
      chevron.line(to: NSPoint(x: 8.5, y: 9))
      chevron.line(to: NSPoint(x: 5, y: 12.5))
      let bar = NSBezierPath(roundedRect: NSRect(x: 9.8, y: 11.4, width: 4, height: 1.8), xRadius: 0.9, yRadius: 0.9)
      if filled {
        NSBezierPath(roundedRect: r.insetBy(dx: 1, dy: 1), xRadius: 4, yRadius: 4).fill()
        NSGraphicsContext.current?.compositingOperation = .destinationOut
      }
      chevron.stroke()
      bar.fill()
      return true
    }
    img.isTemplate = true
    img.accessibilityDescription = "Mekk"
    return img
  }

  @objc func toggleAwake() { setAwake(assertion == 0) }
  @objc func openApp() { openAgentView(URL(string: "http://localhost:7777")!) }
  @objc func restartServer() { server.restart() }
  @objc func showLogs() { NSWorkspace.shared.open(logs) }

  @objc func openChrome() {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/open")
    p.arguments = ["-a", "Google Chrome", "chrome://inspect/#remote-debugging"]
    try? p.run()
  }
}

@main
enum Main {
  static let bar = Bar()

  static func main() {
    let app = NSApplication.shared
    app.delegate = bar
    app.setActivationPolicy(.accessory)
    app.run()
  }
}
