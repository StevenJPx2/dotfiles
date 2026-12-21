# Userscripts

## Zapper (`zapper.user.js`)

Pick an element, or every element like it, and hide, remove, restyle or edit
it on this page, this site or every site. Runs in Tampermonkey.

| Key | Does |
|---|---|
| Alt+Shift+Z | Start or stop picking |
| Alt+Shift+R | Rules that apply to this page (toggle, edit selector, delete, export, import) |
| Click / Shift-click | Pick an element / add or remove one more |
| ↑ / ↓ | Parent / back down |
| S / E | Cycle broader "similar" selectors / back to the exact one |
| Z | Hide what's selected and save |
| Enter / Esc | Save / quit |

The bar's action menu has Hide, Remove, CSS, Attribute and Text, and its
scope menu has This site, This page and Everywhere. Style, Attribute and Text
preview on every match as you type, and Esc puts the page back.

The When row limits a rule to a media query: Always, the window's current
width or narrower (≤), current width or wider (≥), or Custom (any query, e.g.
`(max-width: 768px)` or `(prefers-color-scheme: dark)`). Hide and Style rules
are wrapped in `@media`, so they switch as the window resizes. Attribute and
Text rules apply while the query matches and restore the original when it
stops; Remove can't be undone until a reload. Hide and CSS rules are a
single `<style>` injected at document-start, so nothing flashes; Remove,
Attribute and Text re-run as the page changes.

Selectors skip generated class names (`css-1x2y3z`, `sc-…`, `GrFgy`) and
prefer ids and `data-*`/`aria-*` attributes, because those survive a
site's next deploy.

### Rules

Rules live in Tampermonkey's storage. **Export** in the rules panel downloads
`zapper-rules.json`; copy it over `zapper-rules.json` here to keep it in
dotfiles, and **Import** merges a file back in (by rule id).

### Installing or updating

The Tampermonkey Editors MCP can't write scripts here (405), so install from
a local link: serve this folder, open the file in Ardia, and click Install or
Update on Tampermonkey's page.

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory configs/userscripts &
open -a Ardia http://127.0.0.1:8765/zapper.user.js
```

Bump `@version` first, or Tampermonkey won't offer the update.
