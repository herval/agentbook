import AgentbookKit
import Foundation
import Security

/// The Mac's keychain, for the hubs and their keys. With a team's signature (make mac-release), the items are in the
/// data protection keychain, in a group the notification extension shares (SharedKeychainGroup in Info.plist). Signed
/// to run here alone (make mac), they're in the login keychain, which only this app reads.
struct MacKeychain: SecretStore {
    var service = "com.useagentbook.mac"
    var group: String? = (Bundle.main.object(forInfoDictionaryKey: "SharedKeychainGroup") as? String).flatMap { $0.isEmpty || $0.hasPrefix("$(") ? nil : $0 }

    private func query(_ key: String) -> [CFString: Any] {
        var q: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: key]
        if let group {
            q[kSecAttrAccessGroup] = group
            q[kSecUseDataProtectionKeychain] = true
            q[kSecAttrSynchronizable] = false
        }
        return q
    }

    func data(for key: String) -> Data? {
        var out: CFTypeRef?
        let q = query(key).merging([kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne]) { $1 }
        return SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }

    func set(_ data: Data?, for key: String) throws {
        guard let data else {
            let s = SecItemDelete(query(key) as CFDictionary)
            guard s == errSecSuccess || s == errSecItemNotFound else { throw Trouble("Couldn't change the keychain (\(s)).") }
            return
        }
        var attrs: [CFString: Any] = [kSecValueData: data]
        if group != nil { attrs[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly }
        var s = SecItemUpdate(query(key) as CFDictionary, attrs as CFDictionary)
        if s == errSecItemNotFound { s = SecItemAdd(query(key).merging(attrs) { $1 } as CFDictionary, nil) }
        guard s == errSecSuccess else { throw Trouble("Couldn't write to the keychain (\(s)).") }
    }
}

extension HubStore {
    /// The Mac's: its keychain, and keys in its Secure Enclave.
    static var mac: HubStore { HubStore(store: MacKeychain(), keys: EnclaveKeys()) }
}
