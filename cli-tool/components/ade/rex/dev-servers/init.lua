-- Dev Servers: the TCP ports that programs in this Rex session's terminals
-- listen on (vite, astro, next, wrangler...), with an HTTP check of each.
-- Enter jumps to the terminal that runs it, o opens it in the browser on the
-- server's machine and f adds a Rex tunnel so another device (your phone, a
-- laptop) can reach it. Needs Rex Server 1.1 or later (Lua block types).

local Servers = rex.block_type{ name = "com.aitmpl.dev-servers.servers", title = "Dev servers" }

local dim = rex.tui.style{ fg = "bright_black" }
local bold = rex.tui.style{ bold = true }
local accent = rex.tui.style{ fg = "#d57455", bold = true }
local green = rex.tui.style{ fg = "bright_green" }
local red = rex.tui.style{ fg = "bright_red", bold = true }
local selected = rex.tui.style{ reverse = true }

local function settings() return type(rex.settings) == "table" and rex.settings or {} end
local function setting_number(name, default, min, max)
  local v = tonumber(settings()[name])
  if not v then return default end
  return math.max(min, math.min(max, v))
end
local function setting_bool(name, default)
  local v = settings()[name]
  if type(v) == "boolean" then return v end
  return default
end

local function exec_opts(timeout)
  local opts = { timeout = timeout or 5 }
  local ok, path = pcall(rex.exec.login_path)
  if ok and type(path) == "string" and path ~= "" then opts.env = { PATH = path } end
  return opts
end

local function pad(s, n)
  local w = rex.text.width(s)
  if w >= n then return rex.text.truncate(s, n) end
  return s .. string.rep(" ", n - w)
end

local LOCAL = { ["0.0.0.0"] = true, ["127.0.0.1"] = true, ["::"] = true, ["::1"] = true, [""] = true, ["*"] = true }

-- GET / on the port: "200 12ms", "502", or nil when nothing answers.
-- A server bound only to ::1 (Vite does this) does not answer on 127.0.0.1.
local function loopback(address)
  if address == "::1" then return "[::1]", "::1" end
  return "127.0.0.1", "127.0.0.1"
end

local function check(port, address)
  local host = loopback(address)
  local r = rex.exec({ "curl", "-q", "-s", "-o", "/dev/null", "--max-time", "2", "-w", "%{http_code} %{time_total}",
    "http://" .. host .. ":" .. port .. "/" }, exec_opts(4))
  if not r or not r.stdout then return nil end
  local code, t = r.stdout:match("^(%d+) ([%d%.]+)")
  if not code or code == "000" then return nil end
  return { code = tonumber(code), ms = math.floor((tonumber(t) or 0) * 1000 + 0.5) }
end

local function scan(self)
  local me = rex.block(self.id)
  local listed = rex.session.list_blocks{ session_id = me.session_id }
  local rows, seen = {}, {}
  local my_host
  for _, b in ipairs(listed and listed.blocks or {}) do if b.block_id == self.id then my_host = b.host_id end end
  for _, b in ipairs(listed and listed.blocks or {}) do
    if (b.flavor or ""):find("^com%.superlogical%.terminal") then
      local handle = rex.block(b.block_id)
      local res = handle and handle:ports{}
      local procs = {}
      for _, p in ipairs(res and res.processes or {}) do procs[p.pid] = p end
      for _, p in ipairs(res and res.ports or {}) do
        local key = tostring(b.host_id or "") .. ":" .. tostring(p.port)
        if p.protocol == "tcp" and not seen[key] then
          seen[key] = true
          local proc = procs[p.pid] or {}
          rows[#rows + 1] = {
            port = p.port, address = p.address or "", pid = p.pid, block_id = b.block_id, label = b.label or "",
            host_id = b.host_id, remote = (b.host_id ~= nil and my_host ~= nil and b.host_id ~= my_host), process = proc.argv0 or proc.name or "?", cwd = proc.cwd, since = p.first_seen_at,
          }
        end
      end
    end
  end
  table.sort(rows, function(a, b) return a.port < b.port end)
  if setting_bool("httpCheck", true) then
    for i, row in ipairs(rows) do
      if i <= 20 and LOCAL[row.address] and not row.remote then row.http = check(row.port, row.address) end
    end
  end
  local before = self.rows[self.sel] and self.rows[self.sel].port
  self.rows = rows
  self.sel = math.max(1, math.min(self.sel, #rows))
  for i, r in ipairs(rows) do if r.port == before then self.sel = i break end end
  self.scanned_at = rex.time.now()
end

local function flash(self, text)
  self.flash = text
  self:after(5, function() self.flash = nil end)
end

function Servers:create()
  self.rows = {}
  self.sel = 1
  self.tunnels = {}
  scan(self)
  self:every(setting_number("refreshSeconds", 5, 2, 300), function() scan(self) end)
end

Servers.on["terminal.ports_changed"] = function(self) scan(self) end

function Servers.keys:j() if self.sel < #self.rows then self.sel = self.sel + 1 end end
function Servers.keys:k() if self.sel > 1 then self.sel = self.sel - 1 end end
Servers.keys.down = Servers.keys.j
Servers.keys.up = Servers.keys.k
function Servers.keys:g() scan(self) end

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

Servers.keys.enter = function(self)
  local row = self.rows[self.sel]
  if not row then return end
  local ok, err = focus_terminal(self, row.block_id)
  if not ok then flash(self, "Could not focus: " .. tostring(err)) end
end

-- o: open http://localhost:<port> in the browser of the machine the server runs on.
function Servers.keys:o()
  local row = self.rows[self.sel]
  if not row then return end
  if row.remote then flash(self, "This server runs on another host: use f to tunnel it") return end
  local url = "http://localhost:" .. math.floor(row.port)
  local r = rex.exec({ "open", url }, exec_opts())
  if not (r and r.ok) then r = rex.exec({ "xdg-open", url }, exec_opts()) end
  if not (r and r.ok) then flash(self, "No browser here: " .. url) end
end

-- f: add a dial tunnel to the port, so the Rex client on another device can forward it
-- (like ssh -L). It sits next to the board; close it to stop forwarding.
function Servers.keys:f()
  local row = self.rows[self.sel]
  if not row then return end
  local port = math.floor(row.port)
  if row.remote then flash(self, "This server runs on another host than the board: tunnel it from that host") return end
  local host = select(2, loopback(row.address))
  local me = rex.block(self.id)
  local res, err = rex.session.new_split{
    session_id = me.session_id,
    anchor_id = self.id,
    direction = "vertical",
    side = "after",
    ratio = 0.2,
    focus = false,
    layout = rex.layout.block{
      flavor = "com.superlogical.tunnel.dial",
      options = { host = host, port = port, client_address = "127.0.0.1:" .. port },
    },
  }
  if res then
    self.tunnels[port] = true
    flash(self, "Tunnel to :" .. port .. " added. Open it on the other device's Rex client to forward it.")
  else
    flash(self, "Could not add the tunnel: " .. tostring(err))
  end
end

local function public_row(r)
  return {
    port = r.port, address = r.address, pid = r.pid, process = r.process, cwd = r.cwd,
    terminal_block_id = r.block_id, terminal_label = r.label, listening_since = r.since,
    http_status = r.http and r.http.code or nil, response_ms = r.http and r.http.ms or nil,
    url = "http://localhost:" .. math.floor(r.port),
  }
end

Servers.methods = {
  servers = {
    description = "TCP ports that programs in this Rex session's terminals listen on, with the process, its folder, the terminal, and the HTTP status and response time of GET / (absent when nothing answers).",
    run = function(self)
      scan(self)
      local out = {}
      for _, r in ipairs(self.rows) do out[#out + 1] = public_row(r) end
      return { servers = out }
    end,
  },
}

function Servers:draw(screen)
  local frame, footer = screen:cut_bottom(1)
  footer:hints{
    { key = "enter", label = "terminal" },
    { key = "o", label = "open" },
    { key = "f", label = "tunnel" },
    { key = "j/k", label = "move" },
    { key = "g", label = "refresh" },
  }
  frame:print(1, 1, accent("Dev servers"), "  ", dim(#self.rows .. " listening"))
  if #self.rows == 0 then
    frame:print(1, 3, dim("No program in this session's terminals listens on a TCP port."))
    frame:print(1, 4, dim("Start a dev server (npm run dev, astro dev, wrangler dev...) in a Rex terminal."))
    return
  end
  local width = frame.width
  local y = 3
  local visible = math.max(1, frame.height - 3)
  self.top = self.top or 1
  if self.sel < self.top then self.top = self.sel end
  if self.sel >= self.top + visible then self.top = self.sel - visible + 1 end
  for i = self.top, math.min(#self.rows, self.top + visible - 1) do
    local r = self.rows[i]
    local port = pad(":" .. math.floor(r.port), 7)
    local proc = pad(r.process, 16)
    local status, style
    if r.http then
      status = pad(r.http.code .. " " .. r.http.ms .. "ms", 11)
      style = r.http.code < 500 and green or red
    elseif LOCAL[r.address] and setting_bool("httpCheck", true) then
      status, style = pad("no http", 11), dim
    else
      status, style = pad(r.address, 11), dim
    end
    local where = pad(r.label, 10)
    local tunnel = self.tunnels[math.floor(r.port)] and "fwd" or "   "
    local folder = r.cwd and (r.cwd:match("([^/\\]+)[/\\]*$") or r.cwd) or ""
    if i == self.sel then
      frame:print(1, y, selected(pad(port .. " " .. proc .. " " .. status .. " " .. where .. " " .. tunnel .. " " .. folder, width)))
    else
      frame:print(1, y, bold(port), " ", proc, " ", style(status), " ", dim(where), " ", accent(tunnel), " ", dim(folder))
    end
    y = y + 1
  end
  if self.flash then frame:print(1, frame.height, bold(self.flash)) end
end
