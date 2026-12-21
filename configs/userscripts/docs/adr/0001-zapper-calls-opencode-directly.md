# Zapper calls the OpenCode service directly

Zapper's Script action can ask an agent to write the script. The userscript sends the request straight to the OpenCode service launchd already runs (port 40960, password-protected), using `GM_xmlhttpRequest`, which skips the browser's CORS checks. The agent works in that service's session, uses the Ardia MCP configured there to find the tab by a `data-zapper-ask` marker on the matches, and replies with one `js` block that Zapper puts in the Script box.

We considered a small local helper that would launch `claude -p` or `codex exec` and relay results to Zapper. We didn't build it: OpenCode is the only agent in use, its service is already always on, its HTTP API covers sessions, models, prompts and interrupts, and Ardia's MCP is already set up there. A helper would be one more daemon and one more secret for no new ability.

## Consequences

- Zapper holds the OpenCode password in Tampermonkey's storage. Any script that Tampermonkey runs with Zapper's storage could read it, so only Zapper uses that storage.
- Zapper depends on OpenCode's `/api` routes (`session`, `session/{id}/prompt`, `session/{id}/message`, `session/{id}/interrupt`, `model`, `model/default`). If they change, the Ask field breaks while hand-written scripts keep working.
- OpenCode only lists models for a folder that's a project, so agent sessions need their own git-initialised folder.
