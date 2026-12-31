-- Makes Rex's terminal look like configs/kitty/kitty.conf.
-- Rex.app keeps these in macOS preferences, so init.lua can't set them. Run:
--   rex do ~/.config/rex/appearance.lua
-- Needs Rex.app open with Settings > General > Remote Control on.
local home = os.getenv("HOME")

local function apply(name, args)
  local ok, err = rex.client.queue(name, args)
  if err ~= nil then error(name .. ": " .. tostring(err), 0) end
end

local function set(name, value)
  apply("client.setting." .. name, { value = value })
end

-- kitty stays dark whatever the system appearance is
set("interface.appearance.scheme", "dark")
apply("client.theme.import", { path = home .. "/.config/rex/themes/Gruvbox Kitty" })
set("themes.dark.extended_palette", false)

set("terminal.typography.font", "Hack Nerd Font Mono")
set("terminal.typography.size", 13)
set("terminal.advanced_fonts.character_spacing", "-5%")
set("terminal.advanced_fonts.smoothing", true)

set("terminal.colors.contrast", false)
set("terminal.colors.palette", false)
set("terminal.colors.bold_bright", "off")
set("terminal.colors.display_p3", false)

set("terminal.cursor.style", "block")
set("terminal.cursor.blink", "custom")
set("terminal.cursor.interval", 500)
set("terminal.cursor.shaders", false)

set("terminal.selection.foreground", "theme")
set("terminal.selection.background", "theme")
set("terminal.selection.corners", false)
set("terminal.selection.copy_on_select", true)

set("interface.animation.style", "off")
set("interface.active_panes.active_border_animation", "off")
set("interface.panes.headers", "hidden")
set("interface.pane_padding.horizontal", 3)
set("interface.pane_padding.vertical", 6)
set("interface.pane_padding.color", "off")

-- Window transparency is experimental and has no action, so write the
-- preferences. Rex.app reads them when it launches.
local function default(key, kind, value)
  local r, err = rex.exec{ "defaults", "write", "com.superlogical.rex", key, kind, value }
  if r == nil or not r.ok then error(key .. ": " .. tostring(err or "defaults write failed"), 0) end
end

default("rex.developer-mode-enabled", "-bool", "true")
default("Workspace.experiments.isAdvancedAppearanceEnabled", "-bool", "true")
default("Workspace.usesAdvancedCustomization", "-bool", "true")
default("Workspace.windowTransparencyPercent", "-float", "10")
