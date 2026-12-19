#!/usr/bin/env node
// On iPhone, the app chooses between a preview and a download before seeing
// the response headers. Check the links as well as what a browser saves.
// Run: node test/download-ui.ts
import fs from "node:fs";
import path from "node:path";
import { MP4 } from "./fake-apis.ts";
import { check, start, until } from "./harness-chrome.ts";

const t = await start("download-ui", 7930, 10);
const { cookie } = t;
const name = "Tour cut.mp4";
const content_base64 = MP4.toString("base64");
await t.req("POST", "/api/procs/box-1/post", { body: { title: "Tour" } });
await t.req("POST", "/api/procs/box-1/files", { body: { name, title: "Preview", content_base64 } });
const phone = await t.openTab(cookie, 390, 844);
await phone.go("#/threads/sess-a");
await phone.click(`a[data-file][data-name="${name}"]`);

// The fixture has an MP4 header but no playable tracks, so the fallback link appears too.
const save = '.viewer-h a[aria-label="Download"]';
const links = await until(() => phone.js(`(() => {
  const open = document.querySelector('.viewer-h a[aria-label="Open in a new tab"]');
  const save = document.querySelector('${save}');
  const fallback = document.querySelector('.viewer-none a');
  return open && save && fallback && {
    url: open.getAttribute('href'), inline: !open.hasAttribute('download'),
    downloads: [save, fallback].map(a => [a.getAttribute('href'), a.download, a.target])
  };
})()`));
check(links?.inline && /^\/api\/files\/[^?]+$/.test(links.url), "Open keeps the inline preview");
check(links?.downloads.every(([href, filename, target]) => href === links.url + "?download=1" && filename === name && !target), "both Download links request a native download under the original filename");
await phone.cdp("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: t.HOME });
await phone.click(save);
check(await until(async () => fs.readFileSync(path.join(t.HOME, name)).equals(MP4), 6000), "the saved file has the original name and bytes");
check(await phone.js(`location.hash === '#/threads/sess-a' && !!document.querySelector('${save}')`), "Download leaves the viewer open on the same thread");

// The group viewer has separate links for the current file, binary fallback and each version.
const group = await t.req("POST", "/api/groups", { cookie, body: { name: "Tour" } });
const files = `/api/groups/${group.id}/files`;
const original = Buffer.concat([MP4, Buffer.from("v1")]);
await t.req("POST", files, { cookie, body: { path: "clip.mp4", content_base64: original.toString("base64") } });
await t.req("POST", files, { cookie, body: { path: "clip.mp4", content_base64 } });
await phone.go(`#/groups/${group.id}/files/clip.mp4`);
const downloads = await until(() => phone.js(`document.querySelector('.gf-doc a') && document.querySelector('.vers a') &&
  [...document.querySelectorAll('[data-key="file"] a[href*="download=1"]')].map(a => a.hasAttribute('download'))`));
check(downloads?.length === 4 && downloads.every(Boolean), "group files and both versions use native downloads");
await phone.click('.vers a[aria-label="Download v1"]');
check(await until(async () => fs.readFileSync(path.join(t.HOME, "clip.mp4")).equals(original), 6000), "Download v1 saves the earlier file");
check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
await t.end();
