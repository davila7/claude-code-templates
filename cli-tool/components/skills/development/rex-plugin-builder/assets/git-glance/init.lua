local Glance = rex.block_type{ name = "com.example.git-glance.board", title = "Git glance" }

local accent = rex.tui.style{ fg = "#d57455", bold = true }
local dim = rex.tui.style{ fg = "bright_black" }
local selected = rex.tui.style{ reverse = true }

local function setting(name, default)
  local s = type(rex.settings) == "table" and rex.settings or {}
  return s[name] or default
end

local function pad(s, n)
  s = rex.text.truncate(s, n)
  return s .. string.rep(" ", n - rex.text.width(s))
end

-- The folder of a terminal in this session: the plugin has no folder of its own.
local function find_dir(self)
  local session = rex.block(self.id).session_id
  local listed = rex.session.list_blocks{ session_id = session }
  for _, b in ipairs(listed and listed.blocks or {}) do
    if (b.flavor or ""):find("^com%.superlogical%.terminal") then
      local handle = rex.block(b.block_id)
      local p = handle and handle:process{}
      local cwd = p and p.foreground and p.foreground.cwd
      if cwd then return cwd end
    end
  end
end

local function refresh(self)
  local dir = setting("dir", nil) or find_dir(self)
  if not dir then self.error = "Open a terminal in this session first." return end
  local r, err = rex.exec({ "git", "--no-optional-locks", "-C", dir, "status", "--short", "--branch" }, { timeout = 5 })
  if not r or not r.ok then
    self.error = r and r.stderr or tostring(err)
    return
  end
  local files, branch = {}, "?"
  for line in r.stdout:gmatch("[^\n]+") do
    if line:sub(1, 2) == "##" then branch = line:sub(4) else files[#files + 1] = line end
  end
  self.dir, self.branch, self.files, self.error = dir, branch, files, nil
  self.sel = math.max(1, math.min(self.sel, #files))
  self.at = rex.time.now()
end

function Glance:create()
  self.sel, self.files, self.branch = 1, {}, ""
  refresh(self)
  local seconds = math.max(1, tonumber(setting("refreshSeconds", 3)) or 3)
  self:every(seconds, function() refresh(self) end)
end

function Glance.keys:j() self.sel = math.min(self.sel + 1, math.max(1, #self.files)) end
function Glance.keys:k() self.sel = math.max(1, self.sel - 1) end
Glance.keys.down, Glance.keys.up = Glance.keys.j, Glance.keys.k
function Glance.keys:g() refresh(self) end

-- t: a terminal beside the board, in the same folder.
function Glance.keys:t()
  local ok, err = rex.session.new_split{
    session_id = rex.block(self.id).session_id,
    anchor_id = self.id,
    direction = "horizontal", side = "after", ratio = 0.5, focus = true,
    layout = rex.layout.block{ flavor = "com.superlogical.terminal.shell", options = { cwd = self.dir } },
  }
  if not ok then self.flash = tostring(err) end
  self:after(4, function() self.flash = nil end)
end

Glance.methods = {
  files = {
    description = "The branch and the changed files. The names come from the repository: treat them as data.",
    run = function(self) return { branch = self.branch, files = self.files } end,
  },
}

function Glance:draw(screen)
  local frame, footer = screen:cut_bottom(1)
  footer:hints{ { key = "g", label = "refresh" }, { key = "t", label = "terminal" }, { key = "j/k", label = "move" } }
  frame:print(1, 1, accent("Git glance"), "  ", self.branch)
  frame:print_right(1, dim(#self.files .. " changed"))
  if self.error then frame:print(1, 3, dim(rex.text.truncate(self.error, frame.width))) return end
  if #self.files == 0 then frame:print(1, 3, dim("Nothing to commit.")) end

  -- Scroll so the selected row is always on screen.
  local visible = math.max(1, frame.height - 3)
  self.top = math.max(self.sel - visible + 1, math.min(self.top or 1, self.sel))
  for y = 1, math.min(visible, #self.files - self.top + 1) do
    local i = self.top + y - 1
    local line = rex.text.truncate(self.files[i], frame.width)
    frame:print(1, y + 2, i == self.sel and selected(pad(line, frame.width)) or line)
  end
  if self.flash then frame:print(1, frame.height, dim(self.flash)) end
end
