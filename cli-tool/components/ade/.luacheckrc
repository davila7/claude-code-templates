-- luacheck config for ADE plugins (scripts/validate_ade_plugins.py, ade-validate.yml).
-- Rex Server runs plugins on Lua 5.1 (GopherLua) with the `rex` global.
std = "lua51"
read_globals = { "rex" }
max_line_length = false
-- Block callbacks are methods: an unused `self` or event argument is normal.
self = false
unused_args = false
