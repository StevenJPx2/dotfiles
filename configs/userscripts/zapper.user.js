// ==UserScript==
// @name         Zapper
// @namespace    https://stjhn.xyz/userscripts
// @version      0.1.3
// @description  Pick an element, or every element like it, then hide, restyle or edit it on this page, this site or everywhere.
// @match        *://*/*
// @run-at       document-start
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// ==/UserScript==

(() => {
  "use strict";

  const KEY = "rules";
  const HOTKEY = (e) => e.altKey && e.shiftKey && e.code === "KeyZ";
  const PANEL_HOTKEY = (e) => e.altKey && e.shiftKey && e.code === "KeyR";
  const MAX_BOXES = 300;

  // ---------- rules ----------

  const load = () => {
    const v = GM_getValue(KEY, []);
    return Array.isArray(v) ? v : [];
  };
  const save = (rules) => GM_setValue(KEY, rules);
  const uid = () => Math.random().toString(36).slice(2, 10);

  const host = () => location.hostname.replace(/^www\./, "");
  const pageKey = () => location.origin + location.pathname;

  const inScope = (scope) => {
    if (scope === "*") return true;
    if (scope.startsWith("site:")) {
      const s = scope.slice(5);
      const h = host();
      return h === s || h.endsWith("." + s);
    }
    if (scope.startsWith("page:")) return scope.slice(5) === pageKey();
    return false;
  };

  const active = () => load().filter((r) => r.enabled !== false && inScope(r.scope));

  const validSelector = (sel) => {
    try {
      document.createDocumentFragment().querySelector(sel);
      return true;
    } catch {
      return false;
    }
  };

  const important = (css) =>
    css
      .split(";")
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => (/!important$/i.test(d) ? d : d + " !important"))
      .join("; ");

  // ---------- applying ----------

  const STYLE_ID = "zapper-rules";
  let style;

  const cssFor = (rules) =>
    rules
      .filter((r) => validSelector(r.selector))
      .map((r) => {
        if (r.action === "hide") return r.selector + " { display: none !important; }";
        if (r.action === "css") return r.selector + " { " + important(r.css || "") + " }";
        return "";
      })
      .filter(Boolean)
      .join("\n");

  const applyStyle = () => {
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
    }
    style.textContent = cssFor(active());
    const root = document.head || document.documentElement;
    if (root && style.parentNode !== root) root.appendChild(style);
  };

  const applyDom = () => {
    for (const r of active()) {
      if (!["remove", "attr", "text"].includes(r.action) || !validSelector(r.selector)) continue;
      for (const el of document.querySelectorAll(r.selector)) {
        if (el.closest("#zapper-host")) continue;
        if (r.action === "remove") el.remove();
        else if (r.action === "attr") {
          if (r.value == null || r.value === "") el.removeAttribute(r.attr);
          else if (el.getAttribute(r.attr) !== r.value) el.setAttribute(r.attr, r.value);
        } else if (r.action === "text" && el.textContent !== r.value) el.textContent = r.value;
      }
    }
  };

  let queued = false;
  const reapply = () => {
    if (queued) return;
    queued = true;
    // setTimeout, not requestAnimationFrame: rAF doesn't fire in background tabs.
    setTimeout(() => {
      queued = false;
      applyStyle();
      applyDom();
    }, 0);
  };

  applyStyle();
  new MutationObserver(reapply).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("DOMContentLoaded", reapply);
  GM_addValueChangeListener(KEY, () => {
    reapply();
    if (panelOpen) renderPanel();
  });

  // ---------- selectors ----------

  const esc = (s) => CSS.escape(s);
  // Class names and ids that build tools generate change on every deploy, so rules built on them rot.
  const looksGenerated = (s) =>
    s.length > 40 ||
    /\d{3,}/.test(s) ||
    /^(css|sc|jsx|emotion|svelte|tw|_)[-_]/.test(s) ||
    /-sc-[0-9a-f]{5,}/.test(s) ||
    /__[A-Za-z0-9_-]{5,}$/.test(s) ||
    (/^[A-Za-z0-9_-]{4,9}$/.test(s) && /[a-z][A-Z]/.test(s) && (s.match(/[A-Z]/g) || []).length >= 2) ||
    (/^[a-zA-Z0-9]{5,}$/.test(s) && /[0-9]/.test(s) && /[A-Z]/.test(s)) ||
    (/^[A-Za-z]{5,9}$/.test(s) && /[A-Z]/.test(s) && /[bcdfghjklmnpqrstvwxz]{4,}/i.test(s));
  const stableClasses = (el) => [...el.classList].filter((c) => !looksGenerated(c) && !c.startsWith("zapper-"));
  const STABLE_ATTRS = ["data-testid", "data-test", "data-qa", "data-cy", "data-component", "aria-label", "name", "role"];
  const count = (sel) => {
    try {
      return document.querySelectorAll(sel).length;
    } catch {
      return 0;
    }
  };
  const unique = (sel) => count(sel) === 1;
  const tag = (el) => el.localName;

  const ownSelector = (el) => {
    if (el.id && !looksGenerated(el.id) && unique("#" + esc(el.id))) return "#" + esc(el.id);
    for (const a of STABLE_ATTRS) {
      const v = el.getAttribute(a);
      if (v && v.length < 60) {
        const s = tag(el) + "[" + a + '="' + v.replace(/"/g, '\\"') + '"]';
        if (unique(s)) return s;
      }
    }
    const cls = stableClasses(el).slice(0, 3).map((c) => "." + esc(c)).join("");
    return tag(el) + cls;
  };

  const nth = (el) => {
    let i = 1;
    for (let s = el.previousElementSibling; s; s = s.previousElementSibling) if (s.localName === el.localName) i++;
    return ":nth-of-type(" + i + ")";
  };

  const anchored = (sel) => sel.startsWith("#") || sel.includes("[");

  // A selector that matches exactly this element, as short and as stable as it can be.
  const exactSelector = (el) => {
    const sel = ownSelector(el);
    if (unique(sel)) return sel;
    // Prefer a stable ancestor (an id or data-/aria- attribute) plus this element.
    for (let n = el.parentElement, depth = 0; n && n !== document.documentElement && depth < 10; n = n.parentElement, depth++) {
      const own = ownSelector(n);
      if (!anchored(own)) continue;
      const s = own + " " + sel;
      if (unique(s)) return s;
    }
    let node = el;
    let path = sel;
    for (let depth = 0; depth < 5 && node.parentElement && node.parentElement !== document.documentElement; depth++) {
      node = node.parentElement;
      path = ownSelector(node) + " > " + path;
      if (unique(path)) return path;
    }
    // Fall back to positions, which break more easily.
    const parts = [];
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const own = ownSelector(n);
      parts.unshift(own.startsWith("#") ? own : own + nth(n));
      if (own.startsWith("#") || unique(parts.join(" > "))) break;
    }
    return parts.join(" > ");
  };

  // Broader selectors that also catch elements like this one, fewest matches first.
  const similarSelectors = (el) => {
    const out = new Map();
    const add = (s) => {
      const n = count(s);
      if (n > 1 && n < 2000 && !out.has(s)) out.set(s, n);
    };
    const t = tag(el);
    const cls = stableClasses(el);
    if (cls.length) add(t + cls.map((c) => "." + esc(c)).join(""));
    for (const c of cls) add(t + "." + esc(c));
    for (const c of cls) add("." + esc(c));
    for (const a of STABLE_ATTRS) {
      const v = el.getAttribute(a);
      if (v && v.length < 60) add(t + "[" + a + '="' + v.replace(/"/g, '\\"') + '"]');
      if (v && a.startsWith("data-")) add(t + "[" + a + "]");
    }
    const p = el.parentElement;
    if (p && p !== document.body) {
      const ps = ownSelector(p);
      add(ps + " > " + t);
      if (cls.length) add(ps + " > " + t + "." + esc(cls[0]));
    }
    // Attribute-based selectors first (they name what the element is), then fewest matches.
    return [...out.entries()]
      .sort((a, b) => (anchored(b[0]) - anchored(a[0])) || a[1] - b[1])
      .map(([s, n]) => ({ selector: s, count: n }));
  };

  // ---------- UI shell ----------

  let hostEl, shadow;
  const ui = () => {
    if (shadow) return shadow;
    hostEl = document.createElement("div");
    hostEl.id = "zapper-host";
    hostEl.style.cssText = "all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;";
    shadow = hostEl.attachShadow({ mode: "open" });
    shadow.innerHTML = '<style>' + UI_CSS + '</style><div class="boxes"></div><div class="hover"></div><div class="bar" hidden></div><div class="panel" hidden></div><div class="toast" hidden></div>';
    (document.body || document.documentElement).appendChild(hostEl);
    return shadow;
  };
  const $ = (s) => ui().querySelector(s);
  const ours = (e) => e.composedPath().includes(hostEl);

  const UI_CSS = [
    ":host { font: 13px/1.4 -apple-system, system-ui, sans-serif; color: #111; }",
    ".hover { position: fixed; border: 2px solid #ff3b30; background: rgba(255,59,48,.08); pointer-events: none; display: none; }",
    ".box { position: fixed; outline: 2px dashed #0a84ff; background: rgba(10,132,255,.10); pointer-events: none; }",
    ".bar, .panel, .toast { pointer-events: auto; position: fixed; background: #fff; border: 1px solid #ccc; border-radius: 10px; box-shadow: 0 8px 30px rgba(0,0,0,.25); }",
    ".bar { left: 50%; bottom: 16px; transform: translateX(-50%); width: min(760px, 96vw); padding: 10px; display: grid; gap: 8px; }",
    ".row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }",
    "input, textarea, select { font: 12px ui-monospace, Menlo, monospace; border: 1px solid #bbb; border-radius: 6px; padding: 4px 6px; background: #fff; color: #111; }",
    ".sel { flex: 1; min-width: 200px; }",
    "textarea { width: 100%; min-height: 48px; box-sizing: border-box; }",
    "button { font: 12px -apple-system, system-ui, sans-serif; border: 1px solid #bbb; border-radius: 6px; padding: 4px 9px; background: #f4f4f5; color: #111; cursor: pointer; }",
    "button.primary { background: #0a84ff; border-color: #0a84ff; color: #fff; }",
    "button.danger { background: #ff3b30; border-color: #ff3b30; color: #fff; }",
    ".count { font-variant-numeric: tabular-nums; color: #555; min-width: 70px; }",
    ".hint { color: #777; font-size: 11px; }",
    ".panel { right: 16px; top: 16px; width: min(520px, 94vw); max-height: 70vh; overflow: auto; padding: 10px; }",
    ".rule { display: grid; grid-template-columns: auto 1fr auto; gap: 6px; align-items: center; padding: 6px 0; border-top: 1px solid #eee; }",
    ".rule input.s { width: 100%; box-sizing: border-box; }",
    ".meta { color: #666; font-size: 11px; grid-column: 2; }",
    ".toast { left: 50%; top: 16px; transform: translateX(-50%); padding: 8px 12px; display: flex; gap: 10px; align-items: center; }",
    "[hidden] { display: none !important; }",
  ].join("\n");

  const html = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  const toast = (msg, undo) => {
    const t = $(".toast");
    t.innerHTML = "<span>" + html(msg) + "</span>" + (undo ? "<button>Undo</button>" : "");
    t.hidden = false;
    if (undo) t.querySelector("button").onclick = () => { undo(); t.hidden = true; };
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => (t.hidden = true), 6000);
  };

  // ---------- picker ----------

  const pick = { on: false, target: null, trail: [], extra: [], selector: "", similar: [], similarIndex: -1 };

  const box = (el, cls) => {
    const r = el.getBoundingClientRect();
    const d = document.createElement("div");
    d.className = cls;
    d.style.cssText = "left:" + r.left + "px;top:" + r.top + "px;width:" + r.width + "px;height:" + r.height + "px";
    return d;
  };

  const drawMatches = () => {
    const boxes = $(".boxes");
    boxes.textContent = "";
    if (!pick.selector) return;
    let els = [];
    try {
      els = [...document.querySelectorAll(pick.selector)].filter((e) => !e.closest("#zapper-host"));
    } catch {}
    for (const el of els.slice(0, MAX_BOXES)) boxes.appendChild(box(el, "box"));
    const c = $(".bar .count");
    if (c) c.textContent = validSelector(pick.selector) ? els.length + " match" + (els.length === 1 ? "" : "es") : "bad selector";
  };

  const setSelector = (sel) => {
    pick.selector = sel;
    const input = $(".bar .sel");
    if (input && input.value !== sel) input.value = sel;
    drawMatches();
  };

  const selectorForPick = () => {
    const parts = [pick.target, ...pick.extra].filter(Boolean).map(exactSelector);
    return [...new Set(parts)].join(", ");
  };

  const chooseTarget = (el) => {
    pick.target = el;
    pick.trail = [];
    pick.extra = [];
    pick.similar = similarSelectors(el);
    pick.similarIndex = -1;
    showBar();
    setSelector(selectorForPick());
  };

  const showBar = () => {
    const bar = $(".bar");
    bar.hidden = false;
    bar.innerHTML =
      '<div class="row"><input class="sel" spellcheck="false"><span class="count"></span></div>' +
      '<div class="row">' +
      '<button data-a="up" title="↑">Parent</button><button data-a="down" title="↓">Child</button>' +
      '<button data-a="similar" title="S">Similar</button><button data-a="exact" title="E">Exact</button>' +
      '<select class="action"><option value="hide">Hide</option><option value="remove">Remove</option><option value="css">CSS</option><option value="attr">Attribute</option><option value="text">Text</option></select>' +
      '<select class="scope"><option value="site">This site</option><option value="page">This page</option><option value="*">Everywhere</option></select>' +
      '<button class="primary" data-a="save" title="Enter">Save</button><button data-a="cancel" title="Esc">Cancel</button></div>' +
      '<div class="row extra" hidden></div>' +
      '<div class="hint">Click picks · Shift-click adds or removes one · ↑/↓ parent/child · S cycles similar · Z zaps · Enter saves · Esc quits</div>';
    const sel = bar.querySelector(".sel");
    sel.value = pick.selector;
    sel.oninput = () => { pick.selector = sel.value.trim(); drawMatches(); };
    bar.querySelector(".action").onchange = renderExtra;
    bar.onclick = (e) => {
      const a = e.target.dataset && e.target.dataset.a;
      if (a) act(a);
    };
    renderExtra();
  };

  const renderExtra = () => {
    const bar = $(".bar");
    const action = bar.querySelector(".action").value;
    const ex = bar.querySelector(".extra");
    ex.hidden = !["css", "attr", "text"].includes(action);
    if (action === "css") ex.innerHTML = '<textarea class="css" placeholder="color: red; max-width: 900px"></textarea>';
    else if (action === "attr") ex.innerHTML = '<input class="attr" placeholder="attribute (e.g. href)"><input class="value" placeholder="value (empty removes it)">';
    else if (action === "text") ex.innerHTML = '<input class="value" placeholder="new text" style="flex:1">';
    else ex.textContent = "";
  };

  const act = (a) => {
    if (a === "cancel") return stopPicking();
    if (!pick.target && a !== "save") return;
    if (a === "up") {
      const p = pick.target.parentElement;
      if (p && p !== document.body && p !== document.documentElement) {
        pick.trail.push(pick.target);
        pick.target = p;
        pick.extra = [];
        pick.similar = similarSelectors(p);
        pick.similarIndex = -1;
        setSelector(selectorForPick());
      }
    } else if (a === "down") {
      const c = pick.trail.pop();
      if (c) {
        pick.target = c;
        pick.similar = similarSelectors(c);
        pick.similarIndex = -1;
        setSelector(selectorForPick());
      }
    } else if (a === "similar") {
      if (!pick.similar.length) return toast("Nothing similar found");
      pick.similarIndex = (pick.similarIndex + 1) % pick.similar.length;
      setSelector(pick.similar[pick.similarIndex].selector);
    } else if (a === "exact") {
      pick.similarIndex = -1;
      setSelector(selectorForPick());
    } else if (a === "zap") {
      $(".bar .action").value = "hide";
      renderExtra();
      commit();
    } else if (a === "save") commit();
  };

  const commit = () => {
    const bar = $(".bar");
    const selector = (bar.querySelector(".sel").value || "").trim();
    if (!selector || !validSelector(selector)) return toast("That selector isn't valid");
    const action = bar.querySelector(".action").value;
    const scopeChoice = bar.querySelector(".scope").value;
    const scope = scopeChoice === "*" ? "*" : scopeChoice === "page" ? "page:" + pageKey() : "site:" + host();
    const rule = { id: uid(), scope, selector, action, enabled: true, created: new Date().toISOString(), from: location.href };
    if (action === "css") {
      rule.css = (bar.querySelector(".css").value || "").trim();
      if (!rule.css) return toast("Write some CSS first");
    }
    if (action === "attr") {
      rule.attr = (bar.querySelector(".attr").value || "").trim();
      rule.value = bar.querySelector(".value").value;
      if (!rule.attr) return toast("Name the attribute");
    }
    if (action === "text") rule.value = bar.querySelector(".value").value;
    const n = count(selector);
    save([...load(), rule]);
    stopPicking();
    reapply();
    toast("Saved: " + action + " " + n + " element" + (n === 1 ? "" : "s"), () => removeRule(rule.id));
  };

  const removeRule = (id) => save(load().filter((r) => r.id !== id));

  const onMove = (e) => {
    if (ours(e)) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const h = $(".hover");
    if (!el || el === document.documentElement || el === document.body || el.closest("#zapper-host")) {
      h.style.display = "none";
      return;
    }
    const r = el.getBoundingClientRect();
    h.style.cssText = "display:block;left:" + r.left + "px;top:" + r.top + "px;width:" + r.width + "px;height:" + r.height + "px";
  };

  const onClick = (e) => {
    if (ours(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === document.documentElement || el === document.body) return;
    if (e.shiftKey && pick.target) {
      const i = pick.extra.indexOf(el);
      if (i >= 0) pick.extra.splice(i, 1);
      else if (el !== pick.target) pick.extra.push(el);
      pick.similarIndex = -1;
      setSelector(selectorForPick());
    } else chooseTarget(el);
  };

  const swallow = (e) => {
    if (!ours(e)) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    }
  };

  const onKey = (e) => {
    if (ours(e) && ["INPUT", "TEXTAREA", "SELECT"].includes((e.composedPath()[0] || {}).tagName) && e.key !== "Escape") {
      if (e.key === "Enter" && (e.composedPath()[0] || {}).tagName === "INPUT") { e.preventDefault(); act("save"); }
      return;
    }
    const map = { Escape: "cancel", ArrowUp: "up", ArrowDown: "down", s: "similar", S: "similar", e: "exact", E: "exact", z: "zap", Z: "zap", Enter: "save" };
    const a = map[e.key];
    if (!a || HOTKEY(e)) return;
    e.preventDefault();
    e.stopPropagation();
    act(a);
  };

  const startPicking = () => {
    if (pick.on) return;
    closePanel();
    ui();
    pick.on = true;
    Object.assign(pick, { target: null, trail: [], extra: [], selector: "", similar: [], similarIndex: -1 });
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("click", onClick, true);
    for (const t of ["mousedown", "mouseup", "pointerdown", "pointerup", "auxclick", "dblclick", "contextmenu"]) window.addEventListener(t, swallow, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", drawMatches, true);
    toast("Zapper: click an element · Esc to quit");
  };

  const stopPicking = () => {
    if (!pick.on) return;
    pick.on = false;
    window.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("click", onClick, true);
    for (const t of ["mousedown", "mouseup", "pointerdown", "pointerup", "auxclick", "dblclick", "contextmenu"]) window.removeEventListener(t, swallow, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("scroll", drawMatches, true);
    $(".hover").style.display = "none";
    $(".boxes").textContent = "";
    $(".bar").hidden = true;
  };

  // ---------- rules panel ----------

  let panelOpen = false;
  const scopeLabel = (s) => (s === "*" ? "everywhere" : s.startsWith("site:") ? s.slice(5) : "this page");

  const renderPanel = () => {
    const p = $(".panel");
    const all = load();
    const here = all.filter((r) => inScope(r.scope));
    p.innerHTML =
      '<div class="row"><b style="flex:1">Zapper · ' + here.length + " rule" + (here.length === 1 ? "" : "s") + " here, " + all.length + " total</b>" +
      '<button data-a="pick">Pick</button><button data-a="export">Export</button><button data-a="import">Import</button><button data-a="close">Close</button></div>' +
      here
        .map(
          (r) =>
            '<div class="rule" data-id="' + r.id + '"><input type="checkbox" class="on"' + (r.enabled !== false ? " checked" : "") + ">" +
            '<input class="s" value="' + html(r.selector) + '" spellcheck="false"><button class="danger" data-a="del">Delete</button>' +
            '<div class="meta">' + html(r.action + (r.css ? ": " + r.css : r.attr ? ": " + r.attr + "=" + (r.value || "∅") : r.action === "text" ? ": " + r.value : "")) +
            " · " + html(scopeLabel(r.scope)) + " · " + count(r.selector) + " now</div></div>"
        )
        .join("") +
      (here.length ? "" : '<div class="hint" style="padding-top:8px">No rules apply to this page yet.</div>');
    p.onclick = (e) => {
      const a = e.target.dataset && e.target.dataset.a;
      const id = e.target.closest(".rule") && e.target.closest(".rule").dataset.id;
      if (a === "close") closePanel();
      else if (a === "pick") startPicking();
      else if (a === "export") exportRules();
      else if (a === "import") importRules();
      else if (a === "del" && id) {
        const old = load();
        removeRule(id);
        toast("Rule deleted", () => save(old));
      }
    };
    p.onchange = (e) => {
      const row = e.target.closest(".rule");
      if (!row) return;
      const rules = load();
      const r = rules.find((x) => x.id === row.dataset.id);
      if (!r) return;
      if (e.target.classList.contains("on")) r.enabled = e.target.checked;
      if (e.target.classList.contains("s")) {
        const v = e.target.value.trim();
        if (!validSelector(v)) return toast("That selector isn't valid");
        r.selector = v;
      }
      save(rules);
    };
  };

  const openPanel = () => {
    stopPicking();
    ui();
    panelOpen = true;
    $(".panel").hidden = false;
    renderPanel();
  };
  const closePanel = () => {
    panelOpen = false;
    if (shadow) $(".panel").hidden = true;
  };

  // ---------- import / export ----------

  const exportRules = () => {
    const blob = new Blob([JSON.stringify({ version: 1, rules: load() }, null, 2) + "\n"], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "zapper-rules.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const importRules = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    input.onchange = async () => {
      try {
        const data = JSON.parse(await input.files[0].text());
        const incoming = (Array.isArray(data) ? data : data.rules || []).filter((r) => r && r.selector && r.scope && r.action);
        const byId = new Map(load().map((r) => [r.id, r]));
        for (const r of incoming) byId.set(r.id || uid(), { ...r, id: r.id || uid() });
        save([...byId.values()]);
        toast("Imported " + incoming.length + " rules");
      } catch (err) {
        toast("Import failed: " + err.message);
      }
    };
    input.click();
  };

  // ---------- entry points ----------

  window.addEventListener(
    "keydown",
    (e) => {
      if (PANEL_HOTKEY(e)) {
        e.preventDefault();
        panelOpen ? closePanel() : openPanel();
        return;
      }
      if (!HOTKEY(e)) return;
      e.preventDefault();
      pick.on ? stopPicking() : startPicking();
    },
    true
  );
  GM_registerMenuCommand("Pick elements (Alt+Shift+Z)", startPicking);
  GM_registerMenuCommand("Rules on this page (Alt+Shift+R)", openPanel);
  GM_registerMenuCommand("Export all rules", exportRules);
  GM_registerMenuCommand("Import rules", importRules);
})();
