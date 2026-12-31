## Homebrew (must come first for Apple Silicon)
if test -d /opt/homebrew/bin
  fish_add_path /opt/homebrew/bin
end

## Env vars
if command -q nvim
  set -gx EDITOR (command -s nvim)
else
  set -gx EDITOR vi
end
set -gx VISUAL $EDITOR
set -gx NVM_DIR "$HOME/.nvm"
set -gx GIT_EDITOR $EDITOR
set -gx SKIM_DEFAULT_COMMAND "fd --type f || git ls-tree -r --name-only HEAD || rg --files || find ."
set -gx OPENCODE_EXPERIMENTAL_CODE_MODE 1
set -gx RUSTC_WRAPPER "sccache"

# Keep the Anthropic auth plugin aligned with the installed Claude Code CLI.
if command -q claude
  # Capped: claude --version can hang, and every login shell (launchd jobs too) waits on it.
  set -l claude_version (timeout 2 claude --version 2>/dev/null | string match -r '^[0-9]+\.[0-9]+\.[0-9]+')
  if test (count $claude_version) -gt 0
    set -gx ANTHROPIC_CLAUDE_CODE_VERSION $claude_version[1]
  end
end

if test -f "$HOME/.cargo/env.fish"
  source "$HOME/.cargo/env.fish"
end
set -q XDG_CONFIG_HOME || set XDG_CONFIG_HOME "$HOME/.config"

## Path appends

fish_add_path ~/go/bin
fish_add_path ~/.local/bin


for file in $XDG_CONFIG_HOME/fish/aliases/*.fish
  source $file
end

for file in $XDG_CONFIG_HOME/fish/functions/*.fish
  source $file
end

## Load secrets
if test -r $XDG_CONFIG_HOME/fish/secrets.fish
  source $XDG_CONFIG_HOME/fish/secrets.fish
end

## end

if command -q zoxide
  zoxide init fish | source
end
if command -q starship
  starship init fish | source
end
if command -q direnv
  direnv hook fish | source
end
if command -q fzf
  fzf --fish | source
end
if command -q gowall
  gowall completion fish | source
end
if command -q sk
  sk --shell fish | source
end
