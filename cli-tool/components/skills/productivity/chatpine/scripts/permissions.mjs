const read = ["sites:read"],
  kb = [...read, "knowledge:read"],
  write = [...kb, "knowledge:write"];
const req = {};
const group = (names, permissions) => {
  for (const name of names.split(" ")) req[name] = permissions;
};
group("get_site list_origins verify_installation get_widget_config", read);
group("create_site", [...read, "sites:create"]);
group("update_site", [...read, "sites:update"]);
group("add_origin remove_origin", [...read, "origins:write"]);
group("update_widget_config", [...read, "widget:write"]);
group(
  "list_knowledge search_knowledge get_knowledge export_knowledge get_knowledge_diff list_versions audit_knowledge get_check_report generate_tests",
  kb,
);
group(
  "learn_site create_knowledge update_knowledge restore_knowledge batch_upsert_knowledge import_knowledge update_ai_settings sync_project_knowledge",
  write,
);
group("delete_knowledge rollback_knowledge", [...write, "knowledge:delete"]);
group("publish_knowledge", [...kb, "knowledge:publish"]);
group("test_answer batch_test_answers", [...kb, "knowledge:test"]);
group("configure_checks", [...kb, "knowledge:schedule"]);
group("get_knowledge_gaps", [...kb, "stats:read"]);
group("analyze_conversations", [...kb, "conversations:read"]);
export const permissions = req;
export const labels = {
  "sites:create": [
    "创建客服站点，占用站点名额",
    "Create a website within your plan",
  ],
  "sites:update": ["修改站点名称", "Rename a website"],
  "origins:write": [
    "管理接入域名，移除会中断该来源的会话",
    "Manage origins. Removal disconnects visitors",
  ],
  "widget:write": [
    "发布客服组件外观与欢迎语",
    "Publish widget appearance and greetings",
  ],
  "knowledge:read": [
    "查看和导出知识库及历史版本",
    "Read and export knowledge and version history",
  ],
  "knowledge:write": [
    "新增和修改知识草稿及转人工规则",
    "Edit knowledge drafts and handoff rules",
  ],
  "knowledge:publish": [
    "发布已确认的知识，访客将获得更新后的回答",
    "Publish reviewed knowledge for visitors",
  ],
  "knowledge:test": [
    "测试回答，真实 AI 试答会消耗额度",
    "Test answers. Model tests use AI quota",
  ],
  "knowledge:delete": [
    "移除知识或恢复历史版本",
    "Remove knowledge or restore old versions",
  ],
  "knowledge:schedule": [
    "管理定期知识检查，独立任务可单独关闭",
    "Manage recurring checks until explicitly disabled",
  ],
  "conversations:read": [
    "分析访客问题，可能包含个人信息",
    "Analyze visitor questions that may contain personal data",
  ],
};
