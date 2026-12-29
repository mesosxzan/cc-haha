---
title: Agent 全链路技术手册
nav_title: 全链路技术手册
description: 从用户按下回车到最终回复，完整拆解输入处理、提示词组合、主循环、工具、MCP、Skills 与子智能体的数据流和源码入口。
order: 16
---

# Agent 全链路技术手册

这是一份写给新人的全链路手册：一条用户输入进入 cc-haha 之后，会经过哪些文件、被拼成什么数据结构、如何调用模型、工具如何被校验与执行、子智能体如何启动和回传结果，直到最终答复落盘。读完它，你应该能独立定位「我想改某个行为该从哪下手」。文中行号以撰写时（2026-12）的源码为准，源码演进后请以函数名和文件路径为准。

## 目录

- [0. 读前须知与术语](#0-读前须知与术语)
- [1. 全链路总览](#1-全链路总览)
- [2. 入口与输入处理](#2-入口与输入处理)
- [3. 提示词组合](#3-提示词组合)
- [4. 主循环](#4-主循环)
- [5. 工具系统](#5-工具系统)
- [6. MCP](#6-mcp)
- [7. Skills](#7-skills)
- [8. 子智能体](#8-子智能体)
- [9. 状态、会话与持久化](#9-状态会话与持久化)
- [10. Hooks、插件与 feature flags](#10-hooks插件与-feature-flags)
- [11. 数据字典](#11-数据字典)
- [12. 排错与调试](#12-排错与调试)
- [13. 附录：源码阅读路线](#13-附录源码阅读路线)

---

## 0. 读前须知与术语

### 0.1 三个约定

1. **本仓库有不少自动生成的 stub**。`src/types/message.ts`、`src/types/tools.ts`、`src/types/utils.ts`、`src/types/messageQueueTypes.ts` 等文件是扫描缺失导入后生成的 34 行 Proxy stub，真实类型定义并不在这里。手册中出现的「消息结构」「ToolInput」都是**概念结构**，基于真实调用点（`src/utils/messages.ts`、`src/utils/attachments.ts` 等）反推，不保证与类型声明逐字一致。
2. **特性开关（feature flag）会直接把代码路径判死**。本仓库有两套开关：编译期的 `bun:bundle` `feature()`（只能用于 `if` / 三元表达式）和运行期的 GrowthBook `getFeatureValue_CACHED_MAY_BE_STALE()`。撰写时本地 bun 运行时实测：`MCP_SKILLS=off`、`EXPERIMENTAL_SKILL_SEARCH=off`、`FORK_SUBAGENT=off`、`VERIFICATION_AGENT=off`；`src/services/skillSearch/*` 整目录是 stub。看代码前先确认目标分支有没有被 gate 住，否则你会困惑「为什么 grep 到的函数从不执行」。详见 [10.5](#105-feature-flags)。
3. **系统分两个运行形态**：标准模式（默认）与 `lean` 轻量模式（`getAgentProfile() === 'lean'`）。lean 模式会裁剪工具池、跳过大量附件生产者、只允许用户显式选择 Skill、使用独立的系统提示词。两套形态在关键处都会出现分叉，手册会单独标注。

### 0.2 术语表

| 术语 | 含义 | 关键出现位置 |
| --- | --- | --- |
| 主循环（agentic loop） | 「调模型 → 执行工具 → 回填结果 → 再调模型」的 `while (true)` | `src/query.ts` 的 `queryLoop` |
| turn / 轮 | 一次模型调用及其后续工具执行，直到下一轮模型调用或结束 | `queryLoop` 的 `turnCount` |
| 消息（Message） | 会话历史里的元素：user / assistant / attachment / system / progress 等 | `src/utils/messages.ts` |
| Attachment | 以 user-role 消息形态注入模型的补充上下文（文件、skill 列表、队列通知等） | `src/utils/attachments.ts` |
| ToolUseContext | 贯穿一次查询所有工具调用的运行时上下文 | `src/Tool.ts:164` |
| 附件生产者 | `getAttachmentMessages` 内部按 label 注册的异步函数 | `src/utils/attachments.ts` |
| 子智能体（subagent） | 由 Agent 工具派生、拥有独立消息历史和工具池的 agent | `src/tools/AgentTool/` |
| Fork | 省略 `subagent_type` 时让子智能体继承父对话上下文的实验特性 | `src/tools/AgentTool/forkSubagent.ts` |
| Skill | 由 `SKILL.md` + frontmatter 组成的可复用提示词单元，可被用户或模型触发 | `src/skills/`、`src/tools/SkillTool/` |
| Compact | 上下文压缩：把长会话总结成摘要后重新开始 | `src/services/compact/` |

更细的模块关系可对照 [Agent 框架深度解析](./agent-framework.md)、[多 Agent 实现原理](./agent-internals.md) 与 [Skills 实现原理](./skills-internals.md)。

---

## 1. 全链路总览

### 1.1 一张图

```text
用户输入（CLI / 桌面 / 本地 Server / IM adapter）
        │
        ▼
┌─────────────────────────────────────────────────────────────────────┐
│ processUserInput（src/utils/processUserInput/processUserInput.ts）   │
│   ├─ /xxx 斜杠命令 → processSlashCommand（Skill 本地展开/fork）      │
│   ├─ bash 模式     → processBashCommand                              │
│   └─ 普通文本      → processTextPrompt → createUserMessage           │
└─────────────────────────────────────────────────────────────────────┘
        │  messages + attachmentMessages，shouldQuery = true
        ▼
┌─────────────────────────────────────────────────────────────────────┐
│ QueryEngine.submitMessage（src/QueryEngine.ts:241）                  │
│   → query()（src/query.ts:237）→ queryLoop（src/query.ts:270）       │
└─────────────────────────────────────────────────────────────────────┘
        │
        ▼  每一轮 while (true)：
  ① 准备：取 compact 边界后的消息 → 工具结果预算裁剪 → auto-compact 检查
  ② 拼请求：prependUserContext(messages, userContext)
            + fullSystemPrompt（静态段 + 动态段）
            + tools schema（getSystemPrompt / toolToAPISchema）
  ③ callModel → queryModelWithStreaming（src/services/api/claude.ts:879）
       └─ 流式返回 text / thinking / tool_use；tool_use 一出现就交给
          StreamingToolExecutor 排队执行
  ④ 工具执行（每个工具走固定管线）：
       参数校验 → PreToolUse hooks → 权限判定 → 执行 → PostToolUse hooks
       → 产出 tool_result（user-role 消息）
  ⑤ 收尾：合并工具结果 + getAttachmentMessages（含队列中的 task-notification）
          → removeFromQueue → needsFollowUp 为真则继续下一轮
  ⑥ 结束：Stop hooks / 预算判断 → 产出 Terminal → QueryEngine 吐 SDK result
```

### 1.2 八步走

1. **入口**：`src/entrypoints/cli.tsx` / `src/main.tsx` 起头，交互式走 REPL，脚本走 `src/cli/print.ts`，桌面端由 `src/server/` 拉起 CLI 子进程。无论哪种入口，最终都构造 `QueryEngine`（`src/QueryEngine.ts:211`），也可直接用 `ask()`（同文件约 :1552）。
2. **输入分类**：`processUserInput` 区分斜杠命令、bash 模式和普通文本；Skill 在这一步本地展开。
3. **组装消息**：普通文本变成 `UserMessage`，附件（`@` 文件、记忆、skill 列表等）在 `getAttachmentMessages` 中按 label 生成。
4. **组装提示词**：系统提示词（静态段 + 动态段 + 缓存边界）、CLAUDE.md 等用户上下文、git 状态等系统上下文、工具 JSON Schema。
5. **调用模型**：流式 API；流式事件同时被解析、展示、并在发现 `tool_use` 时立即派发工具。
6. **执行工具**：`runToolUse` 的固定管线（校验 → hooks → 权限 → 执行 → hooks），只读工具并发、写工具串行。
7. **回填与继续**：`tool_result` 与附件一起进入下一轮的 `messagesForQuery`，`needsFollowUp` 为真则循环。
8. **结束**：模型不再请求工具时跑 Stop hooks、计算用量，返回 `result`；`QueryEngine` 把 `SDKMessage` 流交给调用方（交互 UI、SDK、WebSocket）。

### 1.3 并行旁路

| 旁路 | 触发点 | 作用 |
| --- | --- | --- |
| Auto-compact | 每轮调模型前 `autoCompactIfNeeded` | 超过阈值时总结历史，见 [4.6](#46-上下文压缩) |
| Hooks | 工具、提示词、会话、压缩等生命周期 | 外部命令或回调在关键节点介入，见 [第 10 章](#10-hooks插件与-feature-flags) |
| 后台任务 | Agent 工具的 async 路径、Bash 后台任务等 | 完成后把 `<task-notification>` 塞回队列，下一轮注入，见 [8.6](#86-通信数据结构重点) |
| 子智能体 | 模型调用 Agent 工具 | 拥有独立消息历史与工具池的 `runAgent` 内循环，见 [第 8 章](#8-子智能体) |
| 队列 | 用户中途发消息、后台完成通知 | `messageQueueManager` 在当前轮结束后按优先级与 `agentId` 分流消费，见 [4.8](#48-队列与中途注入) |

### 1.4 核心文件地图

| 关注点 | 文件 |
| --- | --- |
| 输入分流 | `src/utils/processUserInput/processUserInput.ts`、`processTextPrompt.ts`、`processSlashCommand.tsx` |
| 查询引擎 / 主循环 | `src/QueryEngine.ts`、`src/query.ts` |
| 系统提示词 | `src/constants/prompts.ts`、`src/constants/systemPromptSections.ts`、`src/constants/leanPrompt.ts` |
| 上下文注入 | `src/context.ts`、`src/utils/attachments.ts`、`src/utils/claudemd.ts`、`src/memdir/memdir.ts` |
| API 调用 | `src/services/api/claude.ts`、`src/utils/api.ts` |
| 工具定义与装配 | `src/Tool.ts`、`src/tools.ts` |
| 工具执行 | `src/services/tools/toolExecution.ts`、`toolOrchestration.ts`、`StreamingToolExecutor.ts` |
| 权限 | `src/utils/permissions/permissions.ts`、`src/hooks/useCanUseTool.tsx` |
| Skills | `src/skills/loadSkillsDir.ts`、`src/skills/skillRoots.ts`、`src/commands.ts`、`src/tools/SkillTool/SkillTool.ts` |
| 子智能体 | `src/tools/AgentTool/AgentTool.tsx`、`runAgent.ts`、`forkSubagent.ts`、`src/tasks/LocalAgentTask/` |
| MCP | `src/services/mcp/client.ts`、`src/services/mcp/types.ts` |
| 压缩 | `src/services/compact/autoCompact.ts`、`compact.ts`、`promptTooLongRecovery.ts` |
| 队列与任务 | `src/utils/messageQueueManager.ts`、`src/tasks/`、`src/utils/task/framework.ts` |
| Hooks | `src/types/hooks.ts`、`src/utils/hooks.ts`、`src/services/tools/toolHooks.ts` |

---

## 2. 入口与输入处理

### 2.1 四个入口，一个内核

| 入口 | 代码 | 说明 |
| --- | --- | --- |
| 终端 CLI | `src/entrypoints/cli.tsx`、`src/main.tsx` | 初始化后进入 React/Ink REPL |
| 无头 / 脚本 | `src/cli/print.ts`（`claude -p`） | 直接消费 `QueryEngine` 的事件流，输出 SDK 风格消息 |
| 本地 Server | `src/server/`（REST + WebSocket） | 桌面端、手机 H5、IM adapter 共用；每个桌面会话拉起一个 CLI 子进程 |
| IM adapter | `adapters/` | 各平台 sidecar，桥回同一套 Server 会话 |

**没有「路由器」或「意图分类器」**：主模型自己决定是否调用工具、是否派子智能体。输入先经过的只有确定性的预处理（斜杠命令、bash 模式、附件）。

### 2.2 processUserInput 的三条分流

入口函数在 `src/utils/processUserInput/processUserInput.ts:85`（基础实现在 `:281`）。它按顺序判断：

1. **斜杠命令**（`/name args`）：走 `processSlashCommand`（`src/utils/processUserInput/processSlashCommand.tsx`）。若是 prompt 型命令（Skill），在此调用 `command.getPromptForCommand(args, context)` 本地展开；`command.context === 'fork'` 时转而走 `executeForkedSkill`，在子智能体里运行。内联 skill 的内容作为 user 消息（含 `<command-message>` 元数据）进入主线程。
2. **bash 模式**（`mode === 'bash'`）：走 `processBashCommand`，结果以 `local-command-stdout` 等 XML 标签包装成用户消息（常量见 `src/constants/xml.ts`）。
3. **普通文本**：走 `processTextPrompt`（`src/utils/processUserInput/processTextPrompt.ts:19`）。

另外，UI 层还有两个特殊输入：ultraplan 关键词（`ULTRAPLAN` feature）和 `@agent-<name>` 提及。后者生成 `agent_mention` attachment（`src/utils/attachments.ts:2149` 附近），**只是提示模型，不自动切换主智能体**。

### 2.3 普通文本

`processTextPrompt` 做四件事：

- 生成 `promptId = randomUUID()` 并 `setPromptId`，作为本轮追踪标识；
- 调 `startInteractionSpan` 和 `logOTelEvent('user_prompt', ...)`，长度与（按配置脱敏后的）文本进入遥测；
- 用 `matchesNegativeKeyword` / `matchesKeepGoingKeyword` 打点 `tengu_input_prompt`；
- 若有粘贴图片则组装 text + image 内容块，最后 `createUserMessage`，返回 `{ messages: [userMessage, ...attachmentMessages], shouldQuery: true }`。

`attachmentMessages` 来自调用方（`getUserInputAttachments` 一带），`getAttachmentMessages` 的完整清单在 [3.7](#37-skills-列表) 与 [11.2](#112-attachment-类型速查) 给出。

### 2.4 斜杠命令与 Skill 展开

- 命令对象长什么样见 [11.3](#113-command-promptcommand)。类型 `PromptCommand`（`src/types/command.ts:25`）带 `type: 'prompt'`、`getPromptForCommand`、可选的 `allowedTools`、`model`、`hooks`、`context`、`agent`、`effort`、`paths`。
- `getPromptForCommand` 的闭包在 `src/skills/loadSkillsDir.ts:283-305`：拼 `baseDir` 头，替换 `$ARGUMENTS`、`${CLAUDE_SKILL_DIR}`、`${CLAUDE_SESSION_ID}`，并执行正文里的 `` !`cmd` `` 内联 shell（MCP 来源的 skill 会跳过）。
- `context: fork` 的 skill 走 `SkillTool.ts:125` 的 `executeForkedSkill`：把展开后的提示词交给 `runAgent`，不污染主对话上下文。
- 本地命令（`type: 'local'` / `'local-jsx'`）是 UI 侧实现，例如 `/compact`、`/model`；它们不依赖模型，直接产出结果消息或触发动作。

### 2.5 @ 提及

`@路径` 由 `extractAtMentionedFiles`（`src/utils/attachments.ts` 约 :2935）解析，支持 `@file.txt#L10-20` 和 `@"quoted path"`；对应 `processAtMentionedFiles` 生成 `file` / `directory` 附件。`@server:uri` 形式的 MCP resource 由 `processMcpResourceAttachments` 转成 `mcp_resource` 附件（:2203 附近）。

### 2.6 消息长什么样

`src/types/message.ts` 是 stub，以下是按真实调用点归纳的概念结构：

```ts
// 用户消息（含 tool_result 与附件消息都走 type:'user' 这条线）
type UserMessage = {
  type: 'user'
  uuid: UUID
  message: { role: 'user'; content: string | ContentBlockParam[] }
  isMeta?: boolean            // 模型可见、UI 折叠（如 skill 元数据）
  toolUseResult?: unknown     // 工具结果给 UI/日志用的原始输出
  sourceToolAssistantUUID?: UUID
  durationMs?: number
}

// 模型回复（一条 API 响应一条）
type AssistantMessage = {
  type: 'assistant'
  uuid: UUID
  message: {
    id: string
    role: 'assistant'
    model: string
    content: (TextBlock | ThinkingBlock | ToolUseBlock)[]
    usage?: { input_tokens: number; output_tokens: number; ... }
    stop_reason?: string | null
  }
  requestId?: string
  isApiErrorMessage?: boolean
}

type AttachmentMessage = {
  type: 'attachment'
  uuid: UUID
  attachment: Attachment          // 判别联合，见第 11 章
}

// 工具进度（流式进度条）
type ProgressMessage<T = ToolProgressData> = {
  type: 'progress'
  toolUseID: string
  data: T
}
```

一条 assistant 消息里可以有多个 `tool_use` 块；每个 `tool_use` 必须在后续的 user 消息里有对应的 `tool_result`，否则 API 会报错——这也是中断/流式回退时 `yieldMissingToolResultBlocks` 存在的意义。

---

## 3. 提示词组合

### 3.1 三层结构

模型一次请求的「提示词」由四层拼起来，别把它们混为一谈：

| 层 | 组装位置 | 形态 |
| --- | --- | --- |
| 系统提示词 `system` | `getSystemPrompt`（`src/constants/prompts.ts:448`） | `string[]`，按块发送，带缓存控制 |
| 用户上下文 / 系统上下文 | `getUserContext`（`src/context.ts:158`）、`getSystemContext`（`:117`） | 以消息形式 prepend/append，见 3.5 |
| 工具定义 `tools` | `toolToAPISchema`（`src/utils/api.ts:120` 附近） | 每个工具一个 JSON Schema |
| 对话消息 `messages` | `query.ts` 每轮拼装 | `prependUserContext(messagesForQuery, userContext)` |

此外，Skills 列表、Agent 列表是通过 **attachment** 注入对话消息的，而不是写在系统提示词里（3.7、3.2 末尾）。

### 3.2 系统提示词：静态段

`getSystemPrompt(tools, model, additionalWorkingDirectories?, mcpClients?)` 返回 `Promise<string[]>`。标准模式下，静态段按以下顺序 push（`src/constants/prompts.ts:584-600`）：

| 顺序 | 生成函数 | 内容 |
| --- | --- | --- |
| 1 | `getSimpleIntroSection`（:177） | 「You are an interactive agent...」身份、URL 规则、cyber-risk 边界 |
| 2 | `getSimpleSystemSection`（:190） | 权限模式说明、被拒绝后别重试、`<system-reminder>` 语义、prompt injection 警告、hooks 说明、自动压缩提示 |
| 3 | `getSimpleDoingTasksSection`（:203） | 软件工程行为准则（读后改、少过度设计、不乱提交等） |
| 4 | `getActionsSection`（:259） | `# Executing actions with care`：高风险操作先确认 |
| 5 | `getUsingYourToolsSection`（:273） | 优先专用工具、并行调用、Todo/Task 工具、探索类 agent 路由 |
| 6 | `getSimpleToneAndStyleSection`（:434） | 语气与风格 |
| 7 | `getOutputEfficiencySection`（:407） | 输出简洁度要求 |

然后，若 `shouldUseGlobalCacheScope()` 为真，插入分隔符 `SYSTEM_PROMPT_DYNAMIC_BOUNDARY`（`:117`，值为 `__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__`），之后是**动态段**。

动态段由 `src/constants/systemPromptSections.ts` 的 section registry 统一管理，常见的有：

| section | 来源 | 说明 |
| --- | --- | --- |
| `session_guidance` | `getSessionSpecificGuidanceSection`（:356） | AskUserQuestion 提示、`!` shell 提示、Agent 工具指引、Explore/Plan 路由、skills 的 `/name` 提示、验证契约（feature-gated） |
| `memory` | `loadMemoryPrompt`（`src/memdir/memdir.ts:448`） | 记忆系统提示词 |
| `env_info_simple` | `computeSimpleEnvInfo`（:675） | cwd、平台、OS、shell、日期、模型名等 |
| `language` | `settings.language`（:144） | `# Language\nAlways respond in ...` |
| `output_style` | 输出风格配置 | |
| `mcp_instructions` | `getMcpInstructions`（:603） | 已连接 MCP server 自报的 `instructions` |
| 其他 | `ant_model_override`、`scratchpad`、`frc`、`summarize_tool_results`、`token_budget`（TOKEN_BUDGET feature）、`brief`（KAIROS） | 大多 feature/ant 专属 |

`DEFAULT_AGENT_PROMPT` 在 `:799`；`enhanceSystemPromptWithEnvDetails`（`:801`）给子智能体追加环境说明与可选 skills 发现段。

### 3.3 系统提示词：变体

`getSystemPrompt` 开头依次判断：

- `getAgentProfile() === 'lean'`：返回数组里只有 `buildLeanSystemPrompt`（`src/constants/leanPrompt.ts:2`）。它是一整段紧凑文本 + 「Available tools: ...」+ cwd/平台/日期 + 可选语言/记忆，并**明确声明只允许用户显式选择的 skill、不自动发现**。lean 模式下 `Agent` 的 prompt 也有精简版（`src/tools/AgentTool/prompt.ts:77-80`），工具池只允许 `general-purpose` 和 `Explore`（`AgentTool.tsx:132-138`）。
- `CLAUDE_CODE_SIMPLE`：只有一行身份 + CWD/Date（`prompts.ts` 约 :472）；工具池也只保留 Bash / Read / Edit（`src/tools.ts:294` 的 `getTools`）。
- PROACTIVE / KAIROS 模式：另一套精简 prompt（`prompts.ts` 约 :488-513）。
- 标准模式：上面的静态段 + 动态段。

### 3.4 缓存边界与分块

系统提示词不是一整段字符串发出去的。`splitSysPromptPrefix`（`src/utils/api.ts:322`）与 `buildSystemPromptBlocks`（`src/services/api/claude.ts:4015`）负责分块并标注缓存范围。注释写得很清楚，分三种情况：

1. **存在 MCP 工具（`skipGlobalCacheForSystemPrompt`）**：attribution header（无缓存）+ prefix（`org`）+ 其余合并（`org`）。
2. **global cache 且找到 boundary**（第一方 API）：attribution header（无）+ prefix（无）+ **boundary 之前的静态段（`global`）** + boundary 之后的动态段（无）。
3. **默认（三方 provider 或无 boundary）**：attribution（无）+ prefix（`org`）+ 其余（`org`）。

`CLI_SYSPROMPT_PREFIXES` 来自 `src/constants/system.ts`。理解这一点很关键：**任何「每轮可能变化」的东西都不能放进静态段**，否则全量缓存失效。动态内容（MCP 指令、语言、记忆等）都放在 boundary 之后，或干脆用 attachment 注入。

### 3.5 用户上下文与系统上下文

- `getUserContext()`（`src/context.ts:158`，memoize）：CLAUDE.md 内容（经 `src/utils/claudemd.ts` 的 `getMemoryFiles` 发现 managed/user/project/AGENTS.md fallback/`.claude/rules` 等）与 `Today's date is ...` 等，返回 `{ [key: string]: string }`。
- `getSystemContext()`（`src/context.ts:117`，memoize）：git 状态等环境快照。
- 在主循环调用模型前：`prependUserContext(messagesForQuery, userContext)`（`src/utils/api.ts:450`）把用户上下文作为消息前缀；系统上下文用 `appendSystemContext`（`:438`）接在系统提示词后。
- 子智能体有优化：只读型（Explore、Plan）带 `omitClaudeMd`，在 GrowthBook `tengu_slim_subagent_claudemd`（默认 true）下省略 claudeMd 与 git 状态（`runAgent.ts:544-555`）。

### 3.6 工具描述

每个工具的描述来自 `tool.prompt(options)`（`src/Tool.ts`，返回 string），由 `toolToAPISchema` 转成 API 的 `tools` 数组元素：`name`、`description`、`input_schema`（zod → JSON Schema，`zodToJsonSchema`），外加 `strict`、`defer_loading`、`cache_control` 等扩展字段。Agent 工具的动态部分值得注意：默认把可用 agent 列表内嵌在描述里（`shouldInjectAgentListInMessages()` 为 false 时，`src/tools/AgentTool/prompt.ts:60`，GrowthBook `tengu_agent_list_attach` 默认 false）；若开启，则描述变静态，列表改用 `agent_listing_delta` attachment 发送，避免 MCP/插件变化导致 tool-schema 缓存失效。工具池的规则见 [5.3](#53-工具池装配)。

### 3.7 Skills 列表

Skill 列表**不在系统提示词里**，而是一条 `skill_listing` attachment：

- 入口：`getSkillListingAttachments`（`src/utils/attachments.ts:2830`），被 `getAttachmentMessages` 以 label `skill_listing` 调用（:904 附近）。
- 前提：`options.tools` 里必须有 `Skill` 工具，否则直接返回空；`NODE_ENV === 'test'` 时不发；lean 模式下 `peripheralAttachmentProducers` 集合（:1041 附近）里的 producer 全部跳过，包括 `skill_listing`。
- 增量：`sentSkillNames` 以 `agentId ?? ''` 为 key 记录已发过的 skill 名；resume 时 `suppressNextSkillListing` 把当前所有 skill 标记为已发，只补后续新增。
- 预算：`formatCommandsWithinBudget(commands, contextWindowTokens)`（`src/tools/SkillTool/prompt.ts:70`）。默认预算 = 上下文窗口 tokens × 4 × 1%（`SKILL_BUDGET_CONTEXT_PERCENT = 0.01`、`CHARS_PER_TOKEN = 4`、`DEFAULT_CHAR_BUDGET = 8000`），可用环境变量 `SLASH_COMMAND_TOOL_CHAR_BUDGET` 覆盖（:31-41）。每条描述先截断到 `MAX_LISTING_DESC_CHARS = 250`；超预算时 bundled 的保留完整描述，其余平分剩余预算；`maxDescLen < 20` 时非 bundled 只显示 `- name`。
- 候选过滤：`getSkillToolCommands`（`src/commands.ts:600`）只留 type 为 `prompt`、`!disableModelInvocation`、非 builtin，并要求 `loadedFrom` 或 `hasUserSpecifiedDescription` / `whenToUse`。MCP skills 由 `getMcpSkillCommands`（:584，`MCP_SKILLS` feature）追加。

### 3.8 其他注入面

- `appendSystemPrompt` / `customSystemPrompt`：来自 `ToolUseContext.options`，分别追加或**替换**主系统提示词。
- `CLAUDE.md` / 记忆：3.5 与 `loadMemoryPrompt`。
- **记忆附件**：`startRelevantMemoryPrefetch`（query.ts 每轮开头启动，settled 后消费成 `relevant_memories` attachment）；`nested_memory` 在读到子目录文件时注入该目录的 CLAUDE.md。
- **mcp_instructions_delta**、**deferred_tools_delta**、**agent_listing_delta** 等增量 attachment（见第 11 章）。
- **todo/task reminder**：`todo_reminders`（v2 任务是 `task_reminder` 语义）。
- **计划模式**：`plan_mode`、`plan_mode_exit`。

### 3.9 拼装一次 API 请求

把上面串起来，一次 `deps.callModel`（`query.ts` 约 :724）大致等价于：

```ts
{
  model: currentModel,
  system: buildSystemPromptBlocks(fullSystemPrompt),   // 分块 + cache_control
  tools: toolUseContext.options.tools.map(toolToAPISchema),
  messages: prependUserContext(messagesForQuery, userContext),
  thinking: thinkingConfig,
  stream: true,
  // options 里还带 fallbackModel、querySource、agents、maxOutputTokensOverride、
  // mcpTools、effortValue、taskBudget、agentId 等
}
```

流式解析、重试、模型回退在 `queryModelWithStreaming`（`src/services/api/claude.ts:879`）内部完成；主循环只消费它吐出的 `Message` 流。

### 3.10 小结：什么该放哪

| 想注入的东西 | 正确位置 |
| --- | --- |
| 对所有会话恒定的人设/规则 | 静态系统提示词（boundary 之前） |
| 每轮可能变化的环境、语言、MCP 指令 | 动态段（boundary 之后）或 attachment |
| 项目级说明 | CLAUDE.md（走 userContext） |
| 可发现的技能目录 | `skill_listing` attachment（有预算） |
| 可用 agent 目录 | Agent 工具描述内联，或 `agent_listing_delta` |
| 工具定义 | `tools` 数组，由 `tool.prompt` 提供 |
| 一次性提示 | attachment 或 user 消息（别改系统提示词） |

---

## 4. 主循环

### 4.1 QueryEngine 与 query()

- `QueryEngine`（`src/QueryEngine.ts:211`）持有 `abortController`、`permissionDenials`、`mutableMessages` 等；`submitMessage(prompt, options)`（:241）是单次请求入口，先做 `setCwd`、过滤工具/命令（如 Computer Use 专用路径）、构造用户消息，然后调用 `query()`，把产出的消息转换成 `SDKMessage`（`user` / `assistant` / `stream_event` / `system` / `result`）逐个 yield。结束时产出 `result`（`subtype: 'success' | 'error_during_execution'`，含 `duration_ms`、`num_turns`、`total_cost_usd`、`usage`、`modelUsage`、`permission_denials`、`result` 文本）。
- `ask()`（同文件约 :1552）是面向 SDK 的一次性封装。
- `query(params)`（`src/query.ts:237`）包一层 `queryLoop`（:270），负责 `notifyCommandLifecycle` 与 Computer Use 的 turn 清理；`queryLoop` 本体是 `AsyncGenerator`，yield 的联合类型为 `StreamEvent | RequestStartEvent | Message | TombstoneMessage | ToolUseSummaryMessage`，返回 `Terminal`（`{ reason: 'completed' | 'blocking_limit' | 'aborted_streaming' | ... }`）。

### 4.2 单次循环的完整步骤

`queryLoop` 维护一个 `state`（messages、toolUseContext、autoCompactTracking、turnCount 等），`while (true)` 每一轮：

1. **预取**：启动 `skillPrefetch`（非 lean）与整轮的 `pendingMemoryPrefetch`；yield `{ type: 'stream_request_start' }`。
2. **追踪**：`queryTracking = { chainId, depth: depth + 1 }`（根线程新 chainId，子线程继承父 chainId 并加 depth）。
3. **取有效历史**：`messagesForQuery = [...getMessagesAfterCompactBoundary(messages)]`（compact boundary 之前的消息不发给模型）。
4. **工具结果预算**：`applyToolResultBudget(messagesForQuery, contentReplacementState, persistReplacements)` —— 大结果替换/落盘记录，且在 microcompact 之前执行。
5. **压缩检查**：`shouldAutoCompact` / `autoCompactIfNeeded`（见 4.6）。
6. **拼请求**：`prependUserContext(messagesForQuery, userContext)`，`systemPrompt: fullSystemPrompt`，`tools`；进入 `while (attemptWithFallback)` 调 `deps.callModel`（:724）。
7. **消费流**：`assistant` 消息 push 进 `assistantMessages`；`tool_use` 块随流式到达即 `streamingToolExecutor.addTool(block, assistantMessage)` 并置 `needsFollowUp = true`；`stream_event` 直接转发给 UI/SDK。
8. **流结束后的异常分支**：流式回退（`streamingFallbackOccured`）时给旧 assistant 消息发 tombstone 并重建 executor；用户中断时补发缺失的 `tool_result` 并返回 `aborted_streaming`；模型错误则补 `yieldMissingToolResultBlocks` 并返回 `model_error`。
9. **工具结果**：`streamingToolExecutor.getRemainingResults()` 或（非流式路径）`runTools`；每个结果是一条 user 消息（含 `tool_result` 块）。
10. **附件与队列**：调用 `getAttachmentMessages(null, updatedToolUseContext, null, queuedCommandsSnapshot, [...messagesForQuery, ...assistantMessages, ...toolResults], querySource)`，产出 `queued_command`、`skill_listing`、`agent_listing_delta` 等；`removeFromQueue(consumedCommands)` 并 `notifyCommandLifecycle(uuid, 'started'/'completed')`；消费 memory prefetch 与 skill discovery prefetch。
11. **继续或结束**：若 `needsFollowUp` 继续下一轮；否则在回填 `state` 后走 Stop hooks、预算检查和返回路径（`query.ts:1157` 起）。

### 4.3 流式输出与工具并发执行

- `StreamingToolExecutor`（`src/services/tools/StreamingToolExecutor.ts`）的职责：模型还在流式输出时就开始执行已到达的工具调用。规则与 `runTools` 一致：
  - `isConcurrencySafe(input)` 为真的工具可以彼此并行；
  - 非并发安全工具独占执行（前面并发批次结束后才启动）；
  - 结果按「收到的顺序」缓冲输出，保证 `tool_result` 与 `tool_use` 的配对顺序稳定。
- 它持有自己的 `siblingAbortController`（父信号的子控制器）：一个 Bash 工具报错会立刻终止同批兄弟子进程，但不会终止父查询。
- `discard()`：流式回退时丢弃未完成/排队中的工具并生成合成错误结果。
- 非流式路径（如某些 SDK 调用）走 `runTools`（`src/services/tools/toolOrchestration.ts:19`）：`partitionToolCalls` 把连续只读调用分为一批 `runToolsConcurrently`（最大并发 `CLAUDE_CODE_MAX_TOOL_USE_CONCURRENCY`，默认 10），非只读逐个 `runToolsSerially`；并发批内的 `contextModifier` 先收集，批结束后按顺序 apply 到 `currentContext`。
- 工具进度通过 `onProgress` 生成 `ProgressMessage`（`tool_progress`），与最终 `tool_result` 分别 yield。

### 4.4 工具结果如何回到模型

工具执行产出的每条消息都是 `type: 'user'`、`content: [{ type: 'tool_result', tool_use_id, content, is_error? }]`，并带 `toolUseResult`（原始输出给 UI）与 `sourceToolAssistantUUID`。主循环把它们追加进 `toolResults`，与附件一起成为下一轮的输入。注意顺序：**先工具结果，再附件**（附件作为 `toolResults.push(attachment)` 追加），因为 API 不允许常规 user 消息夹在 `tool_use` 与 `tool_result` 之间。

### 4.5 循环何时结束

- 模型本轮没有返回任何 `tool_use`（`needsFollowUp === false`）→ 触发 Stop hooks（`runStopHooks` 相关逻辑）、`pendingToolUseSummary` 输出、token 预算判断，返回 `Terminal`；`QueryEngine` 产出 `result: success`。
- 命中阻塞上限（如 `blocking_limit`）、用户 abort、模型/API 错误、图片过大等各有对应 reason。
- `maxTurns`（Agent 定义或 SDK 配置）也计数终止。
- Stop hooks 可以通过 `decision: 'block'` / `continue: false` 影响是否继续（见第 10 章）。

### 4.6 上下文压缩

文件：`src/services/compact/autoCompact.ts` 与 `compact.ts`。

**阈值**（`autoCompact.ts`）：

- `getEffectiveContextWindowSize(model)` = 模型上下文窗口 − `MAX_OUTPUT_TOKENS_FOR_SUMMARY`（20_000）（:48-53）。
- `getAutoCompactThreshold(model)` = 有效窗口 − `AUTOCOMPACT_BUFFER_TOKENS`（13_000）（:150-158），可被 provider 环境变量百分比覆盖。
- 警告/错误阈值缓冲各 20_000；手动 `/compact` 留给模型的余量是 `MANUAL_COMPACT_BUFFER_TOKENS`（3_000）。
- 连续失败上限 `MAX_CONSECUTIVE_AUTOCOMPACT_FAILURES = 3`；rapid-refill 检测（3 轮窗口、最多 3 次、post-compact 占比阈值 0.75）。
- 开关：环境变量 `DISABLE_COMPACT`、`DISABLE_AUTO_COMPACT`；`shouldAutoCompact` 对 `querySource === 'session_memory' | 'compact'` 直接返回 false（避免递归/死锁），对 `feature('REACTIVE_COMPACT')` 与 `CONTEXT_COLLAPSE` 也有抑制分支。

**流程**：

1. 触发后调用 `compactConversation`（`compact.ts:509`）或局部压缩 `partialCompactConversation`（:896），产出 `CompactionResult`。
2. `buildPostCompactMessages(result)`（:452）重建「摘要 + 保留的近期消息」序列，并标注 compact boundary；`getMessagesAfterCompactBoundary` 保证下一轮只取边界后的消息。
3. 恢复附件：`createPostCompactFileAttachments`（最多 `POST_COMPACT_MAX_FILES_TO_RESTORE = 5` 个文件、总预算 `POST_COMPACT_TOKEN_BUDGET = 50_000`、单文件 `POST_COMPACT_MAX_TOKENS_PER_FILE = 5_000`）、`createSkillAttachmentIfNeeded`（单 skill 5_000、总预算 `POST_COMPACT_SKILLS_TOKEN_BUDGET = 25_000`）、plan 附件、async agent 附件等（:1618 起）。
4. Prompt-too-long：`promptTooLongRecovery.ts` 识别 413 并触发截断重试 / reactive compact（相关 feature 在外部构建中是关闭的）。

### 4.7 中断、回退与恢复

- **用户中断**：`abortController.abort()`。流式阶段被中断 → 消耗 executor 剩余结果，补发 `tool_result`，非 submit-interrupt 时输出中断消息，返回 `aborted_streaming`。已执行但未产出结果的工具由 `createToolResultStopMessage` 补位。
- **流式模型回退**（`fallbackModel`）：首轮已产出的 assistant/tool_use 消息全部发 `tombstone`，清空缓冲，重建 `StreamingToolExecutor` 后重试。
- **恢复（resume）**：会话消息持久化在 session 文件；`/resume`、`--resume`、Agent 的 `resumeAgentBackground` 会重建 `QueryEngine` 或 `runAgent`，从边界处继续。Skill listing 的 `suppressNextSkillListing` 和 `recordedUuids` / `alreadyPersistedMessageCount` 都服务于 resume 去重与增量落盘。

### 4.8 队列与中途注入

`src/utils/messageQueueManager.ts` 是进程级单例队列：

- `enqueuePendingNotification(command)`（:142）：写入一条 `QueuedCommand`（`value`、`mode`、`uuid`、`agentId?`、`origin?`、`isMeta?`、`priority?`）。
- `getCommandsByMaxPriority(priority)`（:525）：按优先级取命令；`isSlashCommand`（:541）用于把斜杠命令排除在中途 drain 之外（它们应在回合结束后由 `useQueueProcessor` 走 `processSlashCommand`）。
- `removeFromQueue(commands)`：消费后移除。
- 主循环 drain 规则（`query.ts` 约 :1740）：主线程（`querySource` 以 `repl_main_thread` 开头或 `=== 'sdk'`）只取 `agentId === undefined`；子智能体只取 `mode === 'task-notification' && agentId === currentAgentId`；用了 `Sleep` 工具的轮次放宽到 `'later'` 优先级。
- 消费形式：`getQueuedCommandAttachments`（`attachments.ts:1102`）把 `prompt` 和 `task-notification` 两种 mode 的命令转成 `attachment.type === 'queued_command'`（字段：`prompt`、`source_uuid`、`commandMode`、`origin`、`isMeta`、`imagePasteIds`）。所以后台任务完成通知最终**以 user-role 的 queued_command 附件出现在下一轮**。

---

## 5. 工具系统

### 5.1 Tool 的定义

所有工具通过 `buildTool`（`src/Tool.ts:804`）构造，自动补默认值（`isEnabled → true`、`isConcurrencySafe → false`、`isReadOnly → false`、`isDestructive → false`、`checkPermissions → allow`、`toAutoClassifierInput → ''`）。核心字段（`Tool` 类型，`Tool.ts:383`）：

| 字段 | 作用 |
| --- | --- |
| `name` / `aliases` | 模型可见名称；`aliases` 供旧名兼容（`runToolUse` 会回退到 `getAllBaseTools()` 查别名） |
| `inputSchema`（zod）/ `inputJSONSchema` | 参数校验 + 转 API schema（MCP 工具可直接给 JSON Schema） |
| `outputSchema` | 可选输出校验 |
| `call(args, context, canUseTool, parentMessage, onProgress)` | 真正执行，返回 `ToolResult` |
| `description(input, opts)` / `prompt(opts)` | 发给模型的工具描述（`prompt` 可动态拼 agent 列表等） |
| `validateInput(input, context)` | 执行前业务校验（`{ result: true } \| { result: false, message, errorCode }`） |
| `checkPermissions(input, context)` | 工具专属权限（返回 allow/deny/ask/passthrough） |
| `isEnabled()` | 是否进入工具池 |
| `isConcurrencySafe(input)` / `isReadOnly(input)` | 并发与只读判定 |
| `isDestructive` / `interruptBehavior` | 破坏性标记；运行中收到新消息时 `cancel` 还是 `block` |
| `maxResultSizeChars` | 超过则结果落盘、模型只看到预览 |
| `shouldDefer` / `alwaysLoad` / `searchHint` | 工具搜索（ToolSearch）下的延迟加载与关键词 |
| `mcpInfo` / `isMcp` | MCP 工具标记 `{ serverName, toolName }` |
| `getPath`、`getToolUseSummary`、`userFacingName` 等 | UI 与权限匹配辅助 |

### 5.2 ToolUseContext 与权限上下文

`ToolUseContext`（`Tool.ts:164`）是工具执行期的一切入口：

```ts
type ToolUseContext = {
  options: {
    commands: Command[]
    tools: Tools                       // 本次查询可见的工具池（模型看到的同一份）
    mainLoopModel: string
    thinkingConfig: ThinkingConfig
    mcpClients: MCPServerConnection[]
    mcpResources: Record<string, ServerResource[]>
    agentDefinitions: AgentDefinitionsResult
    isNonInteractiveSession: boolean
    customSystemPrompt?: string
    appendSystemPrompt?: string
    querySource?: QuerySource
    // …refreshTools、refreshMainLoopModel、maxBudgetUsd 等
  }
  abortController: AbortController
  readFileState: FileStateCache         // 已读文件状态（缓存/去重）
  getAppState(): AppState
  setAppState(f): void
  setAppStateForTasks?(f): void
  setInProgressToolUseIDs(f): void
  updateFileHistoryState(updater): void
  // …nestedMemoryAttachmentTriggers、dynamicSkillDirTriggers、
  //    skillSelectionState、addNotification 等
}
```

`ToolPermissionContext`（`Tool.ts:124`，`DeepImmutable`）：

```ts
type ToolPermissionContext = {
  mode: 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk' | 'auto' | 'bubble'
  additionalWorkingDirectories: Map<string, AdditionalWorkingDirectory>
  alwaysAllowRules: ToolPermissionRulesBySource   // 按来源（userSettings/projectSettings/...）
  alwaysDenyRules: ToolPermissionRulesBySource
  alwaysAskRules: ToolPermissionRulesBySource
  isBypassPermissionsModeAvailable: boolean
  isAutoModeAvailable?: boolean
  shouldAvoidPermissionPrompts?: boolean          // 后台 agent 无法弹 UI 时自动拒绝
  prePlanMode?: PermissionMode
}
```

`auto` 仅在 `feature('TRANSCRIPT_CLASSIFIER')` 时存在；`bubble` 是内部模式（fork 子智能体把权限请求冒泡给父终端）。

### 5.3 工具池装配

调用链（`src/tools.ts`）：

1. `getAllBaseTools()`（:209）：**所有可能工具的真相源**，按环境变量与 feature 拼装。包含 `Agent`、`TaskOutput`、`Bash`、`Glob`/`Grep`（嵌入式搜索工具存在且非 lean 时移除）、`ExitPlanMode`、`FileRead`、`FileEdit`、`FileWrite`、`NotebookEdit`、`WebFetch`、`TodoWrite`、`WebSearch`、`TaskStop`、`AskUserQuestion`、`Skill`、`EnterPlanMode`、`TaskCreate/Get/Update/List`（Todo v2）、`SendMessage`、`ScheduledTask`、`ThemeDiy`、`Brief`、`ImageGen/Edit`、`ListMcpResources`、`ReadMcpResource`、`ToolSearch`（乐观开启时）等，以及 ant-only / feature-gated 工具（`REPL`、`Sleep`、cron 系列、`Monitor`、`TeamCreate/TeamPlan/TeamDelete` 等）。
2. `filterToolsByDenyRules(permissionContext)`（:285）：**整工具被 deny 规则（无 ruleContent）匹配时直接从池里剔除**——包括 `mcp__server` 前缀规则剔除整个 MCP server 的工具。模型根本看不到它们。
3. `getTools(permissionContext)`（:294）：应用 `CLAUDE_CODE_SIMPLE`（只留 Bash/Read/Edit）、REPL 模式隐藏原语工具、`filterAgentProfileTools`（lean 白名单）和 `isEnabled()`。
4. `assembleToolPool(permissionContext, mcpTools)`（:373）：内建池 + MCP 工具，`uniqBy(name)`（内建优先），并对两侧分别排序以保证 API 请求前缀稳定（注释里明确这是缓存策略）。`getMergedTools`（:413）是另一处合并入口。
5. `TOOL_PRESETS`（:177）是预设分组；`TOOL_PRESETS`/`getToolsForDefaultPreset` 决定默认权限配置里哪些工具默认允许。

最终 `ToolUseContext.options.tools` 就是传给 API 的同一组工具。

### 5.4 工具调用的固定管线

入口 `runToolUse(toolUse, assistantMessage, canUseTool, toolUseContext)`（`src/services/tools/toolExecution.ts:338`）：

1. **未解析输入**：`isUnparsedToolInput` 检测 JSON 解析失败，直接回 `InputValidationError` tool_result（:344-372）。
2. **查工具**：`findToolByName(toolUseContext.options.tools, name)`；找不到时看 `getAllBaseTools()` 里是否有同名 `aliases`（:376-386）；再找不到回 `No such tool available`（:395-435）。
3. **取消检查**：`abortController.signal.aborted` 则回取消消息（:445-491）。
4. **进入 `streamedCheckPermissionsAndCallTool` → `checkPermissionsAndCallTool`（:624）**，依次：
   - `tool.validateInput(input, context)`（:710）：业务校验失败（如 Skill 的 errorCode）直接返回错误，不再走权限。
   - `runPreToolUseHooks`（:829）：PreToolUse hooks 可 `stop`、提供 `hookPermissionResult`、`updatedInput`、`additionalContext`。
   - `resolveHookPermissionDecision(hookPermissionResult, ...)`：把 hook 结论合入权限判定。
   - `canUseTool(tool, input, context, assistantMessage, toolUseID)` → `hasPermissionsToUseTool`（`src/utils/permissions/permissions.ts:481`，实现 `hasPermissionsToUseToolInner` :1195）。
   - 允许 → `tool.call(...)`；进度经 `onProgress` 推出；结果经 `processToolResultBlock` / `processPreMappedToolResultBlock`（`src/utils/toolResultStorage.ts`）做大小预算/落盘处理。
   - `runPostToolUseHooks`（:1515）；执行抛错走 `runPostToolUseFailureHooks`。
   - 产出 `tool_result` user 消息（成功或 `is_error: true`）。

**无头/后台行为**：`canUseTool` 在交互终端是 `useCanUseTool`（`src/hooks/useCanUseTool.tsx:27`），allow 直接放行，deny 返回，ask 进 UI 权限对话框（或 coordinator/swarm 处理器）；非交互会话由 `shouldAvoidPermissionPrompts` 自动拒绝 ask。权限结果的 `updatedInput` 会替换后续真正传给 `tool.call` 的入参。

### 5.5 权限判定顺序

`hasPermissionsToUseToolInner`（`permissions.ts:1195`）的顺序（与注释编号一致）：

1. **1a** 整工具 deny 规则 → deny。
2. **1b** 整工具 ask 规则 → ask（bypass 模式跳过；启用沙箱且 `autoAllowBashIfSandboxed` 的 Bash 除外）。
3. **1c** 调 `tool.checkPermissions(input, ctx)`（每个工具自己的细粒度逻辑，如 Bash 的子命令规则、文件编辑的路径检查）。
4. **1d** 工具实现返回 deny → 直接 deny（bypass 也不能越过）。
5. **1e** 工具 `requiresUserInteraction()` 且返回 ask → 即使在 bypass 下也 ask。
6. **1f** 工具返回的内容级 ask 规则（`decisionReason.type === 'rule'` 且 `ruleBehavior === 'ask'`）→ ask（bypass 忽略）。
7. **1g** 安全检查（`.git/`、`.claude/`、`.vscode/`、shell 配置等，`safetyCheck`）→ ask（bypass 忽略）。
8. **2a** bypass 模式（`bypassPermissions`，或 plan 模式且 `isBypassPermissionsModeAvailable`）→ allow。
9. **2b** 整工具 allow 规则 → allow。
10. 后续继续按模式/规则收尾；无匹配则进入 ask 流程（交互弹框 / `auto` 模式分类器 / 无头自动拒绝）。

规则来源 `PERMISSION_RULE_SOURCES` = setting sources + `cliArg` + `command` + `session`；规则形如 `ToolName` 或 `ToolName(content)`（如 `Bash(git *)`、`mcp__server`）。`PermissionResult` 形状：

```ts
type PermissionResult =
  | { behavior: 'allow'; updatedInput?: Record<string, unknown>; decisionReason?: PermissionDecisionReason }
  | { behavior: 'deny'; message?: string; decisionReason?: PermissionDecisionReason }
  | { behavior: 'ask'; message?: string; updatedInput?: Record<string, unknown>;
      suggestions?: PermissionUpdate[]; pendingClassifierCheck?: unknown; decisionReason?: PermissionDecisionReason }
```

### 5.6 并发规则

- 只读安全由每个工具的 `isConcurrencySafe(input)` 决定（默认 false，fail-closed）。解析失败或抛错按 false 处理（`toolOrchestration.ts:99-108`）。
- `partitionToolCalls`：连续的并发安全调用成为一批并行；其余各自成批串行。
- 并发上限 `getMaxToolUseConcurrency()`：`CLAUDE_CODE_MAX_TOOL_USE_CONCURRENCY`，默认 10。
- `StreamingToolExecutor` 还支持「先到先跑」：流式输出过程中非并发安全工具会等待独占窗口，完成后按收到顺序 emit 结果。
- 子智能体并发（`subagentConcurrency.ts`）与工具并发是两回事，见 [8.9](#89-递归并发与权限)。

### 5.7 关键内置工具（速查）

| 工具 | 目录 | 备注 |
| --- | --- | --- |
| `Read` / `Edit` / `Write` | `src/tools/FileReadTool`、`FileEditTool`、`FileWriteTool` | Read 处理去重/行数限制，并触发条件技能扫描与目录记忆；Edit/Write 记录 fileHistory |
| `Bash` | `src/tools/BashTool` | 细化 `checkPermissions`（子命令拆分、沙箱）；`run_in_background` |
| `Glob` / `Grep` | `src/tools/GlobTool`、`GrepTool` | 嵌入式搜索工具（ant）下可能被移除 |
| `NotebookEdit` | `src/tools/NotebookEditTool` | Jupyter 单元格编辑 |
| `WebFetch` / `WebSearch` | `src/tools/WebFetchTool`、`WebSearchTool` | 外部信息 |
| `TodoWrite` / `TaskCreate` `TaskGet` `TaskUpdate` `TaskList` | `src/tools/TodoWriteTool`、`src/tools/Task*Tool` | v1 vs v2 由 `isTodoV2Enabled()` 切换 |
| `TaskOutput` / `TaskStop` | `src/tools/TaskOutputTool`、`TaskStopTool` | 读取/停止后台任务 |
| `Skill` | `src/tools/SkillTool` | 模型侧触发 Skill，见第 7 章 |
| `Agent` | `src/tools/AgentTool` | 派生子智能体，见第 8 章 |
| `SendMessage` | `src/tools/SendMessageTool` | 给运行中的 agent 发消息 / 唤醒停止的 agent |
| `AskUserQuestion` | `src/tools/AskUserQuestionTool` | 向用户提结构化问题 |
| `EnterPlanMode` / `ExitPlanMode` | `src/tools/EnterPlanModeTool`、`ExitPlanModeTool` | 计划模式切换 |
| `ListMcpResources` / `ReadMcpResource` | `src/tools/` 同名目录 | MCP 资源 |
| `TeamCreate` / `TeamPlan` / `TeamDelete` | `src/tools/Team*Tool` | agent swarms（`isAgentSwarmsEnabled()`） |
| `ToolSearch` | `src/tools/ToolSearchTool` | 延迟加载工具的检索 |
| `Sleep` / cron / `Monitor` / `Workflow` / `ScheduledTask` / `ThemeDiy` / `Brief` / `ImageGen` / `ImageEdit` | 各目录 | feature 或桌面端条件装配 |

### 5.8 新增一个内置工具

1. 在 `src/tools/NewTool/` 建 `NewTool.ts`（或 `.tsx`）：用 `buildTool({ name, inputSchema: lazySchema(() => z.object({...})), call, prompt, ... })`。参考 `SkillTool.ts:331-340`。
2. `prompt()` 写好给模型看的描述（何时用、何时不用、参数含义），它是工具 schema 的一部分，会进入缓存前缀，尽量稳定。
3. 实现 `validateInput`（业务前置条件）与 `checkPermissions`（如有内容级规则）；只读工具实现 `isConcurrencySafe` 返回 `true`（按入参判定）。
4. 在 `getAllBaseTools()`（`src/tools.ts:209`）加入；如需 feature 门控，用 `feature()` 或环境变量在模块顶层条件引入（便于 DCE）。
5. 如需默认允许，更新 `TOOL_PRESETS` / 权限默认配置。
6. 写同目录 `*.test.ts` 回归（按 `src/AGENTS.md` 要求），并在 `scripts/quality-gate/mock-llm/` 里按需要补 user-visible 场景。跑 `bun run check:impact` 选择后续检查。

---

## 6. MCP

### 6.1 配置与传输

配置与类型都在 `src/services/mcp/types.ts`：

- **作用域** `ConfigScope`：`local` | `user` | `project` | `dynamic` | `enterprise` | `claudeai` | `managed`。每条配置带 `scope`（`ScopedMcpServerConfig`），插件提供的还要带 `pluginSource`。
- **传输** `Transport`：`stdio` | `sse` | `sse-ide` | `http` | `ws` | `sdk`（另有内部 `ws-ide`、`claudeai-proxy`）。
- **配置形状**：
  - stdio：`{ type?: 'stdio', command, args?, env?, cwd? }`
  - sse / http：`{ type, url, headers?, headersHelper?, oauth? }`
  - ws：`{ type: 'ws', url, headers?, headersHelper? }`
  - sdk：`{ type: 'sdk', name }`（进程内 SDK server）
  - oauth：`{ clientId?, callbackPort?, authServerMetadataUrl?, scopes?, xaa? }`（XAA = Cross-App Access，见 schema 注释）
- 项目级配置文件是 `.mcp.json`（`McpJsonConfig = { mcpServers: Record<string, McpServerConfig> }`）；settings 与动态配置也汇总进 `AppState.mcp.clients`。桌面端 `--mcp-config`、`/reload-plugins`（`pluginReconnectKey`）会触发重连。

### 6.2 连接状态机

`MCPServerConnection` 是判别联合（`types.ts:182-228`）：

```ts
type MCPServerConnection =
  | { type: 'connected'; name; client: Client; capabilities; serverInfo?; instructions?; config; cleanup() }
  | { type: 'failed'; name; config; error? }
  | { type: 'needs-auth'; name; config }
  | { type: 'pending'; name; config; reconnectAttempt?; maxReconnectAttempts? }
  | { type: 'disabled'; name; config }
```

`AppState.mcp` 保存 `clients`、`tools`、`commands`、`resources`、`pluginReconnectKey`。连接逻辑集中在 `src/services/mcp/client.ts`（以及 `useManageMCPConnections.ts`）。

### 6.3 工具：命名与装配

- 工具名规范：`mcp__<server>__<tool>`（`normalizeNameForMCP`，`src/services/mcp/normalization.ts`）；`tool.mcpInfo = { serverName, toolName }` 保存原始名（未归一化）。`CLAUDE_AGENT_SDK_MCP_NO_PREFIX` 模式下可去掉前缀。
- 发现到的工具经 `assembleToolPool` 与内建模工具合并（内建优先去重）。`filterMcpToolsByDisabledConnectors` 过滤被禁用的连接器。
- 权限规则可用 `mcp__server` 整段 deny（工具池阶段就过滤）或 `mcp__server__tool` 精确匹配。
- 调用时走与内建工具**完全相同**的 `runToolUse` 管线（`validateInput` → hooks → 权限 → call），只是 `isMcp: true`，失败时可能抛 `McpAuthError` / `McpToolCallError`。`PostToolUse` hook 可通过 `updatedMCPToolOutput` 修改 MCP 工具输出。
- ToolSearch 延迟加载：MCP 工具可通过 `_meta['anthropic/alwaysLoad']` 设 `alwaysLoad`；`deferred_tools_delta` attachment 负责延迟工具目录的增量通知。

### 6.4 Prompts → Commands

`fetchCommandsForClient`（`src/services/mcp/client.ts:2423`，`memoizeWithLRU`）把 MCP server 的 prompts 转成 `Command`：

- `name: mcp__<server>__<prompt>`，`type: 'prompt'`，`source: 'mcp'`，`loadedFrom: 'mcp'`；
- `getPromptForCommand(args, ctx)` 内部调 MCP 的 `prompts/get` 并把返回消息转成 `ContentBlockParam[]`。
- 缓存以 server 配置为 key，可在 reload 时清除（`fetchCommandsForClient.cache.delete`，:700 附近）。
- 这些命令会出现在斜杠命令与 Skill 列表（`getMcpSkillCommands`）中。

### 6.5 Resources 与 Instructions

- **Resources**：`AppState.mcp.resources`（`Record<string, ServerResource[]>`）+ `ToolUseContext.options.mcpResources`。支持 `@server:uri` 提及生成 `mcp_resource` attachment（`processMcpResourceAttachments`，`attachments.ts:2203`），以及模型主动调用 `ListMcpResources` / `ReadMcpResource` 工具。
- **Instructions**：连接成功后 server 自报的 `instructions` 会进系统提示词（`getMcpInstructions(mcpClients)`，`src/constants/prompts.ts:603`），或增量协议 `mcp_instructions_delta` attachment（`isMcpInstructionsDeltaEnabled`）。
- **Elicitation**：`ToolUseContext.handleElicitation` 处理 MCP 的 URL elicitation（-32042）；SDK/print 走 structuredIO，REPL 走队列 UI。相关 hook 事件 `Elicitation` / `ElicitationResult`。

### 6.6 MCP Skills

`feature('MCP_SKILLS')` 控制，相关模块 `src/skills/mcpSkillBuilders.ts`、`mcpSkills.ts`。撰写时本地构建为 **off**，`src/services/skillSearch/*` 等是 stub，所以实际行为以开启构建为准。`getMcpSkillCommands`（`src/commands.ts:584`）在命令系统里读取 `AppState.mcp.commands` 中可当作 skill 的部分。

### 6.7 认证

`NeedsAuthMCPServer` 表示 server 要求 OAuth。配置支持 `oauth.clientId/callbackPort/authServerMetadataUrl/scopes` 与 `headersHelper`（外部命令动态生成 headers）；OAuth token 与回调流程在 `src/services/mcp/` 的认证子模块中完成（`McpAuthError` 由 client 抛出）。token 不要写进配置或提交。

### 6.8 接入一个新 MCP Server

1. 在 `.mcp.json` 或 settings 中加配置，例如：

```json
{
  "mcpServers": {
    "docs": {
      "type": "http",
      "url": "https://example.com/mcp",
      "headers": { "X-Api-Key": "…" }
    }
  }
}
```

2. 启动后检查 `AppState.mcp.clients`（`/mcp` 界面）状态是否为 `connected`；`failed` 看 `error`，`needs-auth` 走认证。
3. 确认工具以 `mcp__docs__xxx` 出现在模型工具池（或 `deferred_tools_delta`）。
4. 如需限制，用 `permissions` 规则 `mcp__docs` deny 或 `mcp__docs__search` allow。
5. 测试时用 loopback server 或 mock client，别连真实第三方服务。

---

## 7. Skills

### 7.1 来源与优先级

技能来源（由 `src/skills/skillRoots.ts` 与 `src/commands.ts` 汇总）：

| 优先级（高 → 低） | 来源 | 磁盘位置 |
| --- | --- | --- |
| 1 | bundled（内置在二进制里） | `src/skills/bundled/`，`registerBundledSkill`（`bundledSkills.ts:53`） |
| 2 | builtinPlugin | 内置插件 |
| 3 | managed（企业） | managed skill 目录 |
| 4 | user | `getClaudeConfigHomeDir()/skills`、`$HOME/.agents/skills` |
| 5 | project | 从 cwd 向上直到 git root 的 `.claude/skills` 与 `.agents/skills` |
| 6 | --add-dir 额外目录 | `addSkillDirectories`（`loadSkillsDir.ts:1063`） |
| 7 | workflow / plugin commands / plugin skills | 插件系统 |
| 8 | `COMMANDS()` 内置斜杠命令 | `src/commands.ts` |

细节：

- `.claude` 与 `.agents` 冲突时 `.claude` 胜出（`outranksClaimedSkill`，`skillRoots.ts:194`；`.agents` 是 agentskills.io 跨客户端约定）。
- `.agents` 目录可用设置 `disableAgentSkillsDirectory` 或环境变量 `CLAUDE_CODE_DISABLE_AGENT_SKILLS_DIR` 关闭（`isAgentSkillsDirectoryEnabled`，:53）。
- `getSkillDirCommands` 是 memoize 的（`loadSkillsDir.ts` 约 :750-943），`clearSkillCaches`（:945）在配置变化时清。
- 命令优先级由 `loadAllCommands`（`src/commands.ts:447`）按 bundled → builtinPlugin → skillDir（managed→user→project）→ workflow → plugin commands → plugin skills → COMMANDS() 归并。

### 7.2 SKILL.md 与 frontmatter

一个 Skill 是一个目录，核心文件 `SKILL.md`（子代理类型是 `.claude/agents/*.md`）。YAML frontmatter 字段来自 `FrontmatterData`（`src/utils/frontmatterParser.ts:10-59`）：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `description` | string | 列表与工具里看到的简介（列表里截断到 250 字符） |
| `when_to_use` | string | 何时使用，进入列表/命令描述 |
| `argument-hint` | string | 参数提示（如 `[issue-number]`） |
| `allowed-tools` | string \| string[] | 激活期间允许的工具（`contextModifier` 应用） |
| `model` | string | 技能执行时的模型别名；`'inherit'` 表示继承 |
| `effort` | string | 思考/推理强度（low/medium/high/max 或数字） |
| `user-invocable` | string | `'true'` 允许 `/name`；`'false'` 仅模型可调（`createSkillCommand` 会据此设 `isHidden`，`loadSkillsDir.ts:352`） |
| `disable-model-invocation` | string | 禁止模型通过 Skill 工具调用（仅用户可 `/name`） |
| `hooks` | HooksSettings | 调用本 skill 时临时注册的 hooks（`registerSkillHooks`，`once: true` 只跑一次） |
| `context` | `'inline' \| 'fork'` | 默认 `inline`（展开进当前对话）；`fork` 在子智能体里运行 |
| `agent` | string | `context: fork` 时使用的 agent 类型 |
| `paths` | string \| string[] | 条件技能：只有模型读写匹配路径的文件后才激活 |
| `shell` | string | 正文 `!` 块使用的 shell（`bash` 默认 / `powershell`）；不读 settings |
| `version` | string | 版本号 |
| `hide-from-slash-command-tool` | string | 旧字段：对 SlashCommand 工具隐藏 |
| `skills` | string | 仅 agent 用：预加载的 skill 名列表（逗号分隔） |

正文支持占位符：`$ARGUMENTS`、`${CLAUDE_SKILL_DIR}`、`${CLAUDE_SESSION_ID}`，以及 `` !`command` `` / ```` ```! ```` 内联 shell（展开实现见 `loadSkillsDir.ts:283-305`；MCP 来源跳过内联 shell）。`getPromptForCommand` 的内容会包一层基目录提示，便于 skill 引用相对资源。

### 7.3 发现、条件技能与动态激活

- **启动加载**：`getSkillDirCommands` 扫描各 root；frontmatter 里带 `paths` 的 skill 不进主列表，而是放进 `conditionalSkills` Map（`loadSkillsDir.ts:966`）。
- **路径触发**：`discoverSkillDirsForPaths`（:1000-1055）从被访问文件路径向上遍历到 cwd，找 `.claude/skills` 与 `.agents/skills`，跳过被 gitignore 的目录，由深到浅；`activateConditionalSkillsForPaths`（:1137-1198）用 ignore 库做 gitignore 式匹配，命中的条件技能进入 `dynamicSkills` 并 emit `skillsLoaded`。触发点接在 FileReadTool（:591-602）/ FileEditTool / FileWriteTool 等。
- **清理**：`clearSkillCaches`（:945）、`clearDynamicSkills`（:1210）；`resetSentSkillNames`（`attachments.ts:2781`）与 `suppressNextSkillListing`（:2802）用于新会话/resume。
- **bundled**：`initBundledSkills()`（`src/skills/bundled/index.ts`）按 feature 注册（AGENT_TRIGGERS/loop、KAIROS/dream 等）；build 目录里只有 `debug.ts`、`skillify.ts`（明确 `disableModelInvocation: true`）、`batch.ts` 等少数。带 `files` 的 bundled skill 首次调用时提取到磁盘（`getBundledSkillExtractDir`）。

### 7.4 列表注入与预算

见 [3.7](#37-skills-列表)。补充两点：

- 哪些技能对模型"可调"：`getSkillToolCommands`（`src/commands.ts:600`）过滤；`disableModelInvocation` 的技能仍可 `user-invocable` 供 `/name` 使用。
- 技能发现（`EXPERIMENTAL_SKILL_SEARCH`，本构建 off）：开启后通过 `skill_discovery` attachment 与 `src/services/skillSearch/prefetch.ts` 的异步发现替代全量列表，仅 bundled + MCP 留在线列表；当前仓库该目录是 stub，`feature('EXPERIMENTAL_SKILL_SEARCH')` 为 false 时相关代码被 DCE 掉。
- lean 模式：不注入 `skill_listing`，仅用户显式 `/name` 或 picker 选择的 skill 可用（`isLeanCompatibleSkill`，`src/utils/agentProfile.ts:242`）。

### 7.5 两条调用路径

**A. 用户输入 `/skill-name args`**

1. `processUserInput` → `processSlashCommand`。
2. 查命令（`getCommand`），type 必须为 `prompt`（或本地命令）。
3. 调 `command.getPromptForCommand(args, context)` 得到内容块（此时 `$ARGUMENTS` 等已展开）。
4. `inline`：格式化为 user 消息（带 `command-message` 元数据，`formatSkillLoadingMetadata`）进主对话；`contextModifier` 应用 `allowed-tools` / `model` / `effort`；注册 skill hooks。
5. `fork`：`executeForkedSkill`（`SkillTool.ts:125`）用 `prepareForkedCommandContext`（`src/utils/forkedAgent.ts:191-232`）在子 agent 里跑，不把 SKILL.md 全文塞进主上下文。

**B. 模型调用 `Skill` 工具**

`SkillTool`（`src/tools/SkillTool/SkillTool.ts`）：

- `validateInput`（:354-430）：检查命令存在、是 prompt 类型、`disableModelInvocation`（:422，errorCode 6 等 1/2/4/5/6 表示不同失败原因）。
- `checkPermissions`：权限规则 + `SAFE_SKILL_PROPERTIES`（只读安全的白名单字段；deny/allow 规则可覆盖）。
- 执行分支（:642-643）：`command.context === 'fork'` → `executeForkedSkill`；否则取出 `getPromptForCommand` 结果作为 tool_result 返回给模型，并修改上下文（`contextModifier`：allowedTools、model、effort）与注册 hooks。
- `getAllCommands`（:81-94）合并本地与 MCP skills（MCP skills 仅在 feature 开启时）。

### 7.6 SkillTool 执行细节

- **上下文修改**：`contextModifier` 是工具执行结果的一部分，`runTools` / `runToolsSerially` 会把它应用到后续的 `currentContext`；并发批则在批结束后按顺序 apply。因此 skill 的 `allowed-tools` 只影响激活后的工具可用性。
- **hooks 注册**：`registerSkillHooks` 遍历 `HOOK_EVENTS` 把 frontmatter `hooks` 注册进会话；`once: true` 的 hook 执行一次后移除（`src/utils/hooks/registerSkillHooks.ts`）。`skillRoot` 用来给 skill hooks 设置 `CLAUDE_PLUGIN_ROOT`。
- **参数**：`$ARGUMENTS` 替换为用户传入的原始字符串；`argument-hint` 只用于 UI 提示。
- **错误**：`validateInput` 的 errorCode 让模型可据此纠错（例如被 `disable-model-invocation` 拒绝时提示改用 `/name`）。

### 7.7 fork 执行的 Skill

`context: fork` 的技能（也可指定 `agent: general-purpose` 等）：
1. `prepareForkedCommandContext` 构造子 agent 的上下文（提示词内容、agent 定义、父 `ToolUseContext`）。
2. 走 `runAgent`，其结果作为 tool_result 返回（或由 `SkillTool` 包装）。
3. 子 agent 有自己的消息历史与 token 预算；技能正文不膨胀主会话。这与 Agent 工具的 fork 子智能体（[8.7](#87-fork继承上下文的子智能体)）不是一个机制：前者 fork 的是"技能执行"，后者 fork 的是"父对话上下文"。

### 7.8 Skill 里的 hooks 与参数展开

- frontmatter `hooks` 的键是 HOOK_EVENTS 名（PreToolUse、PostToolUse、Stop 等），值是 matcher + hooks 数组，由 `HooksSchema` 校验（`loadSkillsDir.ts`）。
- `shell: powershell` 只影响该 skill 文件里的 `!` 块。
- 内联 shell 用 `BashTool`/shell 执行并捕获 stdout/stderr；不要在 skill 里做需要交互的命令。

### 7.9 新增一个 Skill

1. 在 `.claude/skills/<name>/SKILL.md`（或 `~/.claude/skills/...`）写 frontmatter + 正文；需要脚本/资源就放同目录，正文用 `${CLAUDE_SKILL_DIR}` 引用。
2. 想只让用户调用：加 `disable-model-invocation: true`；想只让模型发现、不让 `/name` 调用：`user-invocable: false`。
3. 想按文件路径触发：给 `paths: ["**/*.ts"]` 之类（条件技能）。
4. 想独立上下文运行：`context: fork`，可选 `agent`。
5. 需要临时工具限制或换模型：`allowed-tools`、`model`、`effort`。
6. 修改后 `clearSkillCaches` 会自动在主流程触发（或重开会话）；写测试时可 `resetSentSkillNames`。
7. 用 `bun run check:impact` 选择相关检查；skill 加载相关单测在 `src/skills/` 与 `src/tools/SkillTool/` 旁。

---

## 8. 子智能体

### 8.1 内置与自定义 Agent

内置定义在 `src/tools/AgentTool/built-in/`：

| agentType | 文件 | 定位 |
| --- | --- | --- |
| `general-purpose` | `generalPurposeAgent.ts` | 默认（省略 `subagent_type` 时），通用研究/实现 |
| `Explore` | `exploreAgent.ts` | 只读探索，`omitClaudeMd`；工具池只读 |
| `Plan` | `planAgent.ts` | 只读规划 |
| `verification` | `verificationAgent.ts` | 验证（`VERIFICATION_AGENT` feature；本构建 off） |
| `statusline-setup` | `statuslineSetup.ts` | 配置状态栏 |
| `claude-code-guide` | `claudeCodeGuideAgent.ts` | 回答 Claude Code 用法 |

`AgentDefinition` 概念结构（`src/tools/AgentTool/loadAgentsDir.ts` 约 :92-123，另有 `skills` 透传 :542-543、`:749-790`）：

```ts
type AgentDefinition = {
  agentType: string
  whenToUse: string
  tools?: string[]           // 允许列表（'*' 表示全部）
  disallowedTools?: string[]
  maxTurns?: number
  model?: string             // 别名或 'inherit'
  permissionMode?: PermissionMode // 子代理的权限模式，如 'bubble'
  source: 'built-in' | 'user' | 'project' | 'plugin' | ...
  baseDir: string
  getSystemPrompt(context): Promise<string> | string
  skills?: string[]          // 预加载的 skill 名
  omitClaudeMd?: boolean
  effort?: EffortValue
  provider?: string          // 绑定 provider（agent provider route）
  // …criticalSystemReminder_EXPERIMENTAL 等
}
```

**自定义 Agent**：项目 `.claude/agents/*.md`、用户 `~/.claude/agents/*.md`、插件提供的 agents（`loadPluginAgents`）；frontmatter 支持 `description`、`tools`、`model`、`permissionMode`、`skills`、`effort` 等。本仓库当前没有 `.claude/agents` 目录，`~/.claude/agents` 在测试环境也应为空。

**Agent 列表注入**：默认内联在 Agent 工具描述里（`formatAgentLine`：`- type: whenToUse (Tools: ...)`，`prompt.ts:44`）；开启 `tengu_agent_list_attach` 后改由 `agent_listing_delta` attachment 发送（`shouldInjectAgentListInMessages`，:60）。`allowedAgentTypes` 可在 Agent 工具定义里限制可派生类型。

### 8.2 Agent 工具契约

Schema（`src/tools/AgentTool/AgentTool.tsx:88-171`，用 `lazySchema` 按 profile/feature 裁剪）：

```ts
// 输入
{
  description: string            // 3-5 词简述
  prompt: string                 // 任务说明
  subagent_type?: string         // 省略 → general-purpose，或 fork（feature 开启时）
  model?: 'fable' | 'sonnet' | 'opus' | 'haiku'
  run_in_background?: boolean    // 后台运行（fork 强制异步 / 后台任务关闭时被 omit）
  name?: string                  // 命名后可被 SendMessage 寻址
  team_name?: string             // 与 name 一起进入 team 流程
  mode?: PermissionMode          // teammate 的权限模式
  isolation?: 'worktree' | 'remote' // remote 仅 ant
  cwd?: string                   // KAIROS；与 worktree 互斥
}

// 输出（同步）
{ status: 'completed', ...agentToolResultSchema, prompt: string }
// 输出（异步）
{ status: 'async_launched', agentId, description, prompt, outputFile, canReadOutputFile? }
```

lean profile 的 schema 更窄：`subagent_type` 只允许 `general-purpose` / `Explore`，只多一个 `name`（`AgentTool.tsx:132-138`）。

### 8.3 从调用到运行：AgentTool.call

入口 `call()` 在 `src/tools/AgentTool/AgentTool.tsx:260` 附近：

1. **解析定义**：`subagent_type` 省略时，若 `isForkSubagentEnabled()` 走 fork 路径，否则 `general-purpose`（:355-358）。
2. **防递归**：fork 路径下 `isInForkChild(messages)` 或 `querySource === 'agent:builtin:fork'` 拒绝再次 fork（:368-369）。
3. **构造输入消息**：普通子代理用 `prompt` 文本；fork 用 `buildForkedMessages(directive, assistantMessage)`（:554）生成 "父 assistant 消息 + 占位 tool_result + directive" 的消息序列。
4. **系统提示词**：fork 复用父的 `renderedSystemPrompt`（:527-556，经 `toolUseContext.renderedSystemPrompt` 传递，保证与父请求字节一致）；普通子代理用 `agentDefinition.getSystemPrompt` 并经 `enhanceSystemPromptWithEnvDetails` 追加环境。
5. **工具池**：`resolveAgentTools` 按 `tools`/`disallowedTools` 与当前权限模式过滤；fork 用 `useExactTools` 直接继承父工具池（保证前缀字节一致）；`availableTools` 是传入的完整池。
6. **模型**：`getAgentModel(...)` 解析 `model` 参数 / 定义 frontmatter / `CLAUDE_CODE_SUBAGENT_MODEL` / 继承；provider 绑定时走 `resolveAgentProviderRoute`（`runAgent.ts:474-486`）。
7. **同步或异步**：`forceAsync = isForkSubagentEnabled()`（:601）；`run_in_background` 或自动后台（`getAutoBackgroundMs()`，`CLAUDE_AUTO_BACKGROUND_TASKS` 或 GrowthBook `tengu_auto_background_agents` → 120s，:78-83）会转异步。同步跑 `runAgent` 并 `finalizeAgentTool` 返回结果；异步 `runAgent` 挂 `LocalAgentTask`，立刻返回 `async_launched`。
8. **任务与通知**：异步任务完成后由 `finalizeAgentTool`/`enqueueAgentNotification` 发 `<task-notification>`（:1030-1055 附近；`LocalAgentTask.tsx:234`）。
9. **结果渲染**：`async_launched` 的提示文案（:1435-1490）告诉模型 `agentId`、`output_file`、「后台运行、完成后自动通知」；结果经 `enqueueAgentNotification` 的 `<result>` 字段回到父模型。

### 8.4 runAgent：子智能体的「内循环」

`runAgent({...})`（`src/tools/AgentTool/runAgent.ts:336`）是子智能体的执行引擎，接受约 30 个参数（`agentDefinition`、`promptMessages`、`toolUseContext`、`canUseTool`、`isAsync`、`forkContextMessages`、`querySource`、`override`、`model`、`availableTools`、`allowedTools`、`useExactTools`、`worktreePath`、`ownerAgentId`、`taskBudget` 等）。关键步骤：

- **上下文**：`createSubagentContext(toolUseContext, {...})` 构造子 `ToolUseContext`（同步 agent 共享 `setAppState`/`abortController`，异步完全隔离；`setAppStateForTasks` 永远指向根 store，用于注册后台任务/hooks）。
- **消息**：`forkContextMessages`（仅 fork）经 `filterIncompleteToolCalls` 过滤后作为前缀；之后是 `promptMessages`；AgentDefinition `skills` 预加载的 skill 内容以 `isMeta` user 消息插入最前（lean 时为 `[]`）。
- **提示词**：`override?.systemPrompt ?? (await agentDefinition.getSystemPrompt(...))` 再 `enhanceSystemPromptWithEnvDetails`；`getUserContext` / `getSystemContext` 可由 `override` 替换（fork 用父的）。
- **工具**：`resolveAgentTools` 过滤 + 可选的 agent 专属 MCP servers（`initializeAgentMcpServers`，`runAgent.ts:183`）合并去重。
- **循环**：调用 `query({...})`（:968-970），消费消息流；`maxTurns`、`agentId`、`ownerAgentId`、`querySource` 传入；输出被持久化到子代理的 transcript（`getAgentTranscriptPath`）。
- **返回**：生成器 `AsyncGenerator<Message, void>`，最终消息由调用方（`AgentTool`）汇总。

### 8.5 同步与异步

| 维度 | 同步 | 异步（后台） |
| --- | --- | --- |
| 触发 | 默认；`run_in_background` 为 false | `run_in_background: true`、fork（强制）、自动后台（120s） |
| 结果返回 | tool_result 直接包含最终文本 | 先返回 `{ status: 'async_launched', agentId, outputFile, ... }` |
| 权限 | 可弹 UI（继承父 `canUseTool`） | `shouldAvoidPermissionPrompts`，ask 自动拒绝（除非 `canShowPermissionPrompts`） |
| 上下文 | 共享 `setAppState`/abortController | 独立上下文，`ownerAgentId` 记录归属 |
| 完成通知 | 无（同步返回） | `<task-notification>` 经队列在下一轮注入 |
| 停止/续跑 | 随父中断 | `TaskStop` 杀；`SendMessage` 续跑（`resumeAgentBackground`） |

### 8.6 通信数据结构（重点）

**① 同步返回**：就是普通 `tool_result`，内容为 `agentToolResultSchema`（`status: 'completed'` + 文本等）。

**② 异步启动回执**（Agent 工具的输出）：

```json
{
  "status": "async_launched",
  "agentId": "agent_...",
  "description": "调研认证模块",
  "prompt": "...",
  "outputFile": "/.../tasks/<id>.output",
  "canReadOutputFile": true
}
```

`outputFile` 由任务框架的 `getTaskOutputPath(taskId)` 生成（`src/utils/task/diskOutput.ts`），是给用户/UI 排错用的；提示词明确要求模型「不要 peek」。`canReadOutputFile` 表示调用方是否有 Read/Bash 能力读该文件。

**③ 完成通知**：`enqueueAgentNotification`（`src/tasks/LocalAgentTask/LocalAgentTask.tsx:234`）拼出下面的 XML，并用 `enqueuePendingNotification({ value, mode: 'task-notification', agentId: ownerAgentId })` 入队：

```xml
<task-notification>
<task-id>agent-abc123</task-id>
<tool-use-id>toolu_01XYZ</tool-use-id>
<task-type>local_agent</task-type>
<output-file>/path/to/agent-abc123.output</output-file>
<status>completed</status>
<summary>Agent "调研认证模块" completed</summary>
<result>…最终回答文本…</result>
<usage><total_tokens>12345</total_tokens><tool_uses>7</tool_uses><duration_ms>9000</duration_ms></usage>
<worktree><worktreePath>/path/wt</worktreePath><worktreeBranch>agent/abc123</worktreeBranch></worktree>
</task-notification>
```

- 标签常量在 `src/constants/xml.ts`：`TASK_NOTIFICATION_TAG`、`TASK_ID_TAG`、`TOOL_USE_ID_TAG`、`TASK_TYPE_TAG`、`OUTPUT_FILE_TAG`、`STATUS_TAG`、`SUMMARY_TAG`、`WORKTREE_TAG` 等。
- `status` ∈ `completed | failed | killed`；`notified` 原子防重（`enqueueAgentNotification` 内先用 `updateTaskState` 检查并置位）。
- 顶层 `ownerAgentId === undefined` 时由 `src/cli/print.ts` 在 drain 后发 SDK 事件；子代理持有的通知则由父循环消费并 `emitTaskTerminatedSdk`。
- 通知进入 **messageQueueManager**（`src/utils/messageQueueManager.ts`）的 `QueuedCommand`，下一轮 `queryLoop` 在 `getCommandsByMaxPriority` 中取出（主线程 `agentId === undefined`，子代理 `mode === 'task-notification' && agentId === self`），再经 `getQueuedCommandAttachments` 变成：

```ts
{
  type: 'queued_command',           // attachment.type
  prompt: '<task-notification>…</task-notification>',
  source_uuid: '...',
  commandMode: 'task-notification',
  origin: '...',                    // 例如 coordinator
  isMeta: false
}
```

**④ 运行中续跑（SendMessage）**：`SendMessageTool`（`src/tools/SendMessageTool/SendMessageTool.ts`）的 `to` 支持 teammate 名、`*`（广播）、agentId（`uds:`/`bridge:` 用于跨会话，`UDS_INBOX` feature）。子代理路由逻辑（:1098-1170 附近）：

- **running**：`queuePendingMessage(taskId, msg, setAppState)` 追加到 `LocalAgentTaskState.pendingMessages`；子代理在工具轮边界 `drainPendingAgentMessages`（`LocalAgentTask.tsx:215`）取出并作为消息注入自己的下一轮。
- **stopped**：`resumeAgentBackground`（`resumeAgent.ts`）重启。
- **evicted**：从磁盘 transcript 恢复。

`LocalAgentTaskState` 关键字段（`LocalAgentTask.tsx:115-153`）：`id`、`type: 'local_agent'`、`status`、`description`、`prompt`、`agentId`、`agentType`、`model`、`abortController`、`result`、`progress`、`messages`、`pendingMessages`、`ownerAgentId`、`isBackgrounded`、`notified`、`retain`、`evictedAfter` 等；`AppState.tasks` 统一存放。

**⑤ 进度**：`createProgressTracker` / `getProgressUpdate`（`LocalAgentTask.tsx`）；UI 与 SDK 通过 `task_progress` / `system` 事件观察。`TaskOutput` 工具读取输出，`TaskStop` 终止任务（`killAsyncAgent`）。

**⑥ 消息隔离**：队列是进程级单例，所以每条 `QueuedCommand` 带 `agentId`；主循环只消费 `agentId === undefined` 的提示，子代理只消费发给自己的 `task-notification`（`query.ts` 约 :1740-1775）。

### 8.7 Fork：继承上下文的子智能体

`feature('FORK_SUBAGENT')`（本构建 off）开启时，子代理可继承父的完整对话上下文：

- **何时启用**：`isForkSubagentEnabled()`（`src/tools/AgentTool/forkSubagent.ts:32-39`）= feature 开启 && 非 coordinator 模式 && 交互式会话。
- **定义**：`FORK_AGENT`（:60-71）：`agentType: 'fork'`、`tools: ['*']`、`maxTurns: 200`、`model: 'inherit'`、`permissionMode: 'bubble'`、`getSystemPrompt: () => ''`（实际用父的 `override.systemPrompt`）。
- **消息构造**：`buildForkedMessages(directive, assistantMessage)`（:107-169）：
  1. 克隆父的 assistant 消息（保留全部 thinking / text / tool_use）；
  2. 为每个 `tool_use` 生成 `tool_result`，内容统一为占位符 `FORK_PLACEHOLDER_RESULT = 'Fork started — processing in background'`；
  3. 追加一个 text 块 `buildChildMessage(directive)`；
  4. 这样所有 fork 子节点共享完全一致的前缀，最大化 prompt cache 命中，只有最后的 directive 不同。
- **子消息模板**：`buildChildMessage`（:171-198）用 `<fork-boilerplate>` 包裹 10 条规则（不要再生子代理、不要提问、静默用工具、结束时报告、500 词以内、以 `Scope:` 开头…）和输出格式（`Scope / Result / Key files / Files changed / Issues`），最后是 `Your directive: `。
- **防递归**：`isInForkChild(messages)` 检查历史中是否有 `<fork-boilerplate>`（:78-89）；`AgentTool` 还有 `querySource === 'agent:builtin:fork'` 的检查。
- **后台化**：fork 强制异步（`forceAsync = isForkSubagentEnabled()`），并走 `useExactTools` 保证工具池与父一致。系统提示词通过 `toolUseContext.renderedSystemPrompt` 原样传递。
- **与普通子代理的区别**：普通子代理从零消息开始（`prompt` 是唯一输入）；fork 继承父历史（但会过滤不完整 tool_use）。

### 8.8 Worktree 隔离

`isolation: 'worktree'` 会在临时 git worktree 中运行子代理（`AgentTool` → `runAgent` → `worktreePath`），子代理的 `cwd` 指向 worktree；未修改文件时自动清理；有修改时返回 path 和 branch。提示词有 `buildWorktreeNotice(parentCwd, worktreeCwd)`（`forkSubagent.ts:205-210`）告诉继承上下文的 fork 子代理做路径翻译并重读可能过期的文件。`EnterWorktree`/`ExitWorktree` 工具（`isWorktreeModeEnabled()`）是交互式的另一条入口。Worktree 信息会写入 `<task-notification>` 的 `<worktree>`。

### 8.9 递归、并发与权限

- **递归**：fork 路径的两道检查（消息扫描 + querySource）如上；普通子代理默认可再派子代理，但 `isInProcessTeammate()` 的提示词限制其参数可用性。
- **并发**：`subagentConcurrency.ts` 管理并发上限与排队；`AgentTool` 的异步路径立即返回，不占并行批次。
- **权限**：子代理的 `permissionMode` 来自定义 frontmatter（fork/test 用 `bubble`）；OAuth 弹框在交互终端可冒泡给父终端（`useCanUseTool` 的 coordinator/swarm handler）；后台代理 `shouldAvoidPermissionPrompts` 自动拒绝 ask。`allowedTools` 参数传入时**替换**全部 allow 规则，不继承父会话的批准。
- **模型**：`getAgentModel` 的优先级：工具入参 `model`（Claude 系）> 定义 frontmatter > `CLAUDE_CODE_SUBAGENT_MODEL` > 继承父模型。注意 fork 不能换模型（否则缓存失效）。

### 8.10 新增一个 Agent 定义

1. 项目级：`.claude/agents/<name>.md`（用户级 `~/.claude/agents/<name>.md`，或插件）：
   ```markdown
   ---
   description: 只读审查 SQL 迁移
   tools: Read, Grep, Glob
   model: inherit
   skills: code-review
   ---
   你是 SQL 迁移审查员……（系统提示词正文）
   ```
2. 或内置：`src/tools/AgentTool/built-in/<name>.ts` 导出 `BuiltInAgentDefinition`，并在 `builtInAgents.ts` 注册。
3. 设计工具白名单与 `whenToUse`（模型靠它决定何时派生）；必要时设 `maxTurns`、`permissionMode`、`effort`、`omitClaudeMd`。
4. 跑 `bun run check:impact`；涉及 agent loop 的改动还要 `bun run check:agent-e2e`（`src/AGENTS.md` 要求）。

---

## 9. 状态、会话与持久化

### 9.1 AppState

`src/state/AppStateStore.ts:89` 定义的 `AppState`（`DeepImmutable`，`tasks` 等函数类型字段除外）是全局状态中心，关键字段：

| 字段 | 用途 |
| --- | --- |
| `settings` / `verbose` | 设置与详细日志 |
| `mainLoopModel` / `mainLoopModelForSession` | 主模型 |
| `toolPermissionContext` | 权限模式与规则（每次权限判定都 `getAppState()` 取最新） |
| `tasks: { [taskId]: TaskState }` | 所有后台任务（agent、shell、 teammate、workflow、dream…） |
| `agentNameRegistry: Map<string, AgentId>` | `name → agentId`，SendMessage 按名寻址 |
| `mcp: { clients, tools, commands, resources, pluginReconnectKey }` | MCP 运行时状态 |
| `plugins: { enabled, disabled, commands, errors, ... }` | 插件状态（`needsRefresh` 等） |
| `agentDefinitions` | 已加载 agent 定义 |
| `todos: { [agentId]: TodoList }` | 待办清单 |
| `fileHistory` | 文件修改历史 |
| `effortValue` / `fastMode` / `advisorModel` | 模型侧设置 |
| `kairosEnabled` / 桥接状态 / `foregroundedTaskId` / `viewingAgentTaskId` | 模式与 UI 状态 |

访问方式：`useAppState`（React）或 `getAppState()` / `setAppState(f)`；`ToolUseContext` 把它们带进工具执行。子代理创建时由 `createSubagentContext` 决定是否共享。

### 9.2 会话转录

- 持久化：`recordTranscript(messages)` / `flushSessionStorage()`（`src/utils/sessionStorage.ts` 等），消息以 JSONL 形式按会话保存；子代理有独立 sidechain transcript（`getAgentTranscriptPath(agentId)`）。
- Compact 边界：`getMessagesAfterCompactBoundary` 让模型只看到摘要之后的消息，但磁盘保留完整历史；摘要结果由 `CompactionResult` 描述。
- 恢复：`--resume`、`/resume`、`resumeAgentBackground`、SDK resume；`QueryEngine` 重建时加载消息、`discoveredSkillNames` 清空、`suppressNextSkillListing` 防重复 skill 列表；fork 用 `filterIncompleteToolCalls` 过滤不完整 tool_use。
- 内容替换：`contentReplacementState` + `recordContentReplacement` 记录被替换的工具结果，resume 时重建（`runAgent` 的同名参数注明「prompt cache 稳定性」）。

### 9.3 任务框架

`src/tasks/` 下每种任务实现 `Task` 接口：`LocalAgentTask`（`local_agent`）、`LocalShellTask`、`LocalMainSessionTask`、`InProcessTeammateTask`、`RemoteAgentTask`、`DreamTask`、`LocalWorkflowTask`、`MonitorMcpTask`。公共设施在 `src/utils/task/framework.ts`（`registerTask`、`updateTaskState`）与 `diskOutput.ts`（`getTaskOutputPath`、`initTaskOutputAsSymlink`、`evictTaskOutput`），SDK 进度事件在 `sdkProgress.ts`。任务生命周期：`registerTask` → 运行中 `updateTaskState` 更新 progress → 终态 `enqueueAgentNotification` → UI/模型消费。

### 9.4 持久化规则（必须遵守）

来自根 `AGENTS.md` 与 `src/AGENTS.md`：

- 任何持久化 JSON / `localStorage` / app-config 形状变更，都要**前向迁移**、**保留未知字段**、**旧 fixture 回归测试**，并跑 `bun run check:persistence-upgrade`。
- 测试绝不读写真实 `~/.claude`、keychain、transcript、providers、项目设置；用临时 `HOME` / `CLAUDE_CONFIG_DIR`。
- 用户状态默认保护，修复/诊断流程 deny-by-default。

---

## 10. Hooks、插件与 feature flags

### 10.1 Hook 事件

全量枚举（`src/entrypoints/sdk/coreTypes.ts:25-53`，重复在 `coreSchemas.ts:376`）：

```text
PreToolUse, PostToolUse, PostToolUseFailure, Notification, UserPromptSubmit,
SessionStart, SessionEnd, Stop, StopFailure, SubagentStart, SubagentStop,
PreCompact, PostCompact, PermissionRequest, PermissionDenied, Setup,
TeammateIdle, TaskCreated, TaskCompleted, Elicitation, ElicitationResult,
ConfigChange, WorktreeCreate, WorktreeRemove, InstructionsLoaded,
CwdChanged, FileChanged
```

按生命周期分组：

| 阶段 | 事件 |
| --- | --- |
| 工具 | `PreToolUse`、`PostToolUse`、`PostToolUseFailure` |
| 权限 | `PermissionRequest`、`PermissionDenied` |
| 会话/输入 | `UserPromptSubmit`、`SessionStart`、`SessionEnd`、`Setup`、`Notification`、`InstructionsLoaded` |
| 模型回合 | `Stop`、`StopFailure` |
| 子智能体/团队 | `SubagentStart`、`SubagentStop`、`TeammateIdle`、`TaskCreated`、`TaskCompleted` |
| 压缩 | `PreCompact`、`PostCompact` |
| 环境 | `CwdChanged`、`FileChanged`、`WorktreeCreate`、`WorktreeRemove`、`ConfigChange`、`Elicitation`、`ElicitationResult` |

### 10.2 Hook 的输入输出

输出模型（`src/types/hooks.ts` 的 `syncHookResponseSchema`）字段：

| 字段 | 作用 |
| --- | --- |
| `continue` / `stopReason` | 是否继续、停止原因文案 |
| `suppressOutput` | 隐藏 stdout |
| `decision`（`approve` \| `block`）+ `reason` | 通用批准/阻止 |
| `systemMessage` | 给用户的警告 |
| `hookSpecificOutput` | 按 `hookEventName` 分联合： |
| ↳ `PreToolUse` | `permissionDecision`（allow/deny/ask）、`permissionDecisionReason`、`updatedInput`、`additionalContext` |
| ↳ `PostToolUse` | `additionalContext`、`updatedMCPToolOutput` |
| ↳ `PostToolUseFailure` | `additionalContext` |
| ↳ `UserPromptSubmit` / `SessionStart` / `Setup` / `SubagentStart` / `Notification` | `additionalContext`（`SessionStart` 还可 `initialUserMessage`、`watchPaths`） |
| ↳ `PermissionRequest` | `decision: { behavior: 'allow', updatedInput?, updatedPermissions? } \| { behavior: 'deny', message?, interrupt? }` |
| ↳ `PermissionDenied` | `retry` |
| ↳ `CwdChanged` / `FileChanged` | `watchPaths` |
| ↳ `WorktreeCreate` | `worktreePath` |
| ↳ `Elicitation` / `ElicitationResult` | `action`（accept/decline/cancel）、`content` |

异步输出：`{ async: true, asyncTimeout?: number }`。内部执行结果 `HookResult` / `AggregatedHookResult`（`hooks.ts:260-290`）包含 `outcome`（success/blocking/non_blocking_error/cancelled）、`blockingError`、`preventContinuation`、`permissionBehavior`、`additionalContexts`、`updatedInput`、`permissionRequestResult`、`retry` 等。输入（`HookInput`，SDK 类型 `src/entrypoints/agentSdkTypes.ts`）携带会话与事件上下文（`hook_event_name`、工具相关字段等）。

### 10.3 Hook 的来源

- **settings.json 的 `hooks`**（user/project/local/managed 等 setting source），匹配 `matcher`（如工具名）后运行 shell 命令，stdout JSON 按上述 schema 解析。
- **Skill frontmatter `hooks`**：调用该 skill 时经 `registerSkillHooks` 临时注册，`once: true` 跑一次后移除；`skillRoot` 设置 `CLAUDE_PLUGIN_ROOT`。
- **插件 hooks**：随插件加载。
- **内部回调**：`HookCallback`（`type: 'callback'`），直接调用函数；`internal: true` 的不计入 `tengu_run_hook` 指标。`HookProgress` 事件类型用于 UI 显示正在执行的 hook。
- **执行位置**：工具相关 hook 在 `src/services/tools/toolHooks.ts`（`runPreToolUseHooks`、`runPostToolUseHooks`、`runPostToolUseFailureHooks`、`resolveHookPermissionDecision`）与 `src/utils/hooks.ts`；会话/压缩/停止等 hook 在对应生命周期调用点。

### 10.4 插件

`src/utils/plugins/`：`loadPluginCommands`、`loadPluginAgents`、`builtinPlugins.ts`（无内置 plugin agent）、插件 MCP server（`pluginSource` 标记）与插件 hooks。插件产物汇入 `AppState.plugins`，命令/技能/agent 汇入对应注册处；`/reload-plugins` 触发 `pluginReconnectKey` 变化与缓存清理。

### 10.5 Feature flags

两套机制：

1. **编译期 `feature()`**（`import { feature } from 'bun:bundle'`）：只能是 `if` 或三元表达式，便于死代码消除。示例：`FORK_SUBAGENT`、`MCP_SKILLS`、`EXPERIMENTAL_SKILL_SEARCH`、`VERIFICATION_AGENT`、`REACTIVE_COMPACT`、`CONTEXT_COLLAPSE`、`TRANSCRIPT_CLASSIFIER`、`POWERSHELL_AUTO_MODE`、`TOKEN_BUDGET`、`KAIROS`、`PROACTIVE`、`AGENT_TRIGGERS`。构建脚本通过 `--feature=` 开启（如 `TRANSCRIPT_CLASSIFIER`、`POWERSHELL_AUTO_MODE`）；本地 bun 直接运行时未声明的 feature 视为关闭。
2. **运行期 GrowthBook**（`getFeatureValue_CACHED_MAY_BE_STALE`，`src/services/analytics/growthbook.ts`）：如 `tengu_agent_list_attach`（agent 列表走 attachment）、`tengu_auto_background_agents`（自动后台 120s）、`tengu_slim_subagent_claudemd`（子代理省略 CLAUDE.md，默认 true）、`tengu_cobalt_raccoon`（reactive-only compact）。很多可被环境变量覆盖（如 `CLAUDE_CODE_AGENT_LIST_IN_MESSAGES`）。

**写文档/调试提醒**：看到一个函数没有被调用，先查它的外层 `feature(...)`；看到 `src/services/skillSearch/*` 或 `src/types/*` 都是 34 行 `@generated stub from scan-missing-imports`，说明该能力在当前构建里是空壳。

---

## 11. 数据字典

### 11.1 核心对象关系

```text
QueryEngine.submitMessage
  └─ query() → queryLoop
       ├─ state.messages: Message[]
       ├─ state.toolUseContext: ToolUseContext
       │    ├─ options.tools: Tools  ← getAllBaseTools → filter → assembleToolPool
       │    ├─ options.commands: Command[]（skills / MCP prompts / local）
       │    ├─ options.agentDefinitions: AgentDefinitionsResult
       │    └─ getAppState(): AppState → toolPermissionContext / tasks / mcp
       ├─ systemPrompt: string[]（getSystemPrompt）
       ├─ userContext / systemContext: Record<string, string>
       └─ callModel → queryModelWithStreaming
              └─ assistant Message(tool_use) → runToolUse → tool_result Message
```

### 11.2 Attachment 类型速查

已验证的 attachment `type` 与来源：

| type | 产生者（label） | 内容 |
| --- | --- | --- |
| `queued_command` | `queued_commands` | 队列通知/中途消息（`prompt`、`source_uuid`、`commandMode`、`origin`、`isMeta`） |
| `skill_listing` | `skill_listing` | `{ content, skillCount, isInitial }` |
| `agent_listing_delta` | `agent_listing_delta` | 可用 agent 列表增量（`tengu_agent_list_attach` 时） |
| `mcp_instructions_delta` | `mcp_instructions_delta` | MCP server instructions 增量 |
| `deferred_tools_delta` | `deferred_tools_delta` | 延迟加载工具增量（ToolSearch） |
| `dynamic_skill` | `dynamic_skill` | 路径激活/动态加载的 skill |
| `file` / `directory` | `@` 提及 | `@` 引用的文件/目录内容或元数据 |
| `mcp_resource` | `mcp_resources` | `@server:uri` 的 MCP resource |
| `agent_mention` | `agent_mentions` | `@agent-<name>` 提及 |
| `edited_text_file` / `edited_image_file` | `changed_files` | 修改过的文件摘要 |
| `relevant_memories` | 异步预取消费 | 相关记忆（memdir） |
| `nested_memory` | `nested_memory` | 子目录 CLAUDE.md |
| `plan_mode` / `plan_mode_exit` | `plan_mode` / `plan_mode_exit` | 计划模式进出提示 |
| `todo_reminders`（v2 为 task reminder） | `todo_reminders` | 待办提醒 |
| `teammate_mailbox` / `team_context` | swarm 开启时 | 队友消息与团队上下文 |
| `diagnostics` | 编辑器诊断 | 文件诊断信息 |
| `task_status` | 任务状态 | 任务状态摘要 |
| `async_hook_response` | 异步 hook | 异步 hook 的结果回传 |

lean 模式下 `peripheralAttachmentProducers` 集合（`attachments.ts:1041` 附近）中的 producer 全部跳过。

### 11.3 Command / PromptCommand

```ts
type PromptCommand = {
  type: 'prompt'
  name: string
  description?: string
  whenToUse?: string
  progressMessage: string
  contentLength: number
  argNames?: string[]
  allowedTools?: string[]
  model?: string
  source: SettingSource | 'builtin' | 'mcp' | 'plugin' | 'bundled'
  loadedFrom?: 'mcp' | ...
  pluginInfo?: { pluginManifest: PluginManifest; repository: string }
  disableNonInteractive?: boolean
  hooks?: HooksSettings
  skillRoot?: string
  context?: 'inline' | 'fork'
  agent?: string
  effort?: EffortValue
  paths?: string[]
  isHidden?: boolean                 // user-invocable: false
  disableModelInvocation?: boolean
  getPromptForCommand(args: string, context: ToolUseContext): Promise<ContentBlockParam[]>
}
```

另有 `LocalCommand`（`type: 'local'`，`load()` 动态加载）与 `LocalJSXCommand`（`type: 'local-jsx'`，返回 React 节点）。`Command` 为它们的联合。

### 11.4 PermissionResult / PermissionDecision

```ts
type PermissionBehavior = 'allow' | 'deny' | 'ask'
type PermissionRuleValue = { toolName: string; ruleContent?: string }
type PermissionRule = { source: PermissionRuleSource; ruleBehavior: PermissionBehavior; ruleValue: PermissionRuleValue }
type PermissionUpdate =
  | { type: 'addRules' | 'replaceRules' | 'removeRules'; destination: PermissionUpdateDestination;
      rules: PermissionRuleValue[]; behavior: PermissionBehavior }
  | { type: 'setMode'; destination: PermissionUpdateDestination; mode: ExternalPermissionMode }
  | ...
```

`PermissionResult` 见 [5.5](#55-权限判定顺序)。

### 11.5 AgentDefinition 与任务通知

见 [8.1](#81-内置与自定义-agent) 与 [8.6](#86-通信数据结构重点)。补充通知字段完整列表：

| XML 标签 | 字段 | 说明 |
| --- | --- | --- |
| `task-notification` | 根 | 一条完成通知 |
| `task-id` | taskId | `LocalAgentTask` id |
| `tool-use-id` | toolUseId | 触发的 Agent tool_use（可空） |
| `task-type` | `local_agent` | 任务类型 |
| `output-file` | `getTaskOutputPath(taskId)` | 输出文件路径 |
| `status` | `completed` \| `failed` \| `killed` | 终态 |
| `summary` | 文案 | `Agent "<description>" completed/failed/was stopped` |
| `result` | finalMessage | 最终文本 |
| `usage` | total_tokens / tool_uses / duration_ms | 子智能体用量 |
| `worktree` | worktreePath / worktreeBranch | worktree 隔离时才出现 |

### 11.6 Skill frontmatter 速查

见 [7.2](#72-skillmd-与-frontmatter)。

---

## 12. 排错与调试

### 12.1 常见现象 → 原因 → 检查

| 现象 | 可能原因 | 检查点 |
| --- | --- | --- |
| 某功能「代码存在但从不执行」 | 外层 `feature()` 为 false，或文件是 stub | 搜 `feature('X')`；看文件头是否 `@generated stub` |
| 模型看不到某个工具 | `filterToolsByDenyRules` 整工具 deny、lean/simple 工具裁剪、`isEnabled()` 为 false、ToolSearch 延迟 | 看 `ToolUseContext.options.tools`；查 `assembleToolPool` 与权限规则 |
| 技能没出现在列表里 | 没有 Skill 工具、lean 模式、`disableModelInvocation` 但列表过滤、预算截断、`sentSkillNames` 已标记、`NODE_ENV=test` | 看 `getSkillListingAttachments` 与 `formatCommandsWithinBudget` |
| 模型不调 Skill（描述被截） | 列表预算不足（1% 上下文）、250 字符截断、`maxDescLen < 20` 仅剩名字 | 调大 `SLASH_COMMAND_TOOL_CHAR_BUDGET` 或精简描述 |
| 改了系统提示词但缓存命中率下降 | 把动态内容放到了 boundary 之前/静态段 | 检查 `getSystemPrompt` 数组顺序与 `splitSysPromptPrefix` |
| 后台 agent 完成后模型无感知 | `ownerAgentId` 归属不对（主线程只消费 `agentId === undefined`）；斜杠命令不中途 drain | 查 `enqueueAgentNotification` 与 `query.ts` drain 过滤 |
| 子代理权限弹不出来 / 被自动拒 | 异步代理 `shouldAvoidPermissionPrompts`；`allowedTools` 替换了 allow 规则 | 看 `runAgent` 权限参数与 `useCanUseTool` |
| 上下文很快被压缩 | `AUTOCOMPACT_BUFFER_TOKENS`（13k）阈值；`DISABLE_AUTO_COMPACT` | `calculateTokenWarningState` 日志 `autocompact: tokens=... threshold=...` |
| 工具调用报 JSON 解析错误 | 模型输出非法 JSON 或截断（`isUnparsedToolInput`） | 读 tool_result 里的 `InputValidationError` 预览 |
| 会话恢复后 skill 列表重复 | `suppressNextSkillListing` 逻辑或 `resetSentSkillNames` | `attachments.ts:2776-2810` |
| 子代理结果被截断/看不到 | 用 `output_file` 看进度；提示词要求不要 peek；`TaskOutput` 工具 | `getTaskOutputPath`、`TaskOutputTool` |
| 想调研 fork 但无反应 | `FORK_SUBAGENT` 本构建为 off | `isForkSubagentEnabled()` 恒 false |
| MCP 工具不出现 | server 连接状态非 connected；`mcp__server` deny 规则；MCP 工具被延迟 | `AppState.mcp.clients`、`filterToolsByDenyRules`、`deferred_tools_delta` |

### 12.2 调试手段

- `logForDebugging`（`src/utils/debug.ts`）与 `debug` 选项；常见日志：`autocompact: tokens=... threshold=...`、`Sending N skills via attachment (initial/dynamic)`、tool 执行耗时分段。
- `/context`（上下文用量）、`/compact`（手动压缩）、`/mcp`（连接状态）、`/permissions`、`/reload-plugins`。
- OTel/分析事件：`tengu_*`（很多带 `queryChainId`、`queryDepth`，用来追踪子代理调用链）。
- `contentReplacementState` / `processToolResultBlock`：排查大工具结果被替换/落盘。
- `bun run check:impact` 选测试；`bun run check:docs` 校验本手册的链接与 frontmatter；`bun run check:agent-e2e` 跑无模型端到端（mock LLM，位于 `scripts/quality-gate/mock-llm/`）。
- 所有测试必须 hermetic：假凭证、拦截请求/loopback、临时 `HOME`/`CLAUDE_CONFIG_DIR`、恢复全局状态。

---

## 13. 附录：源码阅读路线

### 13.1 新手阅读顺序

1. `src/utils/processUserInput/processTextPrompt.ts` → `src/utils/processUserInput/processUserInput.ts`（输入怎么变消息）
2. `src/constants/prompts.ts`（先看 :448-601）→ `src/constants/leanPrompt.ts`（提示词怎么拼）
3. `src/query.ts`：`query` → `queryLoop`（主循环，重点看 while 的头、`needsFollowUp`、附件段、`continue`）
4. `src/Tool.ts`（:124、:164、:383、:804）→ `src/services/tools/toolExecution.ts`（:338、:624）→ `src/utils/permissions/permissions.ts`（:481、:1195）
5. `src/tools.ts`（:209、:285、:373）（工具池怎么装配）
6. `src/utils/attachments.ts`（:790-930、:2830）与 `src/utils/messageQueueManager.ts`（附件与队列）
7. `src/skills/loadSkillsDir.ts`、`src/skills/skillRoots.ts`、`src/tools/SkillTool/SkillTool.ts`（Skills）
8. `src/tools/AgentTool/AgentTool.tsx` → `runAgent.ts` → `src/tasks/LocalAgentTask/LocalAgentTask.tsx`（子智能体与通知）
9. `src/services/mcp/types.ts` → `src/services/mcp/client.ts`（MCP）
10. `src/services/compact/autoCompact.ts`（压缩阈值）

### 13.2 我想改 X，该看哪里

| 想改的东西 | 文件 / 函数 |
| --- | --- |
| 用户输入解析、斜杠命令 | `processUserInput.ts`、`processSlashCommand.tsx` |
| 系统提示词某段文案 | `src/constants/prompts.ts` 对应 `get*Section`；lean 版改 `leanPrompt.ts` |
| 提示词缓存失效 | `splitSysPromptPrefix`（`src/utils/api.ts`）、`buildSystemPromptBlocks`（`claude.ts`）、`SYSTEM_PROMPT_DYNAMIC_BOUNDARY` |
| 每个 skill 显示的描述长度/总预算 | `src/tools/SkillTool/prompt.ts:21-171` |
| 上下文压缩阈值/行为 | `autoCompact.ts`（阈值、buffer）、`compact.ts`（摘要与恢复附件） |
| 工具加参数/权限 | 对应 `src/tools/<Tool>/`，权限细节看 `checkPermissions` 与 `permissions.ts` |
| 权限模式/规则判定顺序 | `src/utils/permissions/permissions.ts`（:1195） |
| 工具并行策略 | `toolOrchestration.ts`、`StreamingToolExecutor.ts` |
| Agent 工具的入参/自动后台 | `AgentTool.tsx`（schema :88、`getAutoBackgroundMs` :78） |
| 子代理的工具过滤/提示词 | `runAgent.ts`、`loadAgentsDir.ts`、`built-in/*` |
| 后台完成通知格式 | `LocalAgentTask.tsx:234`、`src/constants/xml.ts` |
| SendMessage 路由 | `src/tools/SendMessageTool/SendMessageTool.ts`（:1098-1170） |
| MCP 工具命名/配置 | `src/services/mcp/types.ts`、`normalization.ts`、`client.ts` |
| 队列消费规则 | `query.ts` 约 :1740、`messageQueueManager.ts` |
| Hook 事件表/输出 schema | `src/types/hooks.ts`、`src/entrypoints/sdk/coreTypes.ts`、`toolHooks.ts` |
| 新建/修改 Agent 定义的 frontmatter 校验 | `src/tools/AgentTool/loadAgentsDir.ts`、`frontmatterParser.ts` |

### 13.3 延伸阅读

- [Agent 框架深度解析](./agent-framework.md)（主循环与上下文管理的另一视角）
- [多 Agent 使用指南](./agent.md) / [多 Agent 实现原理](./agent-internals.md)
- [Skills 使用指南](./skills.md) / [Skills 实现原理](./skills-internals.md)
- [记忆系统实现原理](./memory-internals.md)
- [Computer Use 架构](./computer-use.md)、[Channel 系统](./channel.md)
- [参与贡献与质量门禁](./contributing.md)
