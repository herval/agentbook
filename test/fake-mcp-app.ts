// A sandboxed MCP App shared by the Codex and Claude Code thread tests.
export const VIEW = `<!doctype html><html><body><h2>Forecast</h2><p id="weather"></p><script>
const send = (method, params = {}, id) => parent.postMessage({ jsonrpc: "2.0", method, params, id }, "*");
let city;
const request = (id) => send("tools/call", { name: "detail", arguments: { city: "Porto", day: id } }, id);
addEventListener("message", async ({data:m}) => {
  if (m.id === 1 && m.result) send("ui/notifications/initialized");
  if (m.method === "ui/notifications/tool-input") city = m.params.arguments.city;
  if (m.method === "ui/notifications/tool-result") {
    document.querySelector("#weather").textContent = city + " " + m.params.structuredContent.degrees + "°";
    if (city !== "Lisbon" || m.params.structuredContent.degrees !== 19) return;
    if (!m.params._meta) return send("tools/call", { name: "detail", arguments: {} }, 11);
    try { void top.document; return; } catch {}
    try { await fetch("https://invalid.invalid/"); return; } catch {}
    send("ui/notifications/size-changed", { height: 188 });
    send("tools/call", { name: "hidden", arguments: {} }, 2);
  }
  if (m.id === 2 && m.error) request(3);
  if (m.id === 3 && m.error) request(4);
  if (m.id === 4 && m.result?.content[0].text === "Rain in Porto.") send("ui/message", { content: [{ type: "text", text: "Pack a raincoat" }] }, 5);
  if (m.id === 11 && m.result?.isError) document.title = "Offline forecast";
});
send("ui/initialize", { protocolVersion:"2026-01-26", appCapabilities:{}, appInfo:{ name:"Forecast", version:"1" } }, 1);
</script></body></html>`;
