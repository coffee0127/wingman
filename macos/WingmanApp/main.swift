import Cocoa
import ServiceManagement

final class WingmanMenuBarApp: NSObject, NSApplicationDelegate {
  private var statusItem: NSStatusItem!
  private let preferencesTitle = "偏好設定"
  private let openFolderTitle = "打開設定資料夾"
  private let launchAtLoginTitle = "登入時啟動"
  private let quitTitle = "結束 Wingman"
  private var launchAtLoginMenuItem: NSMenuItem?
  private var hasStoppedWingman = false

  func applicationDidFinishLaunching(_ notification: Notification) {
    setupMenu()
    // Always restart to avoid reusing a stale daemon spawned by an older app build.
    let result = runWingman(["restart"])
    if result.exitCode != 0 {
      showAlert(message: "啟動失敗: \(result.output)")
    }
  }

  func applicationWillTerminate(_ notification: Notification) {
    stopWingmanIfNeeded()
  }

  private func setupMenu() {
    statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    if let button = statusItem.button {
      button.image = makeMenuBarIcon()
      button.toolTip = "Wingman"
    }

    let menu = NSMenu()

    let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0"
    let versionItem = NSMenuItem(title: "Wingman v\(version)", action: nil, keyEquivalent: "")
    versionItem.isEnabled = false
    menu.addItem(versionItem)
    menu.addItem(NSMenuItem.separator())

    let preferencesItem = NSMenuItem(
      title: preferencesTitle,
      action: #selector(openPreferences),
      keyEquivalent: ","
    )
    preferencesItem.target = self
    menu.addItem(preferencesItem)

    let openFolderItem = NSMenuItem(
      title: openFolderTitle,
      action: #selector(openRuntimeFolder),
      keyEquivalent: ""
    )
    openFolderItem.target = self
    menu.addItem(openFolderItem)

    let loginItem = NSMenuItem(
      title: launchAtLoginTitle,
      action: #selector(toggleLaunchAtLogin),
      keyEquivalent: ""
    )
    loginItem.target = self
    menu.addItem(loginItem)
    launchAtLoginMenuItem = loginItem
    refreshLoginItemState()

    menu.addItem(NSMenuItem.separator())
    let quitItem = NSMenuItem(title: quitTitle, action: #selector(quitApp), keyEquivalent: "q")
    quitItem.target = self
    menu.addItem(quitItem)

    statusItem.menu = menu
  }

  /**
   * Menu bar icon: light omega (ω) stroke with cyan endpoint dots
   * emphasizing point-to-point routing. Colored (non-template) image.
   * Same design as macos/WingmanAppIconBuilder/render-icon.swift — keep them in sync.
   */
  private func makeMenuBarIcon() -> NSImage {
    let image = NSImage(size: NSSize(width: 18, height: 18), flipped: false) { _ in
      let path = NSBezierPath()
      path.lineWidth = 2.0
      path.lineCapStyle = .round
      path.lineJoinStyle = .round
      path.move(to: NSPoint(x: 4.0, y: 11.4))
      path.curve(
        to: NSPoint(x: 6.4, y: 4.7),
        controlPoint1: NSPoint(x: 4.0, y: 7.6),
        controlPoint2: NSPoint(x: 4.9, y: 4.7)
      )
      path.curve(
        to: NSPoint(x: 9, y: 9.3),
        controlPoint1: NSPoint(x: 7.7, y: 4.7),
        controlPoint2: NSPoint(x: 9, y: 7.0)
      )
      path.curve(
        to: NSPoint(x: 11.6, y: 4.7),
        controlPoint1: NSPoint(x: 9, y: 7.0),
        controlPoint2: NSPoint(x: 10.3, y: 4.7)
      )
      path.curve(
        to: NSPoint(x: 14.0, y: 11.4),
        controlPoint1: NSPoint(x: 13.1, y: 4.7),
        controlPoint2: NSPoint(x: 14.0, y: 7.6)
      )
      NSColor(calibratedRed: 0.51, green: 0.784, blue: 0.941, alpha: 1).setStroke()
      path.stroke()

      NSColor(calibratedRed: 0.941, green: 0.867, blue: 0.639, alpha: 1).setFill()
      let dotRadius: CGFloat = 2.1
      for center in [NSPoint(x: 4.0, y: 11.4), NSPoint(x: 14.0, y: 11.4)] {
        let dotRect = NSRect(
          x: center.x - dotRadius, y: center.y - dotRadius,
          width: dotRadius * 2, height: dotRadius * 2
        )
        NSBezierPath(ovalIn: dotRect).fill()
      }
      return true
    }
    image.isTemplate = false
    return image
  }

  @objc private func openPreferences() {
    let runtimePath = NSString(string: "~/.wingman").expandingTildeInPath
    let settingsPath = runtimePath + "/settings.json"
    try? FileManager.default.createDirectory(atPath: runtimePath, withIntermediateDirectories: true)
    if !FileManager.default.fileExists(atPath: settingsPath),
      let bundledDefaults = Bundle.main.path(forResource: "default-settings", ofType: "json")
    {
      try? FileManager.default.copyItem(atPath: bundledDefaults, toPath: settingsPath)
    }
    NSWorkspace.shared.open(URL(fileURLWithPath: settingsPath))
  }

  @objc private func openRuntimeFolder() {
    let runtimePath = NSString(string: "~/.wingman").expandingTildeInPath
    try? FileManager.default.createDirectory(atPath: runtimePath, withIntermediateDirectories: true)
    NSWorkspace.shared.open(URL(fileURLWithPath: runtimePath))
  }

  @objc private func toggleLaunchAtLogin() {
    guard #available(macOS 13.0, *) else {
      showAlert(message: "此功能需要 macOS 13+。")
      return
    }

    do {
      let service = SMAppService.mainApp
      switch service.status {
      case .enabled:
        try service.unregister()
      default:
        try service.register()
      }
      refreshLoginItemState()
    } catch {
      showAlert(message: "設定登入啟動失敗：\(error.localizedDescription)")
    }
  }

  private func refreshLoginItemState() {
    guard let item = launchAtLoginMenuItem else { return }
    guard #available(macOS 13.0, *) else {
      item.state = .off
      item.isEnabled = false
      return
    }
    item.isEnabled = true
    item.state = SMAppService.mainApp.status == .enabled ? .on : .off
  }

  @objc private func quitApp() {
    stopWingmanIfNeeded()
    NSApp.terminate(nil)
  }

  private func bundledWingmanPath() -> String? {
    Bundle.main.path(forResource: "wingman", ofType: nil)
  }

  private func bundledCopilotPath() -> String? {
    guard let resourcePath = Bundle.main.resourcePath else {
      return nil
    }
    let candidate = resourcePath + "/copilot-runtime/copilot"
    if FileManager.default.fileExists(atPath: candidate) {
      return candidate
    }
    return nil
  }

  private func findCopilotInPath(_ pathValue: String) -> String? {
    for dir in pathValue.split(separator: ":") {
      let candidate = "\(dir)/copilot"
      if FileManager.default.isExecutableFile(atPath: candidate) {
        return candidate
      }
    }
    return nil
  }

  private func detectCopilotPath() -> String? {
    let commonPaths = [
      "/opt/homebrew/bin/copilot",
      "/usr/local/bin/copilot",
      "/usr/bin/copilot",
      "\(NSString(string: "~/.volta/bin/copilot").expandingTildeInPath)",
      "\(NSString(string: "~/.npm-global/bin/copilot").expandingTildeInPath)",
    ]
    for candidate in commonPaths where FileManager.default.isExecutableFile(atPath: candidate) {
      return candidate
    }

    let nvmBase = NSString(string: "~/.nvm/versions/node").expandingTildeInPath
    if let versions = try? FileManager.default.contentsOfDirectory(atPath: nvmBase) {
      for version in versions.sorted(by: >) {
        let candidate = "\(nvmBase)/\(version)/bin/copilot"
        if FileManager.default.isExecutableFile(atPath: candidate) {
          return candidate
        }
      }
    }

    let pathValue = [
      ProcessInfo.processInfo.environment["PATH"] ?? "",
      "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
      "\(NSString(string: "~/.nvm/versions/node/current/bin").expandingTildeInPath)",
      "\(NSString(string: "~/.volta/bin").expandingTildeInPath)",
    ]
      .filter { !$0.isEmpty }
      .joined(separator: ":")
    return findCopilotInPath(pathValue)
  }

  @discardableResult
  private func runWingman(_ args: [String]) -> (exitCode: Int32, output: String) {
    guard let executablePath = bundledWingmanPath() else {
      return (1, "Bundled wingman binary not found.")
    }

    let process = Process()
    process.executableURL = URL(fileURLWithPath: executablePath)
    process.arguments = args

    var env = ProcessInfo.processInfo.environment
    if env["WINGMAN_COPILOT_PATH_FALLBACK"] == nil {
      if let bundled = bundledCopilotPath() {
        env["WINGMAN_COPILOT_PATH_FALLBACK"] = bundled
      } else if let detected = detectCopilotPath() {
        env["WINGMAN_COPILOT_PATH_FALLBACK"] = detected
      }
    }
    if let pathValue = env["PATH"] {
      env["PATH"] = pathValue + ":/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    } else {
      env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    }
    process.environment = env

    let outputPipe = Pipe()
    process.standardOutput = outputPipe
    process.standardError = outputPipe

    do {
      try process.run()
      process.waitUntilExit()
      let data = outputPipe.fileHandleForReading.readDataToEndOfFile()
      let output = String(data: data, encoding: .utf8) ?? ""
      return (process.terminationStatus, output)
    } catch {
      return (1, error.localizedDescription)
    }
  }

  private func showAlert(message: String) {
    let alert = NSAlert()
    alert.messageText = "Wingman"
    alert.informativeText = message
    alert.alertStyle = .warning
    alert.runModal()
  }

  private func stopWingmanIfNeeded() {
    if hasStoppedWingman {
      return
    }
    hasStoppedWingman = true
    _ = runWingman(["stop"])
  }
}

@main
enum WingmanAppMain {
  static func main() {
    let app = NSApplication.shared
    let delegate = WingmanMenuBarApp()
    app.delegate = delegate
    app.setActivationPolicy(.accessory)
    app.run()
  }
}
