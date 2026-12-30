<p align="center">
  <a href="https://www.aitmpl.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/logo-dark.svg" />
      <source media="(prefers-color-scheme: light)" srcset="docs/images/readme/logo-light.svg" />
      <img src="docs/images/readme/logo-light.svg" alt="Claude Code Templates logo" width="80" height="80" />
    </picture>
  </a>
</p>

<h1 align="center">Claude Code Templates</h1>

<p align="center"><sub>支持方 (SUPPORTED BY)</sub></p>

<p align="center">
  <a href="https://www.nvidia.com/en-us/startups/"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/supporters/nvidia-dark.svg" /><img src="docs/images/readme/supporters/nvidia-light.svg" alt="NVIDIA Inception" height="28" /></picture></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://claude.com/contact-sales/claude-for-oss"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/supporters/claude-dark.svg" /><img src="docs/images/readme/supporters/claude-light.svg" alt="Claude for Open Source" height="28" /></picture></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://vercel.com/oss"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/supporters/vercel-dark.svg" /><img src="docs/images/readme/supporters/vercel-light.svg" alt="Vercel OSS" height="28" /></picture></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://get.neon.com/4eCjZDz"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/supporters/neon-dark.svg" /><img src="docs/images/readme/supporters/neon-light.svg" alt="Neon Open Source" height="28" /></picture></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://exa.ai/?utm_source=github&amp;utm_medium=readme&amp;utm_campaign=oss_builder_grant&amp;utm_content=oss_f4aee50d7a50b72f154f21d1d4c4a317"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/supporters/exa-dark.svg" /><img src="docs/images/readme/supporters/exa-light.svg" alt="Exa OSS" height="28" /></picture></a>
</p>

<p align="center">
  面向 Claude Code 的开源组件目录，一条命令即可安装。
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/claude-code-templates"><img src="https://img.shields.io/npm/v/claude-code-templates.svg?color=d57455" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/claude-code-templates"><img src="https://img.shields.io/npm/dt/claude-code-templates.svg?color=d57455" alt="npm downloads" /></a>
  <a href="https://github.com/davila7/claude-code-templates/stargazers"><img src="https://img.shields.io/github/stars/davila7/claude-code-templates?style=flat&label=stars&color=d57455" alt="GitHub stars" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-d57455.svg" alt="MIT license" /></a>
</p>

<p align="center">
  <a href="https://www.aitmpl.com"><b>浏览组件目录</b></a>
  &nbsp;·&nbsp;
  <a href="https://docs.aitmpl.com">官方教程与文档</a>
  &nbsp;·&nbsp;
  <a href="CONTRIBUTING.md">参与贡献</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/davila7/claude-code-templates/discussions">社区讨论</a>
  &nbsp;·&nbsp;
  <a href="CHANGELOG.md">更新日志</a>
</p>

<p align="center">
  <a href="README.md">English</a> &nbsp;·&nbsp; <b>简体中文</b>
</p>

<p align="center"><sub>赞助商 (SPONSORED BY)</sub></p>

<p align="center">
  <a href="https://www.rapidproxy.io/?ref=claude">
    <img src="docs/sponsors/rapidproxy.png" alt="RapidProxy" width="280" />
  </a>
</p>

<p align="center">
  <b>由 RapidProxy 赞助支持。</b><br />
  RapidProxy 在 195+ 国家与地区提供 9,000 万+ 住宅 IP，支持粘性会话与轮换会话、HTTP(S)/SOCKS5 协议及高并发访问。<br />
  可为每个账号分配独立会话，实现更洁净的 IP 隔离。流量永久不过期，具备灵活的地理位置定向与 99.99% 正常运行时间。<br /><br />
  <a href="https://www.rapidproxy.io/?ref=claude"><img src="https://img.shields.io/badge/Get%2010%25%20off-code%20RAPID10-22c55e?style=for-the-badge" alt="Get 10% off with code RAPID10" /></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/aitmpl-catalog-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/readme/aitmpl-catalog-light.png" />
  <img src="docs/images/readme/aitmpl-catalog-dark.png" alt="aitmpl.com 组件目录界面" width="1600" />
</picture>

## 关于项目

Claude Code 通过一系列轻量文件进行配置：Skills（技能）、Subagents（子智能体）、Slash Commands（斜杠命令）、Hooks（钩子）、MCP 服务器与 Settings（设置）。Claude Code Templates 在 [aitmpl.com](https://www.aitmpl.com) 汇集了超过 1,980 个组件，支持按需检索、预览每个组件将写入的全部文件，并将多个组件合并为一条安装命令。CLI 工具会自动将每个文件写入正确路径，并与现有配置智能合并，而不会粗暴覆盖原有配置。

每个 Pull Request 都会经过 Claude Code 官方插件校验器检查，并由 [NVIDIA SkillSpector](https://github.com/NVIDIA/skillspector) 执行安全扫描。

## 快速开始

直接使用 `npx` 运行，无需全局安装。

```bash
# 浏览目录并交互式安装
npx claude-code-templates@latest

# 安装单个组件
npx claude-code-templates@latest --skill creative-design/frontend-design

# 一条命令安装整套组件栈
npx claude-code-templates@latest \
  --agent development-team/frontend-developer \
  --command testing/generate-tests \
  --mcp integration/github-integration
```

添加 `--yes` 可跳过确认提示。[aitmpl.com](https://www.aitmpl.com) 上的每个组件页面均展示其精确安装命令。如需在终端中搜索组件，请运行：`npx claude-code-templates@latest --search "code review"`。

<details>
<summary>各类组件安装示例</summary>

```bash
npx claude-code-templates@latest --skill creative-design/frontend-design
npx claude-code-templates@latest --agent development-tools/code-reviewer
npx claude-code-templates@latest --command performance/optimize-bundle-size
npx claude-code-templates@latest --mcp database/postgresql-integration
npx claude-code-templates@latest --setting mcp/mcp-timeouts
npx claude-code-templates@latest --hook git/conventional-commits
npx claude-code-templates@latest --mod security/secret-redactor      # Claude Code 2.1.287+
npx claude-code-templates@latest --loop engineering/docs-sweep-loop  # 还会一并安装该循环依赖的组件
npx claude-code-templates@latest --plugin productivity/champion-kit  # 通过 aitmpl 插件市场安装，需 Claude Code 2.1.288+
```

</details>

## 目录收录内容

| 类型 | 数量 | 说明 | 示例 |
|------|------:|------------|----------|
| **Skills（技能）** | 918 | 采用渐进式披露的可复用能力 | PDF 处理、前端设计、代码审查 |
| **Agents（智能体）** | 422 | 专注于单一领域的子智能体 | 安全审计员、前端工程师、数据库架构师 |
| **Commands（命令）** | 288 | 自定义斜杠命令 | `/generate-tests`、`/optimize-bundle-size`、`/security-audit` |
| **MCPs** | 119 | 外部服务集成 | GitHub、PostgreSQL、Stripe、Supabase、Sentry |
| **Settings（设置）** | 80 | Claude Code 配置项 | 超时控制、权限策略、状态栏 |
| **Hooks（钩子）** | 63 | 自动化触发器 | 规范化提交、拦截直接推送 |
| **Mods（模组）** | 50 | 修改 Claude Code 自身界面与行为的扩展 | 密钥脱敏、受保护路径、终端小游戏 |
| **Loops（循环工作流）** | 18 | 包含目标、执行间隔与停止条件的自主工作流 | 文档巡检、构建测试修复、对抗式审查 |
| **Templates（模板）** | 14 | 完整项目配置模板 | 语言与框架初始化方案 |
| **Sandboxes（沙盒）** | 11 | 在隔离环境中运行 Claude Code 的启动器（仅供参考，详见 [`cli-tool/components/sandbox/`](cli-tool/components/sandbox/)） | E2B、Cloudflare、Docker |
| **Plugins（插件）** | 1 | 完整的 Claude Code 插件，通过 `aitmpl` 插件市场安装 | Champion Kit |

实时组件统计见：[`dashboard/public/counts.json`](dashboard/public/counts.json)。

## 本地工具

CLI 还内置三款本地工具。其中两款仪表盘默认仅监听 `127.0.0.1`，因为它们会展示本地对话历史记录。

| 命令 | 功能说明 |
|---------|--------------|
| `npx claude-code-templates@latest --analytics` | 在 `localhost:3333` 启动实时会话监控与用量指标面板 |
| `npx claude-code-templates@latest --chats` | 在 `localhost:9876` 启动适配移动端的对话记录浏览与检索界面 |
| `npx claude-code-templates@latest --health-check` | 诊断本地 Claude Code 安装状态与项目配置 |

如需在其他设备上打开对话浏览器，可通过 SSH 转发端口：`ssh -L 9876:localhost:9876 <host>`。

<details>
<summary>1.31.0 版本中移除的参数标志</summary>

以下参数标志已移除：`--plugins`、`--skills-manager`、`--command-stats`、`--hook-stats`、`--mcp-stats`、`--agents`、`--chats-mobile`、`--teams`、`--2025`、`--studio`、`--sandbox`、`--tunnel`、`--create-agent`、`--list-agents`、`--update-agent`、`--remove-agent` 以及 `--clone-session`。运行其中任一参数将输出其替代用法。如需查看各作用域下已安装的组件，请使用 [stack viewer mod](https://www.aitmpl.com/component/mods/ui/stack-viewer)（运行 `--mod ui/stack-viewer`，随后在 Claude Code 中输入 `/stack`）。详情请参阅 [CHANGELOG](CHANGELOG.md)。

</details>

## 官方文档

使用指南、CLI 参考手册及目录 API 文档统一托管于 **[docs.aitmpl.com](https://docs.aitmpl.com)**。

## 参与贡献

欢迎社区贡献！开启 Pull Request 前，请阅读[贡献指南](CONTRIBUTING.md)了解如何提交 Skill、Agent、Command、MCP、Setting、Hook 或 Mod，并遵守[行为准则](CODE_OF_CONDUCT.md)。

## 赞助商与开源支持计划

### 赞助商

![Exa logo](https://exa.imgix.net/site/brand/exa-mark-email.png)

Sponsored by **Exa**, the search engine for AI. [Try Exa Search →](<https://exa.ai/?utm_source=github&utm_medium=readme&utm_campaign=oss_builder_grant&utm_content=oss_f4aee50d7a50b72f154f21d1d4c4a317>)

<p align="center">
  <a href="https://z.ai/subscribe?ic=8JVLJQFSKB&utm_source=github&utm_medium=badge&utm_campaign=readme"><img src="https://img.shields.io/badge/Z.AI-sponsor-2563eb?style=for-the-badge" alt="Z.AI" /></a>
  &nbsp;
  <a href="https://get.brightdata.com/lcqorc6nzp9w"><img src="https://img.shields.io/badge/Bright%20Data-sponsor-3d7ffc?style=for-the-badge" alt="Bright Data" /></a>
</p>

### 开源支持计划

<p align="center">
  <a href="https://claude.com/contact-sales/claude-for-oss"><img alt="Claude for Open Source" src="docs/claude-oss-badge.svg" height="40" /></a>
  &nbsp;&nbsp;
  <a href="https://vercel.com/oss"><img alt="Vercel OSS Program" src="https://vercel.com/oss/program-badge.svg" height="40" /></a>
  &nbsp;&nbsp;
  <a href="https://get.neon.com/4eCjZDz"><img alt="Neon Open Source Program" src="https://img.shields.io/badge/Neon-Open%20Source%20Program-00E599?style=for-the-badge" height="40" /></a>
</p>

<p align="center">
  <a href="https://trendshift.io/repositories/15113"><img src="https://trendshift.io/api/badge/repositories/15113" alt="davila7%2Fclaude-code-templates | Trendshift" width="200" height="40" /></a>
</p>

### 支持本项目

<p align="center">
  <a href="https://github.com/sponsors/davila7"><img src="https://img.shields.io/badge/Sponsor%20on%20GitHub-%E2%9D%A4-EA4AAA?style=for-the-badge&logo=githubsponsors&logoColor=white" alt="Sponsor on GitHub" /></a>
  &nbsp;
  <a href="https://buymeacoffee.com/daniavila"><img src="https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black" alt="Buy me a coffee" /></a>
</p>

所有支持本项目的贡献者名单均展示在 [aitmpl.com/supporters](https://www.aitmpl.com/supporters)。

## 致谢与组件来源

本组件目录包含以下开源来源的组件，各组件均保留其原始许可证与署名说明。

| 来源 | 许可证 | 贡献内容 |
|--------|---------|-------------|
| [K-Dense-AI/claude-scientific-skills](https://github.com/K-Dense-AI/claude-scientific-skills) (K-Dense Inc.) | MIT | 面向生物、化学、医学与计算科学研究的 139 项科学计算技能 |
| [anthropics/skills](https://github.com/anthropics/skills) | 见原仓库 | 21 项 Anthropic 官方技能 |
| [anthropics/claude-code](https://github.com/anthropics/claude-code) | 见原仓库 | 来自开发指南与示例的 10 项技能 |
| [obra/superpowers](https://github.com/obra/superpowers) (Jesse Obra) | MIT | 14 项工作流技能 |
| [alirezarezvani/claude-skills](https://github.com/alirezarezvani/claude-skills) (Alireza Rezvani) | MIT | 36 项专业岗位技能 |
| [wshobson/agents](https://github.com/wshobson/agents) | MIT | 48 个子智能体 |
| [hesreallyhim/awesome-claude-code](https://github.com/hesreallyhim/awesome-claude-code) | CC0 1.0 | 21 条斜杠命令 |
| [mehdi-lamrani/awesome-claude-skills](https://github.com/mehdi-lamrani/awesome-claude-skills) | Apache 2.0 | 社区精选技能 |
| NerdyChefsAI Skills | MIT | 企业级专业技能 |
| move-code-quality-skill | MIT | |
| cocoindex-claude | Apache 2.0 | |

## Star 增长历史

[![Stargazers over time](docs/star-history.svg)](https://www.aitmpl.com/component/skill/git/star-history-chart)

## 开源许可证

[MIT](LICENSE)

---

> **翻译说明（Translation Disclaimer）**
> 本文档由社区志愿者（[@JasonYeYuhe](https://github.com/JasonYeYuhe)）人工翻译并维护，旨在降低中文开发者的阅读门槛。最后同步日期：2026年12月11日。若译文与英文原版存在任何出入或滞后，请以 [英文原版 (README.md)](README.md) 为准。欢迎通过 PR 协助改进译文！
