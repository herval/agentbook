import AppKit
import Sparkle

/// Updates, from GitHub Releases (Sparkle: an appcast signed with the release's EdDSA key, which make mac-release
/// puts in Info.plist). A build with no key (make mac) has none. The new app starts the agentbook it carries once no
/// agent is mid-turn (Runtime).
@MainActor
final class Updater {
    static let shared = Updater()
    private var controller: SPUStandardUpdaterController?
    var can: Bool { controller != nil }

    func start() {
        let key = Bundle.main.object(forInfoDictionaryKey: "SUPublicEDKey") as? String ?? ""
        guard !key.isEmpty, !key.hasPrefix("$(") else { return }
        controller = SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: nil, userDriverDelegate: nil)
    }

    func check() { controller?.checkForUpdates(nil) }
}
