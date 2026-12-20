// What keeps code agentbook frames (an app, a canvas's screens, a widget, a doc's figure) from sending anything out.
// Its CSP (artifactCsp in ./api/artifacts.ts, WIDGET_CSP in ./live-block.ts) stops fetches, pictures, forms and
// frames, but no CSP covers WebRTC, and a `<link rel="preconnect">` and the frame going to a server on your own
// computer get past too. Each can carry what's typed in it to whoever wrote it. So two more:
//
// - ONLY_HERE, a header on every file it's served: connect to where this came from and nowhere else. Chrome has it
//   since 152 and holds it for frames inside the frame too (srcdoc, javascript:). Safari and Firefox don't know it.
// - NO_RTC_JS, before its own first script: WebRTC taken away. It's all Safari and Firefox have, and code that means to
//   gets round it: a frame it makes with `srcdoc` has a WebRTC of its own. So there, agentbook's page asks before it
//   opens what someone else made (web/lib/open-theirs.ts).
//
// test/frame-out.ts tries the ways out in Chrome.

export const ONLY_HERE = { "connection-allowlist": "(response-origin)" };

// It goes on one line in a page, so it has no comments and each statement ends itself.
export const NO_RTC_JS = `for (const k of ["RTCPeerConnection", "webkitRTCPeerConnection"]) try { Object.defineProperty(window, k, { value: undefined, writable: false, configurable: false }); } catch {}`;

// A file that's a document of its own without being HTML (an SVG, an XML) and so has no NO_RTC_JS: shown in a frame, it
// runs nothing. As a picture it's as it was: a picture runs no scripts.
export const isOtherDocument = (type: string): boolean => /^(image\/svg\+xml|application\/xml|text\/xml)/.test(type);
export const STILL_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";
