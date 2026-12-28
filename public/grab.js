// Loaded by the "Sectionals Scout" bookmark, in a TennisRecord tab the person opened in their own browser.
// It links that tab to the Scout tab: Scout asks for one TennisRecord page at a time, this tab loads it the way
// the browser normally would and hands it back. It doesn't touch TennisRecord's browser check: if that page
// comes back, Scout stops and asks the person to reload the tab.
(() => {
  const scout = new URL(document.currentScript.src).origin;
  const ALLOWED = /^\/adult\/(teamsearch|teamprofile|matchresults|playerstats)\.aspx(\?[^#]*)?$/;
  if (window.__sectionalsScout) return window.__sectionalsScout();
  const box = document.createElement("div");
  box.setAttribute("style", "position:fixed;z-index:2147483647;right:16px;top:16px;max-width:300px;padding:14px 16px;background:#1d5c52;color:#fff;font:14px/1.4 system-ui,sans-serif;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.35)");
  const say = (text, button) => {
    box.textContent = "";
    const b = document.createElement("b"); b.textContent = "Sectionals Scout"; box.append(b);
    const p = document.createElement("div"); p.textContent = text; box.append(p);
    if (button) box.append(button);
    if (!box.isConnected) document.body.append(box);
  };
  if (!/(^|\.)tennisrecord\.com$/.test(location.hostname)) { say("Open tennisrecord.com first, then click this bookmark there."); setTimeout(() => box.remove(), 6000); return; }

  let peer = null, linked = false, timer = null;
  const hello = () => { try { if (peer && !peer.closed) peer.postMessage({ scout: "hello" }, scout); } catch (e) {} };
  const connect = () => {
    linked = false; clearInterval(timer);
    let n = 0;
    if (!peer || peer.closed) peer = window.opener;
    say("Linking to your Scout tab…");
    hello();
    timer = setInterval(() => {
      if (linked) return clearInterval(timer);
      if (++n === 4 || !peer) {
        const btn = document.createElement("button");
        btn.textContent = "Open Sectionals Scout";
        btn.setAttribute("style", "margin-top:10px;padding:7px 12px;border:0;border-radius:7px;background:#c9d72f;color:#14312c;font:600 14px system-ui,sans-serif;cursor:pointer");
        btn.onclick = () => { peer = window.open(scout + "/", "sectionals-scout"); n = 5; say("Linking to your Scout tab…"); };
        say("No Scout tab is linked yet.", btn);
        if (!peer) n = 4;
      }
      hello();
    }, 500);
  };
  window.__sectionalsScout = connect;
  window.addEventListener("message", async (e) => {
    if (e.origin !== scout || !peer || e.source !== peer || !e.data) return;
    const d = e.data;
    if (d.scout === "linked") { linked = true; clearInterval(timer); say("Linked. Keep this tab open and go back to your Scout tab."); return; }
    if (d.scout !== "get") return;
    const reply = (x) => peer.postMessage(Object.assign({ scout: "page", id: d.id }, x), scout);
    peer.postMessage({ scout: "got", id: d.id }, scout);
    if (!ALLOWED.test(String(d.path))) return reply({ error: "That page isn't allowed." });
    try {
      const res = await fetch(d.path, d.form ? { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(d.form).toString() } : {});
      const html = await res.text();
      reply(res.ok ? { html } : { error: "TennisRecord answered " + res.status + ". Try again in a minute." });
    } catch (err) { reply({ error: "TennisRecord didn't answer. Try again in a minute." }); }
  });
  connect();
})();
