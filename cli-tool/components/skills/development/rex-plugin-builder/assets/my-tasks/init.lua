local Tasks = rex.block_type{ name = "com.example.my-tasks.list", title = "My tasks" }

local accent = rex.tui.style{ fg = "#d57455", bold = true }
local dim = rex.tui.style{ fg = "bright_black" }
local selected = rex.tui.style{ reverse = true }

function Tasks:create()
  self.sel = 1
  self.state.tasks = self.state.tasks or {}
  self.tasks = self.state.tasks
end

function Tasks.keys:j() self.sel = math.min(self.sel + 1, math.max(1, #self.tasks)) end
function Tasks.keys:k() self.sel = math.max(1, self.sel - 1) end

function Tasks.keys:a()
  local text = self:input{ title = "New task" }
  if not text or text == "" then return end
  self.tasks[#self.tasks + 1] = { text = text, done = false }
end

function Tasks.keys:x()
  local task = self.tasks[self.sel]
  if task then task.done = not task.done end
end

function Tasks.keys:d()
  table.remove(self.tasks, self.sel)
  self.sel = math.max(1, math.min(self.sel, #self.tasks))
end

Tasks.methods = {
  open = {
    description = "List the tasks that are not done yet.",
    run = function(self)
      local open = {}
      for _, task in ipairs(self.tasks) do
        if not task.done then open[#open + 1] = task.text end
      end
      return { count = #open, tasks = open }
    end,
  },
}

function Tasks:draw(screen)
  local frame, footer = screen:cut_bottom(1)
  footer:hints{
    { key = "a", label = "add" },
    { key = "x", label = "done" },
    { key = "d", label = "delete" },
    { key = "j/k", label = "move" },
  }

  frame:print(1, 1, accent("My tasks"))
  if #self.tasks == 0 then
    frame:print(1, 3, dim("Nothing yet. Press a to add a task."))
    return
  end

  for i, task in ipairs(self.tasks) do
    local line = (task.done and "[x] " or "[ ] ") .. task.text
    if i == self.sel then line = selected(line)
    elseif task.done then line = dim(line) end
    frame:print(1, i + 2, line)
  end
end
