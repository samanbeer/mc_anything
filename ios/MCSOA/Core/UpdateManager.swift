import CryptoKit
import Foundation
import UIKit

struct UpdateManifest: Codable {
    let coreVersion: String
    let coreUrl: String
    let coreSha256: String?
    let coreChangelog: String?

    let ipaVersion: String?
    let ipaBuildNumber: Int?
    let ipaUrl: String?
    let ipaSha256: String?
    let tipaUrl: String?
    let ipaChangelog: String?
}

struct CoreVersionFile: Codable {
    let coreVersion: String
}

@MainActor
final class UpdateManager: ObservableObject {
    static let manifestURL = URL(string: "https://github.com/samanbeer/MCSOA/releases/download/core-latest/update-manifest.json")!

    @Published var statusMessage: String = "Checking MCSOA Core..."
    @Published var progress: Double = 0
    @Published var isBusy: Bool = false
    @Published var pendingCoreUpdate: UpdateManifest?
    @Published var pendingAppUpdate: UpdateManifest?
    @Published var lastError: String?

    let mcsoaRootURL: URL

    init() {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        self.mcsoaRootURL = docs.appendingPathComponent("mcsoa", isDirectory: true)
        try? FileManager.default.createDirectory(at: mcsoaRootURL, withIntermediateDirectories: true)
        try? FileManager.default.createDirectory(at: mcsoaRootURL.appendingPathComponent("data", isDirectory: true), withIntermediateDirectories: true)
    }

    var backendEntryURL: URL {
        mcsoaRootURL.appendingPathComponent("backend/dist/index.js")
    }

    var isCoreInstalled: Bool {
        FileManager.default.fileExists(atPath: backendEntryURL.path)
    }

    func installedCoreVersion() -> String? {
        let verFile = mcsoaRootURL.appendingPathComponent("version.json")
        guard let data = try? Data(contentsOf: verFile),
              let parsed = try? JSONDecoder().decode(CoreVersionFile.self, from: data) else {
            return nil
        }
        return parsed.coreVersion
    }

    func installedAppBuildNumber() -> Int {
        Int(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1") ?? 1
    }

    func installedAppVersion() -> String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.1.0-beta"
    }

    /// Checks GitHub Releases `core-latest/update-manifest.json`.
    /// On first launch, automatically downloads and extracts `mcsoa-core.tar.gz`.
    func checkAndSyncCoreIfNeeded(runningServersCount: Int) async -> Bool {
        lastError = nil
        do {
            let bust = URL(string: "\(Self.manifestURL.absoluteString)?t=\(Int(Date().timeIntervalSince1970))") ?? Self.manifestURL
            var req = URLRequest(url: bust)
            req.cachePolicy = .reloadIgnoringLocalCacheData
            req.setValue("no-cache, no-store", forHTTPHeaderField: "Cache-Control")
            req.timeoutInterval = 20

            let (data, response) = try await URLSession.shared.data(for: req)
            guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
                throw NSError(domain: "MCSOAUpdate", code: 1, userInfo: [NSLocalizedDescriptionKey: "Failed to fetch update manifest"])
            }

            let manifest = try JSONDecoder().decode(UpdateManifest.self, from: data)

            // Layer B: Check native .ipa / .tipa update
            if let remoteBuild = manifest.ipaBuildNumber, remoteBuild > installedAppBuildNumber() {
                self.pendingAppUpdate = manifest
            } else if let remoteVer = manifest.ipaVersion, !remoteVer.isEmpty, remoteVer != installedAppVersion() {
                self.pendingAppUpdate = manifest
            }

            // Layer A: Check Core OTA update
            let localCore = installedCoreVersion()
            if !isCoreInstalled {
                try await downloadAndInstallCore(manifest: manifest)
                return true
            }

            if localCore != manifest.coreVersion {
                if runningServersCount == 0 {
                    // Offer What's New banner (user can tap Apply Update, or auto-apply cleanly)
                    self.pendingCoreUpdate = manifest
                } else {
                    // Never kick active players mid-game
                    self.pendingCoreUpdate = manifest
                    self.statusMessage = "Update \(manifest.coreVersion) ready (waiting for servers to stop)"
                }
            }
            return false
        } catch {
            self.lastError = error.localizedDescription
            return false
        }
    }

    func downloadAndInstallCore(manifest: UpdateManifest) async throws {
        guard let url = URL(string: manifest.coreUrl) else {
            throw NSError(domain: "MCSOAUpdate", code: 2, userInfo: [NSLocalizedDescriptionKey: "Invalid coreUrl in manifest"])
        }

        isBusy = true
        defer { isBusy = false }

        statusMessage = "Downloading MCSOA Core \(manifest.coreVersion)..."
        progress = 0.2

        let (tmpURL, response) = try await URLSession.shared.download(from: url)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            throw NSError(domain: "MCSOAUpdate", code: 3, userInfo: [NSLocalizedDescriptionKey: "Core bundle download failed"])
        }

        progress = 0.6
        statusMessage = "Verifying SHA-256 checksum..."
        if let expected = manifest.coreSha256?.lowercased(), !expected.isEmpty {
            let fileData = try Data(contentsOf: tmpURL)
            let digest = SHA256.hash(data: fileData)
            let actual = digest.map { String(format: "%02x", $0) }.joined()
            guard actual == expected else {
                throw NSError(domain: "MCSOAUpdate", code: 4, userInfo: [NSLocalizedDescriptionKey: "SHA-256 mismatch for mcsoa-core.tar.gz"])
            }
        }

        progress = 0.8
        statusMessage = "Extracting MCSOA Core (preserving data/)..."
        try TarGzExtractor.extract(archiveURL: tmpURL, to: mcsoaRootURL, preservePrefixes: ["data/", "./data/"])
        try? FileManager.default.removeItem(at: tmpURL)

        pendingCoreUpdate = nil
        progress = 1.0
        statusMessage = "MCSOA Core \(manifest.coreVersion) ready"
    }

    /// Triggers 1-tap TrollStore in-place upgrade via `apple-magnifier://install?url=...`
    func openTrollStoreUpdate() {
        guard let tipaUrl = pendingAppUpdate?.tipaUrl ?? pendingAppUpdate?.ipaUrl,
              let encoded = tipaUrl.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
              let url = URL(string: "apple-magnifier://install?url=\(encoded)") else {
            return
        }
        UIApplication.shared.open(url)
    }
}
