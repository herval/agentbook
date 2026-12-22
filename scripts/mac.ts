#!/usr/bin/env node
// agentbook for Mac (mac/, docs/mac.md): the app, with the agentbook it carries (scripts/mac-runtime.ts) in it.
//
//   node scripts/mac.ts [--open]       make mac: dist/mac/agentbook.app, signed to run on this Mac alone (no team:
//                                      no notifications from Apple, which the menu makes up for)
//   node scripts/mac.ts --release      make mac-release: signed with the team's Developer ID, notarized and stapled,
//                                      in dist/mac/release: agentbook-<version>.dmg to install,
//                                      agentbook-<version>-<build>.zip for Sparkle, and appcast.xml. --publish uploads
//                                      them to the GitHub release v<version>, where the app looks for updates.
//
// AGENTBOOK_KIT: the iPhone app's AgentbookKit (~/dev/agentbook-ios/Packages/AgentbookKit unless said). For
// --release: AGENTBOOK_MAC_PROFILE and AGENTBOOK_MAC_EXTENSION_PROFILE, the provisioning profiles' names (Developer
// ID, with Push); AGENTBOOK_SPARKLE_KEY, the public half of the EdDSA key Sparkle's generate_keys keeps in the
// Keychain; and for notarizing, an App Store Connect API key: APPLE_NOTARY_KEY (the .p8's text), APPLE_NOTARY_KEY_ID
// and APPLE_NOTARY_ISSUER, as `agentbook-cli vault run` puts them in (the Vault takes no name that starts with
// AGENTBOOK_).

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
// The .p8 with its line breaks back: a box of one line (the Vault's) takes them out, and notarytool can't read it so.
const p8 = (text: string) => {
  const body = /-----BEGIN PRIVATE KEY-----([\s\S]+?)-----END PRIVATE KEY-----/.exec(text)?.[1].replace(/\s+/g, "") || fail("APPLE_NOTARY_KEY isn't the text of a .p8 file, BEGIN and END lines included.");
  return `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
};
// Asked for before the build, which takes minutes.
const notary = release ? { key: p8(need("APPLE_NOTARY_KEY")), id: need("APPLE_NOTARY_KEY_ID"), issuer: need("APPLE_NOTARY_ISSUER") } : null;
const identity = release ? out("sh", ["-c", `security find-identity -v -p codesigning | awk -F'"' '/Developer ID Application:.*\\(${TEAM}\\)/ {print $2; exit}'`]) || fail(`No Developer ID Application certificate for team ${TEAM} in the Keychain.`) : "-";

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
const sign = (file: string, ...more: string[]) => run("codesign", ["--force", ...(release ? ["--timestamp", "--options", "runtime"] : []), "--sign", identity, ...more, file]);
// A bundle's entitlements, as Xcode resolved them for this build. Xcode adds get-task-allow to what it builds without
// archiving, for a debugger, and Apple notarizes nothing that has it.
const entitlements = (bundle: string, name: string) => {
  const file = path.join(DIST, `${name}.entitlements`);
  const xml = out("codesign", ["-d", "--entitlements", "-", "--xml", bundle]) || "<plist version=\"1.0\"><dict/></plist>";
  fs.writeFileSync(file, release ? xml.replace(/<key>com\.apple\.security\.get-task-allow<\/key>\s*<(?:true|false)\/>/, "") : xml);
  return file;
};
const carried = path.join(app, "Contents", "Resources", "runtime");
sign(path.join(carried, "node", "bin", "node"), "--entitlements", path.join(MAC, "node.entitlements"));
for (const f of out("find", [carried, "-name", "*.node", "-type", "f"]).split("\n").filter(Boolean)) sign(f);
if (release) {
  // Sparkle's helpers come signed by no one, and Xcode signs only the framework around them, with no timestamp. In the
  // order Sparkle gives (sparkle-project.org/documentation/sandboxing, Code Signing).
  const sparkle = path.join(app, "Contents", "Frameworks", "Sparkle.framework");
  const inside = fs.realpathSync(path.join(sparkle, "Versions", "Current"));
  sign(path.join(inside, "XPCServices", "Installer.xpc"));
  sign(path.join(inside, "XPCServices", "Downloader.xpc"), "--preserve-metadata=entitlements");
  sign(path.join(inside, "Autoupdate"));
  sign(path.join(inside, "Updater.app"));
  sign(sparkle);
  const extension = path.join("Contents", "PlugIns", "NotificationService.appex");
  sign(path.join(app, extension), "--entitlements", entitlements(path.join(built, extension), "NotificationService"));
}
sign(app, "--entitlements", entitlements(built, "agentbook"));
run("codesign", ["--verify", "--strict", "--deep", app]);

if (!notary) {
  console.log(`${path.relative(process.cwd(), app)}: agentbook ${version} (${build}), signed for this Mac.`);
  if (args.includes("--open")) run("open", [app]);
  process.exit(0);
}

// 4. Notarized, stapled, and packed.
const rel = path.join(DIST, "release");
fs.rmSync(rel, { recursive: true, force: true });
fs.mkdirSync(rel, { recursive: true });
const tag = `v${version}`;
const keyFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-notary-")), "key.p8");
process.on("exit", () => fs.rmSync(path.dirname(keyFile), { recursive: true, force: true }));
fs.writeFileSync(keyFile, notary.key, { mode: 0o600 });
const notarytool = (...a: string[]) => out("xcrun", ["notarytool", ...a, "--key", keyFile, "--key-id", notary.id, "--issuer", notary.issuer]);
const notarize = (file: string) => {
  console.log(`Waiting for Apple to notarize ${path.basename(file)}`);
  const r = JSON.parse(notarytool("submit", file, "--wait", "--output-format", "json")) as { id: string; status: string };
  if (r.status === "Accepted") return;
  // Which file Apple refused, and why.
  console.error(notarytool("log", r.id));
  fail(`Apple didn't notarize ${path.basename(file)}: ${r.status}.`);
};
const forNotary = path.join(rel, "notarize.zip");
run("ditto", ["-c", "-k", "--keepParent", app, forNotary]);
notarize(forNotary);
fs.rmSync(forNotary);
run("xcrun", ["stapler", "staple", app]);
run("ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", app, path.join(rel, `agentbook-${version}-${build}.zip`)]);

// 5. The appcast, signed with the EdDSA key in the Keychain (Sparkle's generate_keys made it). Before the DMG is there:
// generate_appcast takes every archive in the folder, and refuses two of one version.
const appcast = out("find", [path.join(derived, "SourcePackages", "artifacts"), "-name", "generate_appcast", "-type", "f"]).split("\n")[0] || fail("Sparkle's generate_appcast isn't in the build's packages.");
run(appcast, ["--download-url-prefix", `https://github.com/herval/agentbook/releases/download/${tag}/`, "--maximum-deltas", "0", "-o", path.join(rel, "appcast.xml"), rel]);
// It only warns when the app's public key isn't the Keychain key's, and no installed app takes an unsigned update.
if (!fs.readFileSync(path.join(rel, "appcast.xml"), "utf8").includes("sparkle:edSignature=")) fail("The update isn't signed: AGENTBOOK_SPARKLE_KEY isn't the public half of the key in the Keychain (generate_keys -p prints it).");

// 6. The DMG, to install from.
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
console.log(`${path.relative(process.cwd(), rel)}: agentbook ${version} (${build}), notarized.`);
if (args.includes("--publish")) run("gh", ["release", "upload", tag, "--clobber", ...fs.readdirSync(rel).filter((f) => /\.(dmg|zip|xml)$/.test(f)).map((f) => path.join(rel, f))]);
