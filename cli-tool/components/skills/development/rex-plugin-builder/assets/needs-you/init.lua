local Panel = rex.block_type{ name = "com.example.needs-you.panel", title = "Needs you" }

local accent = rex.tui.style{ fg = "#d57455", bold = true }
local dim = rex.tui.style{ fg = "bright_black" }
local green = rex.tui.style{ fg = "bright_green" }
local ORDER = { blocked = 1, error = 2, working = 3, done = 4 }
local MARK = { blocked = "!", error = "x", working = "*", done = "+" }
local WORD = { blocked = "needs you", error = "failed", working = "working", done = "done" }

local function session(self) return rex.block(self.id).session_id end

local function set_label(self, id, label)
  rex.session.set_block_label{ session_id = session(self), block_id = id, label = label }
end

-- The most urgent status a terminal reports, or nil when no program reports one.
local function state_of(handle)
  local status = handle:program_status{}
  local best
  for _, r in ipairs(status and status.records or {}) do
    if ORDER[r.state] and (not best or ORDER[r.state] < ORDER[best]) then best = r.state end
  end
  return best
end

local function folder(handle)
  local p = handle:process{}
  local cwd = p and p.foreground and p.foreground.cwd or ""
  return cwd:match("([^/]+)/?$") or "terminal"
end

-- Names replaced by NEEDS YOU are kept in self.state, so they come back even after a reload.
local function scan(self)
  local listed = rex.session.list_blocks{ session_id = session(self) }
  if not listed then return end
  local rows, names = {}, {}
  for _, b in ipairs(listed.blocks or {}) do
    if (b.flavor or ""):find("^com%.superlogical%.terminal") then
      local handle = rex.block(b.block_id)
      local state = state_of(handle)
      local old = self.names[b.block_id]
      if state then rows[#rows + 1] = { id = b.block_id, state = state, name = folder(handle) } end
      if state == "blocked" then
        names[b.block_id] = old or (b.label ~= "" and b.label) or "shell"
        if not old then set_label(self, b.block_id, "NEEDS YOU") end
      elseif old then
        set_label(self, b.block_id, old)
      end
    end
  end
  table.sort(rows, function(a, b)
    if a.state ~= b.state then return ORDER[a.state] < ORDER[b.state] end
    return a.id < b.id
  end)
  self.names, self.state.names = names, names
  -- The selection follows the agent, not the position.
  local current = self.rows[self.sel] and self.rows[self.sel].id
  self.rows, self.sel = rows, 1
  for i, r in ipairs(rows) do if r.id == current then self.sel = i end end
end

function Panel:create()
  self.rows, self.sel = {}, 1
  self.names = self.state.names or {}
  self:after(0.1, function() scan(self) end)
end

Panel.on["terminal.program_status_changed"] = function(self) scan(self) end
Panel.on["terminal.program_status_removed"] = function(self) scan(self) end

function Panel.keys:j() self.sel = math.max(1, math.min(self.sel + 1, #self.rows)) end
function Panel.keys:k() self.sel = math.max(1, self.sel - 1) end
Panel.keys.enter = function(self)
  local row = self.rows[self.sel]
  if row then rex.session.focus_block{ session_id = session(self), block_id = row.id } end
end

Panel.methods = {
  waiting = {
    description = "The coding agents in this session that are waiting for a person: folder and block.",
    run = function(self)
      local out = {}
      for _, r in ipairs(self.rows) do
        if r.state == "blocked" then out[#out + 1] = { folder = r.name, block_id = r.id } end
      end
      return { count = #out, agents = out }
    end,
  },
}

function Panel:draw(screen)
  local frame, footer = screen:cut_bottom(1)
  footer:hints{ { key = "enter", label = "go there" }, { key = "j/k", label = "move" } }
  frame:print(1, 1, accent("Needs you"))
  if #self.rows == 0 then frame:print(1, 3, dim("No agents yet.")) return end
  for i, r in ipairs(self.rows) do
    local paint = r.state == "blocked" and accent or r.state == "done" and green or dim
    frame:print(1, i + 2, i == self.sel and "> " or "  ", paint(MARK[r.state] .. " " .. r.name))
    frame:print_right(i + 2, paint(WORD[r.state]))
  end
end
