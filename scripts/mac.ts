#!/usr/bin/env node
// agentbook for Mac (mac/, docs/mac.md): the app, with the agentbook it carries (scripts/mac-runtime.ts) in it.
//
//   node scripts/mac.ts [--open]       make mac: dist/mac/agentbook.app, signed to run on this Mac alone (no team:
//                                      no notifications from Apple, which the menu makes up for)
//   node scripts/mac.ts --release      make mac-release: signed with the team's Developer ID, notarized and stapled,
//                                      in dist/mac/release: agentbook-<version>.dmg to install, agentbook-<version>.zip
//                                      for Sparkle, and appcast.xml. --publish uploads them to the GitHub release
//                                      v<version>, where the app looks for updates.
//
// AGENTBOOK_KIT: the iPhone app's AgentbookKit (~/dev/agentbook-ios/Packages/AgentbookKit unless said). For
// --release: AGENTBOOK_MAC_PROFILE and AGENTBOOK_MAC_EXTENSION_PROFILE, the provisioning profiles' names (Developer
// ID, with Push); AGENTBOOK_SPARKLE_KEY, the public half of the EdDSA key Sparkle's generate_keys keeps in the
// Keychain; and for notarizing, an App Store Connect API key: AGENTBOOK_NOTARY_KEY (the .p8's text),
// AGENTBOOK_NOTARY_KEY_ID and AGENTBOOK_NOTARY_ISSUER, as `agentbook-cli vault run` puts them in.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAC = path.join(ROOT, "mac");
const DIST = path.join(ROOT, "dist", "mac");
const args = process.argv.slice(2);
const release = args.includes("--release");
const KIT = path.resolve(process.env.AGENTBOOK_KIT || path.join(os.homedir(), "dev", "agentbook-ios", "Packages", "AgentbookKit"));
const TEAM = "N57JK357GW";

const run = (cmd: string, a: string[], env: NodeJS.ProcessEnv = {}) => execFileSync(cmd, a, { cwd: ROOT, stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, ...env } });
const out = (cmd: string, a: string[]) => execFileSync(cmd, a, { cwd: ROOT, encoding: "utf8" }).trim();
const fail = (why: string): never => {
  console.error(why);
  process.exit(1);
};

if (process.platform !== "darwin" || process.arch !== "arm64") fail("agentbook for Mac builds on a Mac with Apple silicon (iroh has no Intel build).");
if (!fs.existsSync(path.join(KIT, "Package.swift"))) fail(`No AgentbookKit at ${KIT}: set AGENTBOOK_KIT to agentbook-ios's Packages/AgentbookKit.`);
for (const tool of ["xcodegen", "xcodebuild"]) {
  try {
    out("which", [tool]);
  } catch {
    fail(`${tool} isn't installed${tool === "xcodegen" ? " (brew install xcodegen)" : " (Xcode)"}.`);
  }
}
if (release && out("git", ["status", "--porcelain"])) fail("make mac-release builds only what's committed: commit or set aside the changes first.");
const need = (k: string) => process.env[k] || fail(`make mac-release needs ${k}: see scripts/mac.ts.`);

const version = JSON.parse(fs.readFileSync(path.join(ROOT, "plugin", ".claude-plugin", "plugin.json"), "utf8")).version as string;
// Sparkle goes by the build number, which only grows: the commits on main so far.
const build = out("git", ["rev-list", "--count", "HEAD"]);
const config = release ? "Release" : "Debug";
const env = {
  AGENTBOOK_KIT: KIT,
  AGENTBOOK_VERSION: version,
  AGENTBOOK_BUILD: build,
  AGENTBOOK_SPARKLE_KEY: release ? need("AGENTBOOK_SPARKLE_KEY") : "",
  AGENTBOOK_MAC_PROFILE: release ? need("AGENTBOOK_MAC_PROFILE") : "",
  AGENTBOOK_MAC_EXTENSION_PROFILE: release ? need("AGENTBOOK_MAC_EXTENSION_PROFILE") : "",
};

// 1. What it carries.
run(process.execPath, [path.join(ROOT, "scripts", "mac-runtime.ts")]);
const runtime = path.join(DIST, "runtime");

// 2. The app.
run("xcodegen", ["generate", "--spec", path.join(MAC, "project.yml"), "--quiet"], env);
const derived = path.join(DIST, "DerivedData");
run("xcodebuild", ["-project", path.join(MAC, "agentbook.xcodeproj"), "-scheme", "agentbook", "-configuration", config, "-derivedDataPath", derived, "-destination", "platform=macOS,arch=arm64", "-quiet", "build"], env);
const built = path.join(derived, "Build", "Products", config, "agentbook.app");
const app = path.join(DIST, "agentbook.app");
fs.rmSync(app, { recursive: true, force: true });
run("ditto", [built, app]);
run("ditto", [runtime, path.join(app, "Contents", "Resources", "runtime")]);

// 3. Signed again from the inside out: what it carries, then the app around it.
const identity = release ? `Developer ID Application: (${TEAM})` : "-";
const sign = (file: string, entitlements?: string) => run("codesign", ["--force", ...(release ? ["--timestamp", "--options", "runtime"] : []), "--sign", release ? out("sh", ["-c", `security find-identity -v -p codesigning | awk -F'"' '/Developer ID Application:.*\\(${TEAM}\\)/ {print $2; exit}'`]) || fail(`No Developer ID Application certificate for team ${TEAM} in the Keychain.`) : identity, ...(entitlements ? ["--entitlements", entitlements] : []), file]);
const carried = path.join(app, "Contents", "Resources", "runtime");
sign(path.join(carried, "node", "bin", "node"), path.join(MAC, "node.entitlements"));
for (const f of out("find", [carried, "-name", "*.node", "-type", "f"]).split("\n").filter(Boolean)) sign(f);
// The app's own entitlements, as Xcode resolved them for this build.
const ents = path.join(DIST, "agentbook.entitlements");
fs.writeFileSync(ents, out("codesign", ["-d", "--entitlements", "-", "--xml", built]) || "<plist version=\"1.0\"><dict/></plist>");
sign(app, ents);
run("codesign", ["--verify", "--strict", "--deep", app]);

if (!release) {
  console.log(`${path.relative(process.cwd(), app)}: agentbook ${version} (${build}), signed for this Mac.`);
  if (args.includes("--open")) run("open", [app]);
  process.exit(0);
}

// 4. Notarized, stapled, and packed.
const rel = path.join(DIST, "release");
fs.rmSync(rel, { recursive: true, force: true });
fs.mkdirSync(rel, { recursive: true });
const keyFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-notary-")), "key.p8");
fs.writeFileSync(keyFile, need("AGENTBOOK_NOTARY_KEY"), { mode: 0o600 });
const notarize = (file: string) => run("xcrun", ["notarytool", "submit", file, "--key", keyFile, "--key-id", need("AGENTBOOK_NOTARY_KEY_ID"), "--issuer", need("AGENTBOOK_NOTARY_ISSUER"), "--wait"]);
try {
  const forNotary = path.join(rel, "notarize.zip");
  run("ditto", ["-c", "-k", "--keepParent", app, forNotary]);
  notarize(forNotary);
  fs.rmSync(forNotary);
  run("xcrun", ["stapler", "staple", app]);
  const zip = path.join(rel, `agentbook-${version}-${build}.zip`);
  run("ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", app, zip]);
  const stage = path.join(rel, "dmg");
  fs.mkdirSync(stage);
  run("ditto", [app, path.join(stage, "agentbook.app")]);
  fs.symlinkSync("/Applications", path.join(stage, "Applications"));
  const dmg = path.join(rel, `agentbook-${version}.dmg`);
  run("hdiutil", ["create", "-volname", "agentbook", "-srcfolder", stage, "-format", "UDZO", "-ov", dmg]);
  fs.rmSync(stage, { recursive: true });
  sign(dmg);
  notarize(dmg);
  run("xcrun", ["stapler", "staple", dmg]);
} finally {
  fs.rmSync(path.dirname(keyFile), { recursive: true, force: true });
}

// 5. The appcast, signed with the EdDSA key in the Keychain (Sparkle's generate_keys made it).
const appcast = out("find", [path.join(derived, "SourcePackages", "artifacts"), "-name", "generate_appcast", "-type", "f"]).split("\n")[0] || fail("Sparkle's generate_appcast isn't in the build's packages.");
const tag = `v${version}`;
run(appcast, ["--download-url-prefix", `https://github.com/herval/agentbook/releases/download/${tag}/`, "--maximum-deltas", "0", "-o", path.join(rel, "appcast.xml"), rel]);
console.log(`${path.relative(process.cwd(), rel)}: agentbook ${version} (${build}), notarized.`);
if (args.includes("--publish")) run("gh", ["release", "upload", tag, "--clobber", ...fs.readdirSync(rel).filter((f) => /\.(dmg|zip|xml)$/.test(f)).map((f) => path.join(rel, f))]);
