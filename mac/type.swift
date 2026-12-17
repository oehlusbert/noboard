// Types text into whatever app is in front, as if it came from a keyboard. Text comes on standard input.
// macOS only lets a program do this after you allow it once: System Settings > Privacy & Security > Accessibility.
import Cocoa

let check = CommandLine.arguments.contains("--check")
let prompt = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: !check] as CFDictionary
guard AXIsProcessTrustedWithOptions(prompt) else {
    FileHandle.standardError.write("not allowed\n".data(using: .utf8)!)
    exit(2)
}
if check { exit(0) }
// --front: which app is in front, as "number name". The page asks this so that a later click on Accept still types into that app.
if CommandLine.arguments.contains("--front") {
    guard let app = NSWorkspace.shared.frontmostApplication else { exit(4) }
    print(app.processIdentifier, app.localizedName ?? "")
    exit(0)
}

let text = String(data: FileHandle.standardInput.readDataToEndOfFile(), encoding: .utf8) ?? ""
// Letters, digits, spaces and plain punctuation only: no Return, no Tab, no control keys.
// A wrong reading must never be able to send a message or run a command.
let safe = text.unicodeScalars.filter { $0.value >= 32 && $0.value != 127 && !CharacterSet.controlCharacters.contains($0) }
// --pid <number> sends to one app instead of the front one.
let args = CommandLine.arguments, at = args.firstIndex(of: "--pid")
let target = at.flatMap { $0 + 1 < args.count ? pid_t(args[$0 + 1]) : nil }
if let pid = target, NSRunningApplication(processIdentifier: pid) == nil { exit(4) }
let source = CGEventSource(stateID: .combinedSessionState)
for scalar in safe.prefix(500) {
    let units = Array(String(scalar).utf16)
    for down in [true, false] {
        guard let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down) else { exit(3) }
        event.flags = []                                  // a held Command or Control must not turn letters into shortcuts
        event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
        if let pid = target { event.postToPid(pid) } else { event.post(tap: .cghidEventTap) }
    }
    usleep(3000)
}
