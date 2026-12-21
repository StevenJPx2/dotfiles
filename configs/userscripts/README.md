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

The bar's action row has Hide, Remove, Style, Attribute, Text and Script, and
its scope row has This site, This page and Everywhere. Hide and Style rules
are a single `<style>` injected at document-start, so nothing flashes; the
others re-run as the page changes. Style, Attribute and Text preview on every
match as you type, and Esc puts the page back.

**Style** is CSS nested under the selector, so it can hold plain
declarations, any number of `@media`/`@supports` blocks and nested selectors.
Every declaration gets `!important`.

```css
color: crimson;
@media (max-width: 800px) { display: none }
@media (prefers-color-scheme: dark) { color: pink }
&:hover { opacity: 0.6 }
```

**Script** is a function body run in the page itself (so page globals are
there), once for each match and for matches added later, with the element as
`el`. It goes in through `GM_addElement`, which gets past a site's CSP.
**Run now** tries it without saving. Scripts can't be undone; disabling one
stops it running on new elements, and a reload clears what it already did.

### Asking an agent to write a Script

The Script action has an **Ask** field. An OpenCode agent gets the page,
the selector, samples of the matches and your request, then uses the Ardia
MCP to inspect and test in your tab. Its script fills the box with a short
note; you read it, **Run now** and **Save**. Ask again to follow up in the
same session, or **New chat** to start over. Pick any model OpenCode offers;
Zapper remembers the last one.

Zapper talks to the OpenCode service that launchd keeps running
(`configs/launchd/xyz.stjhn.opencode.plist`, port 40960). The first time,
it asks for:

- **Server**: `http://127.0.0.1:40960`
- **Session folder**: a git repo for the agent's sessions, e.g.
  `~/.local/share/zapper-agent` (`mkdir -p … && git init`); OpenCode only
  lists models for a folder that's a project
- **Password**: `$OPENCODE_SERVER_PASSWORD` from `secrets.fish`

They're kept in Tampermonkey's storage. Sessions show up in OpenCode under
that folder. See [ADR 0001](docs/adr/0001-zapper-calls-opencode-directly.md).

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
