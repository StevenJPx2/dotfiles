-- tmux: ~/.config/tmux/tmux.conf:36
rex.bind("ctrl+l", "pane.send_key", { key = "ctrl+l" })

-- kitty: ~/.config/kitty/kitty.conf scrollback
rex.bind("shift+pageup", "client.scroll.page_up")
rex.bind("shift+pagedown", "client.scroll.page_down")
rex.bind("shift+home", "client.scroll.top")
rex.bind("shift+end", "client.scroll.bottom")

-- Browser panes on shift+cmd+b: https://github.com/acoyfellow/rexweb
-- Its install.sh adds the module, so skip it on machines without it.
local ok, rexweb = pcall(function() return require("rexweb") end)
if ok then rexweb.setup{} end
