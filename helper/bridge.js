// Runs only on the Sectionals Scout site: passes its page requests to the helper and the answers back.
(() => {
  if (globalThis.__ssBridge) return;
  globalThis.__ssBridge = true;
  const send = (x) => window.postMessage(x, location.origin);
  const alive = () => { try { return !!chrome.runtime.id; } catch (e) { return false; } };
  const ready = () => send({ ssHelper: "ready", version: chrome.runtime.getManifest().version });
  window.addEventListener("message", async (e) => {
    const d = e.data;
    if (e.source !== window || !d || !alive()) return;
    if (d.ssHelper === "ping") return ready();
    if (d.ssHelper !== "get") return;
    send({ ssHelper: "got", id: d.id });
    let r;
    try { r = await chrome.runtime.sendMessage({ ss: "get", path: d.path, form: d.form || null }); }
    catch (err) { r = { error: "The Scout helper stopped. Reload this page and try again.", code: "link" }; }
    send(Object.assign({ ssHelper: "page", id: d.id }, r || { error: "The Scout helper didn't answer. Try again.", code: "link" }));
  });
  ready();
})();
