// ==UserScript==
// @name         Zapper
// @namespace    https://stjhn.xyz/userscripts
// @version      0.6.0
// @description  Pick an element, or every element like it, then hide, restyle or edit it on this page, this site or everywhere.
// @match        *://*/*
// @run-at       document-start
// @noframes
// @sandbox      DOM
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        GM_addElement
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// @connect      localhost
// @connect      *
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

  // Style rules are a CSS body nested under the selector, so they may hold plain
  // declarations, @media/@supports blocks and nested selectors (&:hover, & > img).
  // Every declaration, at any depth, gets !important so it beats the site's own CSS.
  const important = (css) => {
    let out = "";
    let buf = "";
    let quote = "";
    let parens = 0;
    const flush = (end) => {
      const d = buf.trim();
      buf = "";
      if (!d && end === ";") return;
      if (end === "{" || !d) return out += (d ? d + " " : "") + end + (end === "{" ? " " : " ");
      const decl = d.includes(":") && !d.startsWith("@") && !/!important$/i.test(d) ? d + " !important" : d;
      out += decl + (end === "}" ? "; }" : end) + " ";
    };
    for (const ch of css) {
      if (quote) {
        buf += ch;
        if (ch === quote) quote = "";
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        buf += ch;
      } else if (ch === "(" || ch === ")") {
        parens += ch === "(" ? 1 : -1;
        buf += ch;
      } else if (parens > 0 || !";{}".includes(ch)) buf += ch;
      else flush(ch);
    }
    flush(";");
    return out.trim();
  };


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
    const css = cssFor(active());
    const root = document.head || document.documentElement;
    if (!root) return;
    if (style && style.textContent === css) {
      if (style.parentNode !== root) root.appendChild(style);
      return;
    }
    // A fresh <style>, not new text in the old one: Dark Reader keeps serving its copy of
    // a <style> whose text is rewritten in place.
    const next = document.createElement("style");
    next.id = STYLE_ID;
    next.textContent = css;
    if (style) style.remove();
    style = next;
    root.appendChild(style);
  };

  // What each Attribute or Text rule replaced, keyed by the rule's content, so a rule that
  // stops applying (disabled, deleted or edited) can put
  // the page back. Removed elements can't come back until a reload.
  const touched = new Map();
  const ruleKey = (r) => JSON.stringify([r.id, r.selector, r.action, r.attr, r.value]);

  const restore = (key) => {
    for (const t of touched.get(key).changes.reverse()) {
      if (t.text) t.el.replaceChildren(...t.text);
      else if (t.old === null) t.el.removeAttribute(t.name);
      else t.el.setAttribute(t.name, t.old);
    }
    touched.delete(key);
  };

  // Script rules: the code is a function body run in the page itself, once per matching
  // element, as `el`. Most sites' CSP forbids eval, so it goes in through GM_addElement,
  // which Tampermonkey lets past CSP. Elements are handed over by a one-off attribute and
  // the outcome comes back the same way; it's null when the code didn't parse.
  const runInPage = (code, els) => {
    const token = uid();
    for (const el of els) el.setAttribute("data-zapper-run", token);
    const src =
      "(() => { const out = { ran: 0, failed: 0, message: '' };\n" +
      "const run = function (el) {\n" + code + "\n};\n" +
      "for (const el of document.querySelectorAll('[data-zapper-run=\"" + token + "\"]')) {\n" +
      "  el.removeAttribute('data-zapper-run');\n" +
      "  try { run.call(el, el); out.ran++; }\n" +
      "  catch (err) { out.failed++; out.message = out.message || String((err && err.message) || err); console.warn('[Zapper] script rule failed on', el, err); }\n" +
      "}\n" +
      "document.documentElement.setAttribute('data-zapper-result', JSON.stringify(out)); })();";
    const script = GM_addElement("script", { textContent: src });
    if (script) script.remove();
    const raw = document.documentElement.getAttribute("data-zapper-result");
    document.documentElement.removeAttribute("data-zapper-result");
    for (const el of els) el.removeAttribute("data-zapper-run");
    return raw ? JSON.parse(raw) : null;
  };

  const applyDom = () => {
    const live = new Set();
    for (const r of active()) {
      if (!["remove", "attr", "text", "js"].includes(r.action) || !validSelector(r.selector)) continue;
      const key = ruleKey(r);
      live.add(key);
      if (!touched.has(key)) touched.set(key, { seen: new WeakSet(), changes: [] });
      const t = touched.get(key);
      for (const el of document.querySelectorAll(r.selector)) {
        if (el.closest("#zapper-host")) continue;
        if (r.action === "remove") {
          el.remove();
          continue;
        }
        if (r.action === "js") {
          // Scripts can't be undone, so they run once per element and are never restored.
          if (!t.seen.has(el)) (t.fresh = t.fresh || []).push(el);
          t.seen.add(el);
          continue;
        }
        if (!t.seen.has(el)) {
          t.seen.add(el);
          t.changes.push(r.action === "text" ? { el, text: [...el.childNodes] } : { el, name: r.attr, old: el.getAttribute(r.attr) });
        }
        if (r.action === "attr") {
          if (r.value == null || r.value === "") el.removeAttribute(r.attr);
          else if (el.getAttribute(r.attr) !== r.value) el.setAttribute(r.attr, r.value);
        } else if (el.textContent !== r.value) el.textContent = r.value;
      }
      if (t.fresh && t.fresh.length) {
        runInPage(r.code || "", t.fresh);
        t.fresh = [];
      }
    }
    for (const key of [...touched.keys()]) if (!live.has(key)) restore(key);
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

  // Sites like YouTube enforce Trusted Types, which rejects plain strings assigned to innerHTML.
  // Every string here is built by this script, with page text escaped through html().
  const policy = (() => {
    try {
      return window.trustedTypes ? trustedTypes.createPolicy("zapper", { createHTML: (s) => s }) : null;
    } catch {
      return null;
    }
  })();
  const trusted = (s) => (policy ? policy.createHTML(s) : s);

  let hostEl, shadow;
  const ui = () => {
    if (shadow) return shadow;
    hostEl = document.createElement("div");
    hostEl.id = "zapper-host";
    hostEl.style.cssText = "all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;";
    shadow = hostEl.attachShadow({ mode: "open" });
    shadow.innerHTML = trusted(
      "<style>" + UI_CSS + "</style>" +
      '<div class="boxes"></div><div class="hover"><span class="tag"></span></div>' +
      '<div class="bar card" hidden></div><div class="panel card" hidden></div><div class="toast" hidden></div>');
    (document.body || document.documentElement).appendChild(hostEl);
    return shadow;
  };
  const $ = (s) => ui().querySelector(s);
  const ours = (e) => e.composedPath().includes(hostEl);

  // Motion follows Emil Kowalski's rules: nothing opened from a shortcut animates, the hover
  // outline tracks the pointer instantly, only toasts move, presses scale to 0.97, and hover
  // styles only apply to real pointers.
  const UI_CSS = String.raw`
    :host {
      --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
      --bg: rgba(255, 255, 255, 0.86);
      --fg: #0a0a0a;
      --muted: #6e6e73;
      --faint: rgba(0, 0, 0, 0.05);
      --line: rgba(0, 0, 0, 0.08);
      --field: rgba(0, 0, 0, 0.04);
      --accent: #0a84ff;
      --accent-soft: rgba(10, 132, 255, 0.12);
      --danger: #ff3b30;
      --danger-soft: rgba(255, 59, 48, 0.1);
      --shadow: 0 0 0 1px var(--line), 0 1px 2px rgba(0, 0, 0, 0.04), 0 12px 32px -6px rgba(0, 0, 0, 0.18);
    }
    /* The host's inline all: initial beats :host, so type is set on the UI itself. */
    .card, .toast, .tag { font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif;
      color: var(--fg); -webkit-font-smoothing: antialiased; text-align: left; letter-spacing: normal; }
    @media (prefers-color-scheme: dark) {
      :host {
        --bg: rgba(28, 28, 30, 0.84);
        --fg: #f5f5f7;
        --muted: #98989d;
        --faint: rgba(255, 255, 255, 0.06);
        --line: rgba(255, 255, 255, 0.1);
        --field: rgba(255, 255, 255, 0.06);
        --accent: #3b9bff;
        --accent-soft: rgba(59, 155, 255, 0.16);
        --danger: #ff6961;
        --danger-soft: rgba(255, 105, 97, 0.14);
        --shadow: 0 0 0 1px var(--line), 0 16px 40px -8px rgba(0, 0, 0, 0.6);
      }
    }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }

    /* Page overlays: instant, they move with the pointer dozens of times a minute. */
    .hover { position: fixed; display: none; pointer-events: none; border-radius: 4px;
      box-shadow: 0 0 0 1.5px var(--accent), 0 0 0 4px var(--accent-soft); background: var(--accent-soft); }
    .tag { position: absolute; left: -1.5px; bottom: calc(100% + 6px); white-space: nowrap; max-width: 60vw;
      overflow: hidden; text-overflow: ellipsis; padding: 2px 6px; border-radius: 5px; background: var(--accent);
      color: #fff; font: 500 11px/16px ui-monospace, "SF Mono", Menlo, monospace; }
    .tag.below { bottom: auto; top: calc(100% + 6px); }
    .tag i { font-style: normal; opacity: 0.75; }
    .box { position: fixed; pointer-events: none; border-radius: 3px; background: var(--accent-soft);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 60%, transparent); }
    .box.target { box-shadow: inset 0 0 0 2px var(--accent); }

    .card { pointer-events: auto; position: fixed; background: var(--bg); box-shadow: var(--shadow);
      backdrop-filter: blur(24px) saturate(1.8); -webkit-backdrop-filter: blur(24px) saturate(1.8); }

    /* Bar */
    .bar { left: 50%; bottom: 20px; transform: translateX(-50%); width: min(640px, calc(100vw - 32px));
      border-radius: 16px; padding: 12px; display: grid; gap: 10px; }
    .row { display: flex; gap: 8px; align-items: center; min-width: 0; }
    .spacer { flex: 1; }
    .label { color: var(--muted); font-size: 11px; font-weight: 500; letter-spacing: 0.02em; min-width: 44px; }

    input, textarea { font: 12px/1.5 ui-monospace, "SF Mono", Menlo, monospace; color: var(--fg);
      background: var(--field); border: 1px solid transparent; border-radius: 8px; padding: 6px 9px; outline: none;
      transition: border-color 150ms ease, box-shadow 150ms ease, background-color 150ms ease; }
    input:focus, textarea:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); background: transparent; }
    input::placeholder, textarea::placeholder { color: var(--muted); }
    .sel { flex: 1; min-width: 0; }
    textarea { width: 100%; min-height: 88px; resize: vertical; tab-size: 2; }
    .extra { display: flex; gap: 8px; }
    .extra input { flex: 1; min-width: 0; }
    .stack { display: grid; gap: 8px; width: 100%; }
    .note { color: var(--muted); font-size: 11px; }
    .agent { display: grid; gap: 8px; padding-top: 10px; border-top: 1px solid var(--line); }
    .agent .row input { min-width: 0; }
    .agent .ask { flex: 1; font-family: inherit; }
    .agent .model { width: 200px; }
    .agent-status { display: flex; gap: 8px; align-items: center; font-size: 12px; color: var(--muted); }
    .agent-status .msg { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
    .agent-status.done .msg { color: var(--fg); }
    .agent-status.error .msg { color: var(--danger); }
    .spin { flex: none; width: 10px; height: 10px; border-radius: 50%; border: 1.5px solid var(--line); border-top-color: var(--accent);
      animation: zapper-spin 700ms linear infinite; }
    @keyframes zapper-spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .spin { animation-duration: 2s; } }

    .count { flex: none; padding: 3px 9px; border-radius: 999px; font: 500 12px/18px -apple-system, system-ui, sans-serif;
      font-variant-numeric: tabular-nums; color: var(--accent); background: var(--accent-soft); }
    .count.bad { color: var(--danger); background: var(--danger-soft); }

    button { font: 500 12px/18px -apple-system, BlinkMacSystemFont, system-ui, sans-serif; color: var(--fg);
      background: var(--faint); border: 0; border-radius: 8px; padding: 5px 10px; cursor: pointer;
      display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
      transition: transform 160ms var(--ease-out), background-color 150ms ease, color 150ms ease; }
    button:active { transform: scale(0.97); }
    button:focus-visible { outline: none; box-shadow: 0 0 0 3px var(--accent-soft); }
    button.primary { background: var(--accent); color: #fff; }
    button.ghost { background: transparent; color: var(--muted); }
    button.danger { background: transparent; color: var(--danger); }
    @media (hover: hover) and (pointer: fine) {
      button:hover { background: var(--line); }
      button.primary:hover { background: color-mix(in srgb, var(--accent) 88%, #000); }
      button.ghost:hover { background: var(--faint); color: var(--fg); }
      button.danger:hover { background: var(--danger-soft); }
    }
    kbd { font: 500 10px/14px ui-monospace, "SF Mono", Menlo, monospace; padding: 0 4px; border-radius: 4px;
      color: inherit; opacity: 0.6; box-shadow: inset 0 0 0 1px currentColor; }

    .seg { display: inline-flex; padding: 2px; gap: 2px; border-radius: 9px; background: var(--faint); }
    .seg button { background: transparent; color: var(--muted); padding: 4px 10px; border-radius: 7px; }
    .seg button[aria-pressed="true"] { background: var(--bg); color: var(--fg); box-shadow: 0 0 0 0.5px var(--line), 0 1px 3px rgba(0, 0, 0, 0.12); }
    @media (hover: hover) and (pointer: fine) {
      .seg button:hover { background: transparent; color: var(--fg); }
      .seg button[aria-pressed="true"]:hover { background: var(--bg); }
    }
    .hint { color: var(--muted); font-size: 11px; display: flex; gap: 12px; flex-wrap: wrap; }
    .hint kbd { margin-right: 3px; }

    /* Panel */
    .panel { right: 16px; top: 16px; width: min(400px, calc(100vw - 32px)); max-height: min(560px, calc(100vh - 32px));
      overflow: auto; border-radius: 16px; padding: 6px; overscroll-behavior: contain; }
    .head { display: flex; align-items: center; gap: 6px; padding: 8px 8px 10px 10px; }
    .title { font-weight: 600; font-size: 13px; }
    .sub { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
    .rule { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 4px 10px; align-items: center;
      padding: 8px 8px 8px 10px; border-radius: 10px; }
    @media (hover: hover) and (pointer: fine) { .rule:hover { background: var(--faint); } }
    .rule .s { background: transparent; padding: 2px 6px; margin-left: -6px; width: 100%; }
    @media (hover: hover) and (pointer: fine) { .rule .s:hover { background: var(--field); } }
    .rule .s:focus { background: transparent; }
    .meta { grid-column: 2; display: flex; gap: 6px; flex-wrap: wrap; align-items: center; color: var(--muted); font-size: 11px; }
    .chip { padding: 0 6px; border-radius: 5px; background: var(--faint); color: var(--fg); font-weight: 500; line-height: 18px; }
    .chip.hide, .chip.remove { color: var(--danger); background: var(--danger-soft); }
    .chip.css, .chip.attr, .chip.text, .chip.js { color: var(--accent); background: var(--accent-soft); }
    .detail { font-family: ui-monospace, "SF Mono", Menlo, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 160px; }
    .rule.off .s, .rule.off .meta { opacity: 0.45; }
    .empty { padding: 24px 16px 28px; text-align: center; color: var(--muted); }
    .empty b { display: block; color: var(--fg); font-weight: 600; margin-bottom: 4px; }
    .foot { display: flex; gap: 4px; padding: 8px 4px 4px; border-top: 1px solid var(--line); margin-top: 4px; }

    .switch { appearance: none; -webkit-appearance: none; margin: 0; width: 28px; height: 16px; border-radius: 999px; padding: 0;
      background: var(--line); position: relative; cursor: pointer; border: 0; transition: background-color 150ms ease; }
    .switch::before { content: ""; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%;
      background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3); transition: transform 160ms var(--ease-out); }
    .switch:checked { background: var(--accent); }
    .switch:checked::before { transform: translateX(12px); }
    .switch:focus-visible { box-shadow: 0 0 0 3px var(--accent-soft); }

    /* Toast: occasional, so it may move. Sonner-style 400ms ease in, faster out. */
    .toast { pointer-events: auto; position: fixed; left: 50%; top: 16px; transform: translate(-50%, 0);
      display: flex; gap: 12px; align-items: center; padding: 8px 8px 8px 14px; border-radius: 999px;
      background: var(--fg); color: var(--bg); font-weight: 500; box-shadow: 0 8px 24px -6px rgba(0, 0, 0, 0.35);
      opacity: 1; transition: opacity 400ms ease, transform 400ms ease; }
    .toast:not(:has(button)) { padding-right: 14px; }
    @starting-style { .toast { opacity: 0; transform: translate(-50%, -100%); } }
    .toast.out { opacity: 0; transform: translate(-50%, -8px); transition-duration: 200ms; transition-timing-function: var(--ease-out); }
    .toast button { background: color-mix(in srgb, var(--bg) 18%, transparent); color: var(--bg); border-radius: 999px; padding: 3px 10px; }
    @media (hover: hover) and (pointer: fine) { .toast button:hover { background: color-mix(in srgb, var(--bg) 28%, transparent); } }

    @media (prefers-reduced-motion: reduce) {
      .toast, .toast.out { transform: translate(-50%, 0); transition-property: opacity; }
      @starting-style { .toast { transform: translate(-50%, 0); } }
      button:active { transform: none; }
      .switch::before { transition: none; }
    }
  `;

  const html = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const plural = (n, w) => n + " " + w + (n === 1 ? "" : w.endsWith("ch") ? "es" : "s");

  const toast = (msg, undo) => {
    const t = $(".toast");
    clearTimeout(toast.timer);
    clearTimeout(toast.closing);
    t.classList.remove("out");
    t.innerHTML = trusted("<span>" + html(msg) + "</span>" + (undo ? "<button>Undo</button>" : ""));
    t.hidden = false;
    const close = () => {
      t.classList.add("out");
      toast.closing = setTimeout(() => (t.hidden = true), 200);
    };
    if (undo) t.querySelector("button").onclick = () => { undo(); close(); };
    // Timers pause while the tab is hidden, so a toast isn't missed.
    const arm = (ms) => (toast.timer = setTimeout(() => (document.hidden ? arm(1000) : close()), ms));
    arm(undo ? 6000 : 3000);
  };

  // ---------- picker ----------

  const CSS_HINT = "color: crimson;\n@media (max-width: 800px) { display: none }\n&:hover { opacity: 0.6 }";
  const JS_HINT = "// el is the matched element\nel.querySelector('video')?.pause();\nel.addEventListener('click', () => el.remove());";
  const ACTIONS = [["hide", "Hide"], ["remove", "Remove"], ["css", "Style"], ["attr", "Attribute"], ["text", "Text"], ["js", "Script"]];
  const SCOPES = [["site", "This site"], ["page", "This page"], ["*", "Everywhere"]];
  const pick = { on: false, target: null, trail: [], extra: [], selector: "", similar: [], similarIndex: -1, action: "hide", scope: "site" };

  const place = (node, r) => {
    node.style.left = r.left + "px";
    node.style.top = r.top + "px";
    node.style.width = r.width + "px";
    node.style.height = r.height + "px";
  };

  const drawMatches = () => {
    const boxes = $(".boxes");
    boxes.textContent = "";
    const c = $(".bar .count");
    if (!pick.selector) return;
    if (!validSelector(pick.selector)) {
      if (c) { c.textContent = "Invalid selector"; c.classList.add("bad"); }
      return;
    }
    const els = [...document.querySelectorAll(pick.selector)].filter((e) => !e.closest("#zapper-host"));
    for (const el of els.slice(0, MAX_BOXES)) {
      const d = document.createElement("div");
      d.className = el === pick.target ? "box target" : "box";
      place(d, el.getBoundingClientRect());
      boxes.appendChild(d);
    }
    if (c) {
      c.textContent = els.length ? plural(els.length, "match") : "No matches";
      c.classList.toggle("bad", !els.length);
    }
  };

  const setSelector = (sel) => {
    pick.selector = sel;
    const input = $(".bar .sel");
    if (input && input.value !== sel) input.value = sel;
    updatePreview();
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
    if ($(".bar").hidden) showBar();
    setSelector(selectorForPick());
  };

  const seg = (group, items, current) =>
    '<div class="seg" role="group" data-group="' + group + '">' +
    items.map(([v, l]) => '<button data-v="' + v + '" aria-pressed="' + (v === current) + '">' + l + "</button>").join("") +
    "</div>";

  const showBar = () => {
    const bar = $(".bar");
    bar.hidden = false;
    bar.innerHTML = trusted(
      '<div class="row"><input class="sel" spellcheck="false" autocomplete="off" aria-label="Selector"><span class="count"></span></div>' +
      '<div class="row">' +
      '<button data-a="up">Parent <kbd>↑</kbd></button><button data-a="down">Child <kbd>↓</kbd></button>' +
      '<span class="spacer"></span>' +
      '<button data-a="exact">Exact <kbd>E</kbd></button><button data-a="similar">Similar <kbd>S</kbd></button></div>' +
      '<div class="row"><span class="label">Do</span>' + seg("action", ACTIONS, pick.action) + "</div>" +
      '<div class="extra" hidden></div>' +
      '<div class="row"><span class="label">Where</span>' + seg("scope", SCOPES, pick.scope) +
      '<span class="spacer"></span><button class="ghost" data-a="cancel">Cancel <kbd>esc</kbd></button>' +
      '<button class="primary" data-a="save">Save <kbd>↵</kbd></button></div>' +
      '<div class="hint"><span><kbd>⇧</kbd>click adds one</span><span><kbd>Z</kbd>hides now</span><span><kbd>⌥⇧Z</kbd>quits</span></div>');
    const sel = bar.querySelector(".sel");
    sel.value = pick.selector;
    sel.oninput = () => { pick.selector = sel.value.trim(); pick.similarIndex = -1; updatePreview(); };
    bar.onclick = (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      const group = btn.parentElement.dataset.group;
      if (group) return setChoice(group, btn.dataset.v);
      if (btn.dataset.a) act(btn.dataset.a);
    };
    renderExtra();
  };

  const setChoice = (group, value) => {
    pick[group] = value;
    for (const b of $(".bar").querySelectorAll('[data-group="' + group + '"] button')) b.setAttribute("aria-pressed", String(b.dataset.v === value));
    if (group === "action") renderExtra(true);
  };

  const renderExtra = (focus) => {
    const ex = $(".bar .extra");
    ex.hidden = !["css", "attr", "text", "js"].includes(pick.action);
    if (pick.action === "css") ex.innerHTML = trusted('<textarea class="css" spellcheck="false" placeholder="' + html(CSS_HINT) + '"></textarea>');
    else if (pick.action === "attr") ex.innerHTML = trusted('<input class="attr" spellcheck="false" placeholder="Attribute, e.g. href"><input class="value" spellcheck="false" placeholder="Value (empty removes it)">');
    else if (pick.action === "text") ex.innerHTML = trusted('<input class="value" placeholder="Replacement text">');
    else if (pick.action === "js")
      ex.innerHTML = trusted(
        '<div class="stack"><textarea class="js" spellcheck="false" placeholder="' + html(JS_HINT) + '"></textarea>' +
        '<div class="row"><span class="note">Runs once on each match, and on matches added later. Can\'t be undone without a reload.</span>' +
        '<span class="spacer"></span><button data-a="run">Run now</button></div>' +
        '<div class="agent"></div></div>');
    else ex.textContent = "";
    if (pick.action === "js") renderAgent();
    ex.oninput = updatePreview;
    const first = ex.querySelector("input, textarea");
    if (first && focus) first.focus();
    updatePreview();
  };

  // ---------- live preview ----------
  // Style, Attribute and Text show on the page as you type. Each update first puts back
  // what the last one changed, so a half-typed value never sticks.

  const preview = { style: null, attrs: [], texts: [] };

  const clearPreview = () => {
    // Removed, not emptied: Dark Reader keeps its own copy of an emptied <style>.
    if (preview.style) preview.style.remove();
    preview.style = null;
    for (const [el, name, old] of preview.attrs.reverse()) {
      if (old === null) el.removeAttribute(name);
      else el.setAttribute(name, old);
    }
    for (const [el, nodes] of preview.texts.reverse()) el.replaceChildren(...nodes);
    preview.attrs = [];
    preview.texts = [];
  };

  const updatePreview = () => {
    clearPreview();
    const bar = shadow && shadow.querySelector(".bar");
    const field = (c) => (bar && bar.querySelector(c) ? bar.querySelector(c).value : "");
    if (pick.on && pick.selector && validSelector(pick.selector)) {
      const els = [...document.querySelectorAll(pick.selector)].filter((e) => !e.closest("#zapper-host"));
      if (pick.action === "css" && field(".css").trim()) {
        preview.style = document.createElement("style");
        preview.style.id = "zapper-preview";
        preview.style.textContent = pick.selector + " { " + important(field(".css")) + " }";
        // After the saved rules, so the preview wins ties.
        (document.head || document.documentElement).appendChild(preview.style);
      }
      const name = field(".attr").trim();
      if (pick.action === "attr" && name) {
        for (const el of els) {
          const old = el.getAttribute(name);
          try {
            if (field(".value") === "") el.removeAttribute(name);
            else el.setAttribute(name, field(".value"));
            preview.attrs.push([el, name, old]);
          } catch {
            break; // not a valid attribute name yet
          }
        }
      }
      if (pick.action === "text" && field(".value") !== "") {
        for (const el of els) {
          if (!el.isConnected) continue; // replaced by an earlier match's text
          preview.texts.push([el, [...el.childNodes]]);
          el.textContent = field(".value");
        }
      }
    }
    drawMatches();
  };

  const retarget = (el) => {
    pick.target = el;
    pick.extra = [];
    pick.similar = similarSelectors(el);
    pick.similarIndex = -1;
    setSelector(selectorForPick());
  };

  const act = (a) => {
    if (a === "cancel") return stopPicking();
    if (a === "connect") return connectAgent();
    if (!pick.target && a !== "save") return;
    if (a === "up") {
      const p = pick.target.parentElement;
      if (p && p !== document.body && p !== document.documentElement) {
        pick.trail.push(pick.target);
        retarget(p);
      }
    } else if (a === "down") {
      const c = pick.trail.pop();
      if (c) retarget(c);
    } else if (a === "similar") {
      if (!pick.similar.length) return toast("Nothing similar on this page");
      pick.similarIndex = (pick.similarIndex + 1) % pick.similar.length;
      setSelector(pick.similar[pick.similarIndex].selector);
    } else if (a === "exact") {
      pick.similarIndex = -1;
      setSelector(selectorForPick());
    } else if (a === "zap") {
      setChoice("action", "hide");
      commit();
    } else if (a === "run") runNow();
    else if (a === "ask") askAgent();
    else if (a === "stop") stopAgent();
    else if (a === "connect") connectAgent();
    else if (a === "newchat") newChat();
    else if (a === "save") commit();
  };

  const NO_PARSE = "The code didn't run. Check it for a syntax error (the console has details)";

  const runNow = () => {
    if (!validSelector(pick.selector)) return toast("That selector isn't valid");
    const els = [...document.querySelectorAll(pick.selector)].filter((e) => !e.closest("#zapper-host"));
    const out = runInPage(($(".bar .js").value || "").trim(), els);
    if (!out) return toast(NO_PARSE);
    toast(out.failed ? "Failed on " + out.failed + " of " + els.length + ": " + out.message : "Ran on " + plural(out.ran, "element"));
  };

  const commit = () => {
    const bar = $(".bar");
    const selector = (bar.querySelector(".sel").value || "").trim();
    if (!selector || !validSelector(selector)) return toast("That selector isn't valid");
    const action = pick.action;
    const scope = pick.scope === "*" ? "*" : pick.scope === "page" ? "page:" + pageKey() : "site:" + host();
    const rule = { id: uid(), scope, selector, action, enabled: true, created: new Date().toISOString(), from: location.href };
    if (action === "css") {
      rule.css = (bar.querySelector(".css").value || "").trim();
      if (!rule.css) return toast("Write some CSS first");
    }
    if (action === "attr") {
      rule.attr = (bar.querySelector(".attr").value || "").trim();
      rule.value = bar.querySelector(".value").value;
      if (!rule.attr) return toast("Name the attribute first");
    }
    if (action === "text") rule.value = bar.querySelector(".value").value;
    if (action === "js") {
      rule.code = (bar.querySelector(".js").value || "").trim();
      if (!rule.code) return toast("Write some code first");
      // Run against nothing: it only checks the code parses.
      if (!runInPage(rule.code, [])) return toast(NO_PARSE);
    }
    clearPreview();
    const n = count(selector);
    save([...load(), rule]);
    stopPicking();
    reapply();
    const verb = { hide: "Hid", remove: "Removed", css: "Styled", attr: "Changed", text: "Rewrote", js: "Scripted" }[action];
    toast(verb + " " + plural(n, "element"), () => removeRule(rule.id));
  };

  const removeRule = (id) => save(load().filter((r) => r.id !== id));

  const describe = (el) => {
    const cls = stableClasses(el).slice(0, 2).map((c) => "." + c).join("");
    const r = el.getBoundingClientRect();
    return html(el.localName + (el.id && !looksGenerated(el.id) ? "#" + el.id : "") + cls) +
      " <i>" + Math.round(r.width) + "×" + Math.round(r.height) + "</i>";
  };

  const onMove = (e) => {
    if (ours(e)) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const h = $(".hover");
    if (!el || el === document.documentElement || el === document.body || el.closest("#zapper-host")) {
      h.style.display = "none";
      return;
    }
    if (onMove.last === el && h.style.display === "block") return;
    onMove.last = el;
    const r = el.getBoundingClientRect();
    place(h, r);
    h.style.display = "block";
    const tag = h.querySelector(".tag");
    tag.innerHTML = trusted(describe(el));
    tag.classList.toggle("below", r.top < 28);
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
    const node = e.composedPath()[0] || {};
    const field = node.tagName;
    if (ours(e) && (field === "INPUT" || field === "TEXTAREA") && e.key !== "Escape") {
      const inAgent = node.closest && node.closest(".agent");
      if (e.key === "Enter" && inAgent) {
        e.preventDefault();
        act(node.classList.contains("ask") ? "ask" : node.classList.contains("model") ? "" : "connect");
      } else if (e.key === "Enter" && (field === "INPUT" || e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        act("save");
      }
      return;
    }
    const map = { Escape: "cancel", ArrowUp: "up", ArrowDown: "down", s: "similar", S: "similar", e: "exact", E: "exact", z: "zap", Z: "zap", Enter: "save" };
    const a = map[e.key];
    if (!a || HOTKEY(e) || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    e.stopPropagation();
    act(a);
  };

  const redraw = () => {
    drawMatches();
    const h = $(".hover");
    if (onMove.last && h.style.display === "block") place(h, onMove.last.getBoundingClientRect());
  };

  const startPicking = () => {
    if (pick.on) return;
    closePanel();
    ui();
    pick.on = true;
    Object.assign(pick, { target: null, trail: [], extra: [], selector: "", similar: [], similarIndex: -1 });
    agent.session = null;
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("click", onClick, true);
    for (const t of ["mousedown", "mouseup", "pointerdown", "pointerup", "auxclick", "dblclick", "contextmenu"]) window.addEventListener(t, swallow, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", redraw, true);
    window.addEventListener("resize", redraw);
    toast("Click an element to pick it");
  };

  const stopPicking = () => {
    if (!pick.on) return;
    pick.on = false;
    onMove.last = null;
    window.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("click", onClick, true);
    for (const t of ["mousedown", "mouseup", "pointerdown", "pointerup", "auxclick", "dblclick", "contextmenu"]) window.removeEventListener(t, swallow, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("scroll", redraw, true);
    window.removeEventListener("resize", redraw);
    clearPreview();
    if (agent.busy) stopAgent();
    unmarkForAgent();
    $(".hover").style.display = "none";
    $(".boxes").textContent = "";
    $(".bar").hidden = true;
  };

  // ---------- OpenCode agent ----------
  // An OpenCode agent can write a Script rule. Zapper calls the local OpenCode service over
  // HTTP (GM_xmlhttpRequest skips CORS); the agent reaches this tab through the Ardia MCP and
  // finds it by a marker attribute on the matches. The code it sends back fills the Script box,
  // and nothing runs or saves until you do.

  const AGENT_KEY = "agent";
  const agentSettings = () => Object.assign({ url: "http://127.0.0.1:40960", password: "", directory: "", model: "" }, GM_getValue(AGENT_KEY, {}));
  const saveAgentSettings = (patch) => GM_setValue(AGENT_KEY, Object.assign(agentSettings(), patch));
  const agent = { session: null, first: true, busy: false, stopped: false, models: null, token: "" };

  const oc = (method, path, body, timeout = 30000) =>
    new Promise((resolve, reject) => {
      const s = agentSettings();
      GM_xmlhttpRequest({
        method,
        url: s.url.replace(/\/$/, "") + path,
        timeout,
        headers: { authorization: "Basic " + btoa("opencode:" + s.password), "content-type": "application/json" },
        data: body ? JSON.stringify(body) : undefined,
        onload: (r) => {
          if (r.status === 401) return reject(new Error("OpenCode refused the password"));
          if (r.status >= 400) return reject(new Error("OpenCode answered " + r.status + ": " + (r.responseText || "").slice(0, 160)));
          try {
            resolve(r.responseText ? JSON.parse(r.responseText) : null);
          } catch {
            resolve(null);
          }
        },
        onerror: () => reject(new Error("Can't reach OpenCode at " + s.url)),
        ontimeout: () => reject(new Error("OpenCode didn't answer in time")),
      });
    });
  // Models and defaults come from the session folder's OpenCode config.
  const at = () => "location%5Bdirectory%5D=" + encodeURIComponent(agentSettings().directory);

  const loadModels = async () => {
    if (!agent.models) {
      const [list, def] = await Promise.all([oc("GET", "/api/model?" + at()), oc("GET", "/api/model/default?" + at())]);
      const d = def && def.data;
      agent.models = { list: (list && list.data) || [], fallback: d && d.id ? d.providerID + "/" + d.id : "" };
    }
    return agent.models;
  };
  const modelRef = (s) => {
    const i = s.indexOf("/");
    return i > 0 ? { providerID: s.slice(0, i), id: s.slice(i + 1) } : null;
  };

  const renderAgent = () => {
    const box = $(".bar .agent");
    if (!box) return;
    const s = agentSettings();
    if (!s.password || !s.directory) {
      box.innerHTML = trusted(
        '<div class="row"><span class="label">Agent</span><span class="note">Connect OpenCode to have an agent write this script.</span></div>' +
        '<div class="extra"><input class="oc-url" spellcheck="false" placeholder="Server" value="' + html(s.url) + '">' +
        '<input class="oc-dir" spellcheck="false" placeholder="Session folder (a git repo)" value="' + html(s.directory) + '">' +
        '<input class="oc-pass" type="password" placeholder="Password"><button data-a="connect">Connect</button></div>');
      return;
    }
    box.innerHTML = trusted(
      '<div class="row"><input class="ask" spellcheck="false" placeholder="' + (agent.session ? "Follow up…" : "Ask OpenCode to write it…") + '">' +
      '<input class="model" spellcheck="false" list="zapper-models" placeholder="Model" aria-label="Model"><datalist id="zapper-models"></datalist>' +
      '<button data-a="ask">Ask <kbd>↵</kbd></button></div><div class="agent-status" hidden></div>');
    const model = box.querySelector(".model");
    model.value = s.model;
    model.onchange = () => {
      saveAgentSettings({ model: model.value.trim() });
      const ref = modelRef(model.value.trim());
      if (agent.session && ref) oc("POST", "/api/session/" + agent.session + "/model", { model: ref }).catch((err) => setStatus(err.message, "error"));
    };
    loadModels()
      .then((m) => {
        const list = box.querySelector("datalist");
        if (!list) return;
        list.innerHTML = trusted(m.list.map((x) => '<option value="' + html(x.providerID + "/" + x.id) + '">' + html(x.name || x.id) + "</option>").join(""));
        if (!model.value) model.placeholder = m.fallback || "Model";
      })
      .catch((err) => setStatus(err.message, "error"));
  };

  const setStatus = (text, kind, buttons) => {
    const st = $(".bar .agent-status");
    if (!st) return;
    st.hidden = !text;
    st.className = "agent-status" + (kind ? " " + kind : "");
    st.innerHTML = trusted(
      (kind === "busy" ? '<span class="spin"></span>' : "") + '<span class="msg">' + html(text) + "</span>" +
      '<span class="spacer"></span>' + (buttons || ""));
  };

  const connectAgent = async () => {
    const box = $(".bar .agent");
    const url = box.querySelector(".oc-url").value.trim();
    const directory = box.querySelector(".oc-dir").value.trim();
    const password = box.querySelector(".oc-pass").value;
    if (!url || !directory || !password) return toast("Fill in all three");
    saveAgentSettings({ url, directory, password });
    agent.models = null;
    try {
      const m = await loadModels();
      if (!m.list.length) throw new Error("No models in that folder. Is it a git repo?");
      renderAgent();
      toast("Connected to OpenCode");
    } catch (err) {
      saveAgentSettings({ password: "" });
      toast(err.message);
    }
  };

  const unmarkForAgent = () => {
    for (const el of document.querySelectorAll("[data-zapper-ask], [data-zapper-target]")) {
      el.removeAttribute("data-zapper-ask");
      el.removeAttribute("data-zapper-target");
    }
  };

  const markForAgent = (els) => {
    unmarkForAgent();
    agent.token = agent.token || uid();
    for (const el of els) el.setAttribute("data-zapper-ask", agent.token);
    if (pick.target) pick.target.setAttribute("data-zapper-target", "");
  };

  const fence = (s) => "~~~\n" + s + "\n~~~";

  const firstPrompt = (ask, els, code) => {
    const samples = [...new Set([pick.target, ...els.slice(0, 3)].filter(Boolean))]
      .slice(0, 3)
      .map((el) => fence(el.outerHTML.length > 1500 ? el.outerHTML.slice(0, 1500) + "…" : el.outerHTML))
      .join("\n");
    return [
      "Write a Zapper script rule for a page I have open in Ardia.",
      "",
      "Page: " + document.title + " (" + location.href + ")",
      "Selector: " + pick.selector + " (" + plural(els.length, "match") + ")",
      'Every match has the attribute data-zapper-ask="' + agent.token + '"; the element I clicked also has data-zapper-target.',
      "",
      "How Zapper runs a script: the code is the body of function (el) { … }, run in the page's own JavaScript world once for each matching element, and again for matches the page adds later. this and el are the element. It must be self-contained, must not assume when it runs, and should be safe to run on many elements.",
      "",
      "Use the Ardia MCP to find my tab: it's the one at " + location.href + " where document.querySelector('[data-zapper-ask=\"" + agent.token + "\"]') exists. Inspect it as much as you need (snapshots, the DOM, the page's own JavaScript) and test your code there the way Zapper will, by calling your function for each element of document.querySelectorAll('[data-zapper-ask=\"" + agent.token + "\"]'). You may run anything in that tab. Don't touch other tabs or any files.",
      "",
      "First matches (outerHTML, trimmed):",
      samples,
      code ? "\nThe Script box already has:\n" + fence(code) : "",
      "",
      "What I want: " + ask,
      "",
      "Reply with one or two sentences on what the script does and anything to watch for, then exactly one ```js block holding only the function body.",
    ].join("\n");
  };

  const followUp = (ask, code) =>
    [
      "Follow-up: " + ask,
      "",
      'Same tab; the matches are marked data-zapper-ask="' + agent.token + '" again (selector: ' + pick.selector + ").",
      code ? "The Script box now has:\n" + fence(code) : "The Script box is empty.",
      "",
      "Reply the same way: a sentence or two, then exactly one ```js block with the whole function body.",
    ].join("\n");

  // The reply's last js block is the script; the text around it is the summary.
  const extract = (text) => {
    const blocks = [...text.matchAll(/```(?:js|javascript)?[^\n]*\n([\s\S]*?)```/g)];
    return {
      code: blocks.length ? blocks[blocks.length - 1][1].trim() : "",
      summary: text.replace(/```[\s\S]*?```/g, "").replace(/\s+/g, " ").trim(),
    };
  };

  const textOf = (m) => (m.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
  const stepOf = (m) => {
    const used = (m.content || []).filter((c) => c.type === "tool");
    const last = used[used.length - 1];
    if (!last) return "";
    const code = (last.state && last.state.input && last.state.input.code) || "";
    return /ardia/.test(code) ? "Looking at the page" : "Using " + last.name;
  };

  // Polls the session until an idle message lands after our prompt.
  const waitForAgent = async (since) => {
    const started = Date.now();
    while (!agent.stopped) {
      if (Date.now() - started > 15 * 60 * 1000) throw new Error("The agent took over 15 minutes, so Zapper stopped waiting");
      const res = await oc("GET", "/api/session/" + agent.session + "/message?order=desc&limit=40");
      const fresh = [];
      for (const m of (res && res.data) || []) {
        if (m.id === since) break;
        fresh.unshift(m);
      }
      const done = fresh.find((m) => m.type === "idle");
      const replies = fresh.filter((m) => m.type === "assistant");
      if (done) return { outcome: done.outcome, text: textOf([...replies].reverse().find((m) => textOf(m)) || {}) };
      const latest = replies[replies.length - 1];
      setStatus((latest && stepOf(latest)) || "Thinking", "busy", '<span class="note">' + plural(replies.length, "step") + '</span><button class="ghost" data-a="stop">Stop</button>');
      await new Promise((r) => setTimeout(r, 1500));
    }
    return { outcome: "stopped", text: "" };
  };

  const askAgent = async () => {
    const bar = $(".bar");
    const input = bar.querySelector(".ask");
    const ask = input ? input.value.trim() : "";
    if (agent.busy) return;
    if (!ask) return toast("Say what the script should do");
    if (!validSelector(pick.selector)) return toast("That selector isn't valid");
    const els = [...document.querySelectorAll(pick.selector)].filter((e) => !e.closest("#zapper-host"));
    if (!els.length) return toast("Nothing matches that selector");
    const s = agentSettings();
    agent.busy = true;
    agent.stopped = false;
    markForAgent(els);
    setStatus("Starting", "busy");
    try {
      const model = modelRef(bar.querySelector(".model").value.trim() || s.model || (await loadModels()).fallback);
      if (!agent.session) {
        const created = await oc("POST", "/api/session", {
          title: "Zapper · " + location.host + " · " + ask.slice(0, 60),
          location: { directory: s.directory },
          model,
        });
        agent.session = created.data.id;
        agent.first = true;
      }
      const code = (bar.querySelector(".js").value || "").trim();
      const sent = await oc("POST", "/api/session/" + agent.session + "/prompt", { text: agent.first ? firstPrompt(ask, els, code) : followUp(ask, code) });
      agent.first = false;
      input.value = "";
      input.placeholder = "Follow up…";
      const out = await waitForAgent(sent.data.id);
      if (out.outcome === "stopped") return setStatus("Stopped", "", '<button class="ghost" data-a="newchat">New chat</button>');
      const { code: js, summary } = extract(out.text);
      if (!js) return setStatus(summary || "The agent didn't send a script back (" + out.outcome + ")", "error", '<button class="ghost" data-a="newchat">New chat</button>');
      bar.querySelector(".js").value = js;
      setStatus(summary || "Done", "done", '<button class="ghost" data-a="newchat">New chat</button>');
    } catch (err) {
      setStatus(err.message, "error");
    } finally {
      agent.busy = false;
    }
  };

  const stopAgent = () => {
    agent.stopped = true;
    if (agent.session) oc("POST", "/api/session/" + agent.session + "/interrupt").catch(() => {});
  };

  const newChat = () => {
    if (agent.busy) stopAgent();
    agent.session = null;
    agent.first = true;
    renderAgent();
  };

  // ---------- rules panel ----------

  let panelOpen = false;
  const scopeLabel = (s) => (s === "*" ? "Everywhere" : s.startsWith("site:") ? s.slice(5) : "This page");
  const actionLabel = Object.fromEntries(ACTIONS);
  const oneLine = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const detail = (r) => (r.action === "css" ? oneLine(r.css) : r.action === "attr" ? r.attr + "=" + (r.value || "∅") : r.action === "text" ? "“" + r.value + "”" : r.action === "js" ? oneLine(r.code) : "");

  const renderPanel = () => {
    const p = $(".panel");
    const all = load();
    const here = all.filter((r) => inScope(r.scope));
    p.innerHTML = trusted(
      '<div class="head"><span class="title">Zapper</span><span class="sub">' + here.length + " here · " + all.length + " total</span>" +
      '<span class="spacer"></span><button class="primary" data-a="pick">Pick <kbd>⌥⇧Z</kbd></button>' +
      '<button class="ghost" data-a="close" aria-label="Close">✕</button></div>' +
      (here.length
        ? here
            .map((r) => {
              const n = count(r.selector);
              const d = detail(r);
              return '<div class="rule' + (r.enabled === false ? " off" : "") + '" data-id="' + r.id + '">' +
                '<input type="checkbox" class="switch on" aria-label="Enabled"' + (r.enabled !== false ? " checked" : "") + ">" +
                '<input class="s" value="' + html(r.selector) + '" spellcheck="false" aria-label="Selector">' +
                '<button class="danger" data-a="del">Delete</button>' +
                '<div class="meta"><span class="chip ' + r.action + '">' + actionLabel[r.action] + "</span>" +
                (d ? '<span class="detail">' + html(d) + "</span>" : "") +
                "<span>" + html(scopeLabel(r.scope)) + "</span><span>·</span><span>" + plural(n, "match") + "</span></div></div>";
            })
            .join("")
        : '<div class="empty"><b>No rules on this page</b>Press <kbd>⌥⇧Z</kbd> and click something to start.</div>') +
      '<div class="foot"><button class="ghost" data-a="export">Export</button><button class="ghost" data-a="import">Import</button></div>');
    p.onclick = (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      const a = btn.dataset.a;
      const row = btn.closest(".rule");
      if (a === "close") closePanel();
      else if (a === "pick") startPicking();
      else if (a === "export") exportRules();
      else if (a === "import") importRules();
      else if (a === "del" && row) {
        const old = load();
        removeRule(row.dataset.id);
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
    const p = shadow && shadow.querySelector(".panel");
    if (p) p.hidden = true;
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
