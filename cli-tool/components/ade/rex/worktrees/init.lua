-- Worktrees: the git worktrees of a repository with their branch, uncommitted
-- changes, ahead/behind and open pull request. Enter opens a coding agent in
-- a split inside that worktree; n creates a worktree for a new branch.
-- Needs Rex Server 1.1 or later (Lua block types) and git; gh for PRs.

local Trees = rex.block_type{ name = "com.aitmpl.worktrees.list", title = "Worktrees" }

local dim = rex.tui.style{ fg = "bright_black" }
local bold = rex.tui.style{ bold = true }
local accent = rex.tui.style{ fg = "#d57455", bold = true }
local green = rex.tui.style{ fg = "bright_green" }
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

local function exec_opts(timeout)
  local opts = { timeout = timeout or 15 }
  local ok, path = pcall(rex.exec.login_path)
  if ok and type(path) == "string" and path ~= "" then opts.env = { PATH = path } end
  return opts
end

local function git(dir, args, timeout)
  local argv = { "git", "-C", dir }
  for _, a in ipairs(args) do argv[#argv + 1] = a end
  return rex.exec(argv, exec_opts(timeout))
end

local function pad(s, n)
  local w = rex.text.width(s)
  if w >= n then return rex.text.truncate(s, n) end
  return s .. string.rep(" ", n - w)
end

local function agent_argv()
  local a = settings().agent
  if type(a) == "string" and a ~= "" then return { a } end
  if type(a) == "table" and #a > 0 then
    local out = {}
    for _, v in ipairs(a) do if type(v) == "string" then out[#out + 1] = v end end
    if #out > 0 then return out end
  end
  return { "claude" }
end

-- The repository: the block's own option, the repoDir setting, or the folder
-- of the first terminal in this session that is inside a git repository.
local function find_repo(self)
  local candidates = {}
  if type(self.options) == "table" and type(self.options.dir) == "string" then candidates[#candidates + 1] = expand(self.options.dir) end
  local s = expand(settings().repoDir)
  if s then candidates[#candidates + 1] = s end
  local me = rex.block(self.id)
  local listed = rex.session.list_blocks{ session_id = me.session_id }
  for _, b in ipairs(listed and listed.blocks or {}) do
    if (b.flavor or ""):find("^com%.superlogical%.terminal") then
      local handle = rex.block(b.block_id)
      local p = handle and handle:process{}
      if p and p.foreground and p.foreground.cwd then candidates[#candidates + 1] = p.foreground.cwd end
    end
  end
  for _, dir in ipairs(candidates) do
    -- The main worktree's top folder, even when dir is inside a linked worktree.
    local r = git(dir, { "rev-parse", "--path-format=absolute", "--git-common-dir" }, 5)
    if r and r.ok then
      local common = r.stdout:gsub("%s+$", "")
      local top = common:gsub("[/\\]%.git$", "")
      if top ~= common then return top end
      local t = git(dir, { "rev-parse", "--show-toplevel" }, 5)
      if t and t.ok then return (t.stdout:gsub("%s+$", "")) end
    end
  end
  return nil
end

local function parse_worktrees(text)
  local list, cur = {}, nil
  for line in (text .. "\n"):gmatch("([^\n]*)\n") do
    if line == "" then
      if cur then list[#list + 1] = cur cur = nil end
    else
      local key, value = line:match("^(%S+)%s?(.*)$")
      if key == "worktree" then cur = { path = value }
      elseif cur and key == "branch" then cur.branch = value:gsub("^refs/heads/", "")
      elseif cur and key == "HEAD" then cur.head = value:sub(1, 7)
      elseif cur and key == "detached" then cur.detached = true
      elseif cur and key == "locked" then cur.locked = true
      elseif cur and key == "prunable" then cur.prunable = true
      end
    end
  end
  if cur then list[#list + 1] = cur end
  return list
end

local function status(tree)
  local r = git(tree.path, { "status", "--porcelain=v2", "--branch" }, 10)
  if not r or not r.ok then tree.error = "status failed" return end
  local changed = 0
  for line in r.stdout:gmatch("[^\n]+") do
    local ahead, behind = line:match("^# branch%.ab %+(%d+) %-(%d+)")
    if ahead then tree.ahead, tree.behind = tonumber(ahead), tonumber(behind)
    elseif line:sub(1, 1) ~= "#" then changed = changed + 1 end
  end
  tree.changed = changed
end

local function load_prs(repo)
  local prs = {}
  local remote = git(repo, { "remote", "get-url", "origin" }, 5)
  local url = remote and remote.ok and remote.stdout:gsub("%s+$", "") or ""
  local name = url:match("github%.com[:/]([^/]+/[^/]+)$")
  if not name then return prs end
  name = name:gsub("%.git$", "")
  if not name:match("^[%w%-%.]+/[%w%-%._]+$") then return prs end
  local r = rex.exec({ "gh", "api", "-X", "GET", "repos/" .. name .. "/pulls", "-f", "state=open", "-f", "per_page=100" }, exec_opts(20))
  if r and r.ok then
    local ok, list = pcall(rex.json.decode, r.stdout)
    for _, pr in ipairs(ok and type(list) == "table" and list or {}) do
      -- Only PRs from this repository: a fork's "main" is not our main.
      local head_repo = type(pr.head) == "table" and type(pr.head.repo) == "table" and pr.head.repo.full_name
      local ref = head_repo == name and pr.head.ref
      if ref then prs[ref] = { number = pr.number, url = pr.html_url, isDraft = pr.draft } end
    end
  end
  return prs
end

local function scan(self)
  self.repo = find_repo(self)
  self.error = nil
  if not self.repo then
    self.rows = {}
    self.error = "No git repository: open the block from a terminal inside one, or set repoDir."
    return
  end
  local r = git(self.repo, { "worktree", "list", "--porcelain" }, 10)
  if not r or not r.ok then
    self.rows = {}
    self.error = "git worktree list failed: " .. ((r and r.stderr) or "")
    return
  end
  local rows = parse_worktrees(r.stdout)
  local prs = settings().showPullRequests == false and {} or load_prs(self.repo)
  for _, t in ipairs(rows) do
    if not t.prunable then status(t) end
    t.pr = t.branch and prs[t.branch] or nil
  end
  local before = self.rows and self.rows[self.sel] and self.rows[self.sel].path
  self.rows = rows
  self.sel = math.max(1, math.min(self.sel, #rows))
  for i, t in ipairs(rows) do if t.path == before then self.sel = i break end end
end

local function flash(self, text)
  self.flash = text
  self:after(5, function() self.flash = nil end)
end

function Trees:create()
  self.rows = {}
  self.sel = 1
  scan(self)
  self:every(setting_number("refreshSeconds", 15, 3, 3600), function() scan(self) end)
end

function Trees.keys:j() if self.sel < #self.rows then self.sel = self.sel + 1 end end
function Trees.keys:k() if self.sel > 1 then self.sel = self.sel - 1 end end
Trees.keys.down = Trees.keys.j
Trees.keys.up = Trees.keys.k
function Trees.keys:g() scan(self) end

local function open_split(self, command, cwd)
  local me = rex.block(self.id)
  local options = { cwd = cwd }
  -- interactive: read ~/.zshrc too, where nvm and most installers put the program's folder on PATH.
  if command then options.command, options.interactive = command, true end
  return rex.session.new_split{
    session_id = me.session_id, anchor_id = self.id, direction = "horizontal", side = "after",
    ratio = 0.55, focus = true,
    layout = rex.layout.block{ flavor = "com.superlogical.terminal.shell", options = options },
  }
end

-- Enter: the agent in a split, started inside the worktree.
Trees.keys.enter = function(self)
  local t = self.rows[self.sel]
  if not t then return end
  local res, err = open_split(self, agent_argv(), t.path)
  if not res then flash(self, "Could not open the agent: " .. tostring(err)) end
end

-- s: a shell in the worktree.
function Trees.keys:s()
  local t = self.rows[self.sel]
  if not t then return end
  local res, err = open_split(self, nil, t.path)
  if not res then flash(self, "Could not open a shell: " .. tostring(err)) end
end

-- n: create a worktree for a new branch, next to the repository by default
-- (<repo>.worktrees/<branch>), from the current HEAD of the main worktree.
function Trees.keys:n()
  if not self.repo then return end
  local branch = self:input{ title = "New branch for a worktree" }
  if not branch or branch == "" then return end
  local check = git(self.repo, { "check-ref-format", "--branch", branch }, 5)
  if not (check and check.ok) or branch:sub(1, 1) == "-" then flash(self, "Not a valid branch name: " .. branch) return end
  local base = expand(settings().worktreesDir) or (self.repo .. ".worktrees")
  local path = base .. "/" .. branch:gsub("[/\\]", "-")
  local r = git(self.repo, { "worktree", "add", "-b", branch, "--", path }, 60)
  if r and r.ok then
    flash(self, "Created " .. path)
    scan(self)
  else
    flash(self, "git worktree add failed: " .. tostring(r and (r.stderr:gsub("%s+$", "")) or "no git"))
  end
end

-- p: open the worktree's pull request in the browser.
function Trees.keys:p()
  local t = self.rows[self.sel]
  local url = t and t.pr and t.pr.url
  if type(url) ~= "string" or not url:match("^https://") then flash(self, "No open pull request for this branch") return end
  local r = rex.exec({ "open", url }, exec_opts(5))
  if not (r and r.ok) then r = rex.exec({ "xdg-open", url }, exec_opts(5)) end
  if not (r and r.ok) then flash(self, url) end
end

local function public_row(t)
  return {
    path = t.path, branch = t.branch, head = t.head, detached = t.detached or nil, locked = t.locked or nil,
    prunable = t.prunable or nil, changed_files = t.changed, ahead = t.ahead, behind = t.behind,
    pull_request = t.pr and { number = t.pr.number, url = t.pr.url, draft = t.pr.isDraft } or nil,
  }
end

Trees.methods = {
  worktrees = {
    description = "The git worktrees of the repository this board shows: path, branch, changed files, commits ahead/behind upstream and the open pull request for the branch.",
    run = function(self)
      scan(self)
      local out = {}
      for _, t in ipairs(self.rows) do out[#out + 1] = public_row(t) end
      return { repository = self.repo, worktrees = out, error = self.error }
    end,
  },
  selected = {
    description = "The worktree selected on the board.",
    run = function(self)
      local t = self.rows[self.sel]
      return { worktree = t and public_row(t) or nil }
    end,
  },
}

function Trees:draw(screen)
  local frame, footer = screen:cut_bottom(1)
  footer:hints{
    { key = "enter", label = "agent here" },
    { key = "s", label = "shell" },
    { key = "n", label = "new" },
    { key = "p", label = "open PR" },
    { key = "g", label = "refresh" },
  }
  local name = self.repo and (self.repo:match("([^/\\]+)[/\\]*$") or self.repo) or ""
  frame:print(1, 1, accent("Worktrees"), "  ", dim(name))
  if self.error then frame:print(1, 3, dim(self.error)) return end
  local width = frame.width
  local y = 3
  local visible = math.max(1, frame.height - 3)
  self.top = self.top or 1
  if self.sel < self.top then self.top = self.sel end
  if self.sel >= self.top + visible then self.top = self.sel - visible + 1 end
  for i = self.top, math.min(#self.rows, self.top + visible - 1) do
    local t = self.rows[i]
    local branch = pad(t.branch or ("(detached " .. (t.head or "?") .. ")"), 26)
    local state
    if t.prunable then state = "missing"
    elseif t.error then state = t.error
    elseif (t.changed or 0) == 0 then state = "✓ clean"
    else state = "● " .. t.changed .. " file" .. (t.changed == 1 and "" or "s") end
    local ab = t.ahead and string.format("↑%d ↓%d", t.ahead, t.behind or 0) or ""
    local pr = t.pr and ("PR #" .. t.pr.number .. (t.pr.isDraft and " draft" or "")) or ""
    local folder = t.path:gsub("^" .. (HOME:gsub("%p", "%%%0")), "~")
    if i == self.sel then
      frame:print(1, y, selected(pad(branch .. " " .. pad(state, 11) .. " " .. pad(ab, 9) .. " " .. pad(pr, 14) .. " " .. folder, width)))
    else
      local st = (t.changed or 0) == 0 and green or accent
      frame:print(1, y, bold(branch), " ", st(pad(state, 11)), " ", pad(ab, 9), " ", pad(pr, 14), " ", dim(folder))
    end
    y = y + 1
  end
  if self.flash then frame:print(1, frame.height, bold(self.flash)) end
end
