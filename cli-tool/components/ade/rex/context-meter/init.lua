-- Context Meter: one row per Claude Code session active on this machine, with
-- how full its context window is, how much of the prompt came from cache and
-- the model. Reads the session transcripts Claude Code keeps under
-- ~/.claude/projects (only the tail of each file). Enter focuses the terminal
-- that runs the session. Needs Rex Server 1.1 or later (Lua block types).

local Meter = rex.block_type{ name = "com.aitmpl.context-meter.meter", title = "Context" }

local dim = rex.tui.style{ fg = "bright_black" }
local bold = rex.tui.style{ bold = true }
local accent = rex.tui.style{ fg = "#d57455", bold = true }
local warn = rex.tui.style{ fg = "#d57455", bold = true }
local ok_style = rex.tui.style{ fg = "bright_green" }
local selected = rex.tui.style{ reverse = true }

local HOME = os.getenv("HOME") or ""

local function settings() return type(rex.settings) == "table" and rex.settings or {} end
local function setting_number(name, default, min, max)
  local v = tonumber(settings()[name])
  if not v then return default end
  return math.max(min, math.min(max, v))
end

local function expand(path)
  if type(path) ~= "string" or path == "" then return nil end
  if path:sub(1, 2) == "~/" then return HOME .. path:sub(2) end
  return path
end

local function projects_dir()
  local d = expand(settings().projectsDir)
  if d then return d end
  local cfg = os.getenv("CLAUDE_CONFIG_DIR")
  if cfg and cfg ~= "" then return cfg .. "/projects" end
  return HOME .. "/.claude/projects"
end

local function exec_opts()
  local opts = { timeout = 10 }
  local ok, path = pcall(rex.exec.login_path)
  if ok and type(path) == "string" and path ~= "" then opts.env = { PATH = path } end
  return opts
end

local function pad(s, n)
  local w = rex.text.width(s)
  if w >= n then return rex.text.truncate(s, n) end
  return s .. string.rep(" ", n - w)
end

local function decode(line)
  local ok, v = pcall(rex.json.decode, line)
  if ok and type(v) == "table" then return v end
  return nil
end

-- The last `bytes` of a file, starting at a whole line.
local function tail(path, bytes)
  local f = io.open(path, "rb")
  if not f then return nil end
  local size = f:seek("end") or 0
  local start = math.max(0, size - bytes)
  f:seek("set", start)
  local text = f:read("*a") or ""
  f:close()
  if start > 0 then text = text:gsub("^[^\n]*\n", "") end
  return text
end

local function recent_transcripts(hours)
  local r = rex.exec({ "find", projects_dir(), "-maxdepth", "2", "-type", "f", "-name", "*.jsonl",
    "-mmin", "-" .. tostring(math.floor(hours * 60)) }, exec_opts())
  local files = {}
  if r and r.ok then
    for line in r.stdout:gmatch("[^\n]+") do files[#files + 1] = line end
  end
  return files
end

-- What the transcript says about the session's latest model call.
local function read_session(path)
  local text = tail(path, 512 * 1024)
  if not text then return nil end
  local s = { path = path }
  for line in text:gmatch("[^\n]+") do
    local o = decode(line)
    if o then
      if type(o.cwd) == "string" then s.cwd = o.cwd end
      if type(o.gitBranch) == "string" and o.gitBranch ~= "" and o.gitBranch ~= "HEAD" then s.branch = o.gitBranch end
      if type(o.sessionId) == "string" then s.id = o.sessionId end
      if type(o.timestamp) == "string" then s.at = o.timestamp end
      local m = o.message
      if o.type == "assistant" and not o.isSidechain and type(m) == "table" and type(m.usage) == "table"
          and m.model ~= "<synthetic>" then
        local u = m.usage
        local input = tonumber(u.input_tokens) or 0
        local read = tonumber(u.cache_read_input_tokens) or 0
        local wrote = tonumber(u.cache_creation_input_tokens) or 0
        local prompt = input + read + wrote
        if prompt > 0 then
          s.tokens = prompt + (tonumber(u.output_tokens) or 0)
          s.cache = read / prompt
          s.model = type(m.model) == "string" and m.model or nil
        end
      end
    end
  end
  if not s.tokens then return nil end
  return s
end

local function short_model(m)
  if not m then return "?" end
  return (m:gsub("^claude%-", ""):gsub("%-%d%d%d%d%d%d%d%d$", ""))
end

local function window_for(tokens)
  local w = setting_number("contextWindow", 200000, 1000, 10000000)
  -- A session past the configured window runs with a larger one (1M).
  if tokens > w and w < 1000000 then w = 1000000 end
  return w
end

local function age(ts)
  local t = ts and rex.time.parse(ts)
  if not t then return "" end
  local s = math.max(0, math.floor(rex.time.now() - t))
  if s < 60 then return s .. "s" end
  if s < 3600 then return math.floor(s / 60) .. "m" end
  return math.floor(s / 3600) .. "h"
end

-- Terminals in this session, with the folder of their foreground program.
local function terminals(self)
  local me = rex.block(self.id)
  local out = {}
  local listed = rex.session.list_blocks{ session_id = me.session_id }
  for _, b in ipairs(listed and listed.blocks or {}) do
    if b.block_id ~= self.id and (b.flavor or ""):find("^com%.superlogical%.terminal") then
      local handle = rex.block(b.block_id)
      local p = handle and handle:process{}
      local fg = p and p.foreground or {}
      out[#out + 1] = { block_id = b.block_id, label = b.label or "", cwd = fg.cwd, name = fg.name or fg.argv0 or "" }
    end
  end
  return out
end

local function scan(self)
  local rows = {}
  local terms = terminals(self)
  for _, path in ipairs(recent_transcripts(setting_number("activeHours", 12, 0.1, 720))) do
    local s = read_session(path)
    if s then
      s.window = window_for(s.tokens)
      s.percent = math.floor(s.tokens * 100 / s.window + 0.5)
      s.project = s.cwd and (s.cwd:match("([^/\\]+)[/\\]*$") or s.cwd) or "?"
      -- A terminal whose foreground program is claude wins over one running node.
      local matches, claude = {}, {}
      for _, t in ipairs(terms) do
        if t.cwd and s.cwd and t.cwd == s.cwd then
          if t.name:find("claude") then claude[#claude + 1] = t
          elseif t.name:find("node") then matches[#matches + 1] = t end
        end
      end
      local pick = #claude > 0 and claude or matches
      if pick[1] then
        s.block_id, s.label = pick[1].block_id, pick[1].label
        s.is_claude = #claude > 0
        s.ambiguous = #pick > 1
      end
      rows[#rows + 1] = s
    end
  end
  -- Several sessions in the same folder map to the same terminal: the match is a guess.
  local per_block = {}
  for _, r in ipairs(rows) do if r.block_id then per_block[r.block_id] = (per_block[r.block_id] or 0) + 1 end end
  for _, r in ipairs(rows) do if r.block_id and per_block[r.block_id] > 1 then r.ambiguous = true end end
  table.sort(rows, function(a, b) return (a.at or "") > (b.at or "") end)
  local before = self.rows[self.sel] and self.rows[self.sel].path
  self.rows = rows
  self.sel = math.max(1, math.min(self.sel, #rows))
  for i, r in ipairs(rows) do if r.path == before then self.sel = i break end end
end

local function flash(self, text)
  self.flash = text
  self:after(4, function() self.flash = nil end)
end

function Meter:create()
  self.rows = {}
  self.sel = 1
  scan(self)
  self:every(setting_number("refreshSeconds", 5, 1, 300), function() scan(self) end)
end

function Meter.keys:j() if self.sel < #self.rows then self.sel = self.sel + 1 end end
function Meter.keys:k() if self.sel > 1 then self.sel = self.sel - 1 end end
Meter.keys.down = Meter.keys.j
Meter.keys.up = Meter.keys.k
function Meter.keys:g() scan(self) end

-- Focus a terminal of this session. One without a pane (detached: its pane was
-- closed and the program kept running) is first placed beside this block.
local function focus_terminal(self, block_id)
  local session = rex.block(self.id).session_id
  local listed = rex.session.list_blocks{ session_id = session }
  for _, b in ipairs(listed and listed.blocks or {}) do
    if b.block_id == block_id and b.placement == "detached" then
      local moved, err = rex.session.move_block{
        session_id = session, block_id = block_id, anchor_block_id = self.id, side = "before",
      }
      if not moved then return nil, err end
    end
  end
  return rex.session.focus_block{ session_id = session, block_id = block_id }
end

Meter.keys.enter = function(self)
  local row = self.rows[self.sel]
  if not row then return end
  if not row.block_id then flash(self, "No terminal in this Rex session runs that session") return end
  local ok, err = focus_terminal(self, row.block_id)
  if not ok then flash(self, "Could not focus: " .. tostring(err)) end
end

-- c: type /compact into the session's terminal without pressing Enter, so you send it.
function Meter.keys:c()
  local row = self.rows[self.sel]
  if not row or not row.block_id then flash(self, "No terminal in this Rex session runs that session") return end
  if not row.is_claude or row.ambiguous then
    flash(self, "Not sure which terminal runs this session: type /compact there yourself")
    return
  end
  local handle = rex.block(row.block_id)
  local ok, err = handle:input{ parts = { { paste = "/compact" } } }
  if ok then flash(self, "Typed /compact in " .. row.project .. ": press Enter there to send it")
  else flash(self, "Could not type: " .. tostring(err)) end
end

local function public_row(r)
  return {
    session_id = r.id, project = r.project, cwd = r.cwd, branch = r.branch, model = r.model,
    tokens = r.tokens, window = r.window, percent = r.percent,
    cache_hit = r.cache and math.floor(r.cache * 100 + 0.5) or nil,
    last_activity = r.at, terminal_block_id = r.block_id, terminal_label = r.label,
  }
end

local function list(self, min_percent)
  scan(self)
  local out = {}
  for _, r in ipairs(self.rows) do
    if not min_percent or r.percent >= min_percent then out[#out + 1] = public_row(r) end
  end
  return out
end

Meter.methods = {
  usage = {
    description = "Claude Code sessions active on this machine, newest first: project folder, branch, model, tokens in the context, window, percent used, cache hit percent and the Rex terminal that runs it.",
    run = function(self) return { sessions = list(self) } end,
  },
  near_limit = {
    description = "Only the sessions whose context is at or above warnPercent (80 by default), which will compact soon.",
    run = function(self) return { sessions = list(self, setting_number("warnPercent", 80, 1, 100)) } end,
  },
}

local function bar(percent, width)
  local filled = math.max(0, math.min(width, math.floor(percent * width / 100 + 0.5)))
  return string.rep("█", filled) .. string.rep("░", width - filled)
end

local function k(n)
  if n >= 1000000 then return string.format("%.1fM", n / 1000000) end
  return string.format("%dk", math.floor(n / 1000 + 0.5))
end

function Meter:draw(screen)
  local frame, footer = screen:cut_bottom(1)
  footer:hints{
    { key = "enter", label = "focus" },
    { key = "c", label = "type /compact" },
    { key = "j/k", label = "move" },
    { key = "g", label = "refresh" },
  }
  frame:print(1, 1, accent("Context"), "  ", dim(#self.rows .. " active session" .. (#self.rows == 1 and "" or "s")))
  if #self.rows == 0 then
    frame:print(1, 3, dim("No Claude Code session wrote to " .. projects_dir() .. " in the last "
      .. setting_number("activeHours", 12, 0.1, 720) .. " h."))
    return
  end
  local warn_at = setting_number("warnPercent", 80, 1, 100)
  local width = frame.width
  local visible = math.max(1, frame.height - 3)
  self.top = self.top or 1
  if self.sel < self.top then self.top = self.sel end
  if self.sel >= self.top + visible then self.top = self.sel - visible + 1 end
  local y = 3
  for i = self.top, math.min(#self.rows, self.top + visible - 1) do
    local r = self.rows[i]
    local name = pad(r.project .. (r.branch and (" · " .. r.branch) or ""), 32)
    local pct = string.format("%3d%%", r.percent)
    local used = pad(k(r.tokens) .. "/" .. k(r.window), 11)
    local cache = r.cache and string.format("cache %3d%%", math.floor(r.cache * 100 + 0.5)) or "cache   —"
    local tail_text = pad(short_model(r.model), 14) .. " " .. pad(r.label or "", 10)
    local when = age(r.at)
    if i == self.sel then
      frame:print(1, y, selected(pad(name .. " " .. bar(r.percent, 10) .. " " .. pct .. "  " .. used .. " " .. cache .. "  " .. tail_text, width - #when - 1)), " ", dim(when))
    else
      local style = r.percent >= warn_at and warn or ok_style
      frame:print(1, y, name, " ", style(bar(r.percent, 10)), " ", style(pct), "  ", used, " ", dim(cache), "  ", dim(tail_text))
      frame:print_right(y, dim(when))
    end
    y = y + 1
  end
  if self.flash then frame:print(1, frame.height, bold(self.flash)) end
end
