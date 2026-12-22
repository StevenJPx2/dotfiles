// A turn that ends by handing the user a page to look at (a local dev server,
// a deploy preview, an HTML file the agent wrote) should show it in a
// terminal-browser split beside the conversation. terminal-browser has none of
// the user's logins, so pages behind a sign-in stay in Ardia. Code admits only
// a closing message that names a URL or an HTML file; the judge decides the rest.
const PAGE = /\bhttps?:\/\/\S+|\b(localhost|127\.0\.0\.1|0\.0\.0\.0):\d+|\S+\.html?\b/i;

export default {
  schema_version: 2,
  id: "terminal-browser-preview",
  name: "Show previews in terminal-browser",
  on: "turn_end",
  steps: [
    {
      id: "preview",
      question: "Does the agent's closing message point the user at a page that shows the result of this turn's work, such as a local dev server, a deploy or PR preview URL, a Storybook, or an HTML file it wrote, which opens without signing in? Answer no for pages that need the user's logins (Gmail, Google Docs, GitHub, Jira, Slack, admin dashboards, anything private), for links that are only references or sources, and when the agent already opened the page with terminal-browser this turn.",
      yes_at_or_above: 0.7,
      minimum_confidence: 0.4,
    },
  ],
  then: {
    delivery: "resume",
    text: "Chauffeur: Show the user that preview beside the conversation. Run `terminal-browser open <url-or-html-path> --split right --size 0.45` from the shell tool; it splits the tmux pane OpenCode runs in. Don't type it into OpenCode's own terminal panel: the page doesn't render there. Then tell them it's open on the right. terminal-browser has none of their logins, so skip pages that need signing in.",
    skill: "terminal-browser",
  },
  cooldown_seconds: 300,
  admit(facts) {
    return facts.session_kind === "top_level" && PAGE.test(facts.summary || "");
  },
};
