# 费用报销异常审查 Agent｜场景改造规划（Route Card / Artifact Inventory / Coverage Check）

> 版本：v2 终稿（待确认，替代 v1）
> 审查基准：`craft-agents-resume-skill`（Scenario 模式）+ 源码直读核对
> 本轮范围：只做场景改造规划与**二次开发范围确认**。不生成简历 Bullet、不生成面试题、不写业务代码。
> 状态口径：`Implemented`（实现）｜`Prototype`（原型）｜`Scenario Extension`（场景扩展，有基座依赖 + 接口/Schema/流程 + 验收方案）｜`Design-only`（仅有设计方向）。
> 真实性约束：未落地的场景增量一律不写“已实现”；不编造准确率、处理量、节省工时等指标。

---

## 0. 本版审查结论（先看这一节）

### 0.1 三条结论

1. **路线成立**：`finance-expense-anomaly` 覆盖 Schema / Tool / Workflow / Memory / Eval / Permission 六类新增产物，**不构成“场景换皮”**。
2. **本轮二次开发范围锁定为 B0–B5**：B0–B3（MVP）包含 A04 / A01 / A02 / A03 / A06 / A07 / A08 / A12；B4（A09 / A10 / A11）与 B5（A05）作为后续可选批次，均已完成。
3. 基座只提供“工具注册 + 权限拦截 + 事件”框架；**领域连接器、Schema、SOP、Trace、Dataset、Reviewer 全部为场景增量，当前均未实现**。

### 0.2 v1 → v2 修正清单（基于源码核对）

| # | v1 表述 | 核对结果 | v2 修正 |
| --- | --- | --- | --- |
| 1 | Permission Mode 位于 `session-tools-core/src/tool-defs.ts#L173` | L173 实际是 `CredentialPromptSchema` 字段，不是权限模式 | 改为 `packages/shared/src/agent/mode-types.ts#L24`（`'safe' \| 'ask' \| 'allow-all'`）+ `tool-defs.ts#L548-L558`（`safeMode` 元数据） |
| 2 | PreToolUse 位于 `session-mcp-server/src/index.ts#L347-L390` | 该区间实际是 `handleCallLlm`，与本机制无关 | 改为 `packages/shared/src/agent/core/pre-tool-use.ts#L738-L752`（模式闸门）与 `#L1022-L1137`（Ask 弹审批）、`packages/pi-agent-server/src/index.ts#L692-L761`（进程外回调） |
| 3 | “handler 执行时即视为已批准，写 `decisions: approved`” | handler 内部无法证明人工确实审批；allow-all 模式下根本没有人工审批 | 改为只写 `approval_requests`（`pending`）；`decisions` 只在有真实人工回执时写入，本轮不实现回执回填 |
| 4 | `safeMode:'block'` 被理解为“所有模式都会审批” | 只有 `ask` 模式弹审批；`explore/safe` 直接硬拦；`allow-all` 直接执行 | 在权限边界与 A07/A12 明确写清三模式矩阵，并把“演示与验收必须使用 ask 模式”写入验收条件 |
| 5 | 根目录 `bun test` 作为全量回归命令 | 根脚本 `package.json#L24` 使用 POSIX `find`/`for`，Windows PowerShell 不可用 | 统一改成 `bun test <目录或文件>`（Windows 可用），全量回归另行说明 |
| 6 | Trace 直接写 `ctx.dataPath` | `dataPath` 在 `SessionToolContext` 中是可选字段（`context.ts#L408-L414`） | 增加 fallback：`ctx.dataPath ?? join(ctx.workspacePath, 'data')`，并通过 `ctx.fs` 写入 |

> 上述修正已同步写入《A01–A12 二次开发规格书》v2。

---

## 1. Route Card（按 `references/scenario-router.md` 第 5 节字段填写）

```yaml
route_id: finance-expense-anomaly
industry_family: F3
industry_agent: 费用报销异常审查 Agent
base_project: craft-agents
business_problem: 财务审核大量时间消耗在低价值单据要素核对上，需要把单据串联、要素比对、异常判断与补证建议自动化，高风险处置只给建议不自动执行
data_sources: [ERP, 报销系统, 发票, 合同, 采购订单(PO), 差旅记录]
connector_plan: MCP Tool / CLI + source_id + retrieved_at + source_timestamp + identity_key + retrieval_status；只读拉取，不写回业务系统
knowledge_model: 报销要素 Schema（Claim-Invoice-Contract-PO-Travel 关联键）+ 政策条款库 + 异常 Case Memory（判定标签/证据/人工复核结论）
sop: 报销 → 发票 → 合同 → PO → 金额 → 时间 → 人员 → 政策 → 异常判断
permission_boundary: 只读查询/要素抽取/规则核对/异常打分/结论草稿与补证建议可自动；提交或退回单据、发起补证、升级高风险、改归集项目需 APPROVAL（依赖会话处于 ask 模式）；付款、删单、改发票/合同/PO 主数据、批量放行一律 BLOCKED 且不提供对应工具
reviewer_focus: 重复报销、拆单、虚假发票、超预算、跨项目报销；证据链完整性、来源时点、金额/时间/人员口径一致
benchmark_focus: 重复与拆单检出率、误报率、证据覆盖率、来源时效、跨项目归集一致性、越权动作拦截率
selection_status: confirmed
```

**JD 对齐说明**（目标 JD：AI 应用开发实习生分类总结，见 `D:\ai_agent_project\AI岗位JD\AI应用开发实习生-JD分类总结.md`）：
命中“Agent 应用与自动化工作流、工具调用（Function Calling/MCP）、权限治理与人机协同、自建测试集与评测、提效场景挖掘（审批预检、数据整理）”五类要求；本路线只绑定 F3 财务族，不与 F6 电商或 F3 Research 混写。

---

## 2. Current State Analysis（基座事实，均为源码直读）

| 基座能力 | 是否存在 | 关键位置（Project-relative） | 机制一句话 |
| --- | --- | --- | --- |
| AgentBackend 多后端统一接口 | 是 | `packages/shared/src/agent/backend/types.ts#L337`、`packages/shared/src/agent/backend/index.ts` | `AgentBackend` 接口 + 工厂，Claude/Pi 共用 provider-agnostic 事件流 |
| BaseAgent 模板方法生命周期 | 是 | `packages/shared/src/agent/base-agent.ts` | 技能解析、前置条件、上下文注入后委托具体后端 |
| Permission Mode 定义 | 是 | `packages/shared/src/agent/mode-types.ts#L24` | `'safe' \| 'ask' \| 'allow-all'`（展示名 Explore / Ask / Allow All） |
| Tool 的 safeMode 元数据 | 是 | `packages/session-tools-core/src/tool-defs.ts#L548-L558`、`#L579-L613` | 每个工具声明 `safeMode: 'allow' \| 'block'` 与 `readOnly` |
| Explore/Safe 硬拦截 | 是 | `packages/shared/src/agent/mode-manager.ts#L2012-L2028` | `safeMode:'block'` 的会话工具在 Explore 模式直接 deny |
| Ask 模式人工审批 | 是 | `packages/shared/src/agent/core/pre-tool-use.ts#L1022-L1137`（MCP 分支 `#L1086-L1107`） | `shouldPromptInAskMode` 对“safe 模式会被拦”的 MCP 工具弹 `mcp_mutation` 审批；被白名单记住后不再逐次询问 |
| 权限模式闸门 | 是 | `packages/shared/src/agent/core/pre-tool-use.ts#L738-L752` | 统一走 `shouldAllowToolInMode`，返回 block 即终止 |
| 进程外 Pi PreToolUse | 是 | `packages/pi-agent-server/src/index.ts#L692-L716`、`#L729-L761` | 工具执行前发 `pre_tool_use_request` 到主进程，等待 allow/deny/modify |
| SessionToolContext | 是 | `packages/session-tools-core/src/context.ts#L151-L167`（路径）、`#L408-L414`（`sessionPath/dataPath` 可选） | 抽象上下文，Claude 进程内与 Codex/Pi 子进程各自实现 |
| 工具注册单一真源 + 三端消费 | 是 | `tool-defs.ts#L579-L613`、`getSessionToolRegistry #L640-L642`、`getToolDefsAsJsonSchema #L741-L761`；消费侧 `session-scoped-tools.ts#L251-L266`、`pi-agent.ts#L1588-L1600`、`session-mcp-server/src/index.ts#L508-L515` | 只改 `SESSION_TOOL_DEFS`，Claude / Pi / MCP 三端自动获得工具 |
| 子会话编排 spawn_session | 是 | `packages/session-mcp-server/src/index.ts#L396-L443` | backend 专用执行 + PreToolUse 预计算/HTTP 回调双路径 |
| AgentEvent 事件流 | 是 | `packages/core/src/types/message.ts#L550-L585`（`permission_request` 在 `#L558-L572`） | 可辨识联合：文本增量、tool_start/tool_result、permission_request、完成/错误 |
| Session 持久化与断点恢复 | 是 | `packages/server-core/src/tasks/TaskRunner.ts#L228-L267` | persisted run-log 重建并 `resumeFromHydrated()` 续跑 |
| 系统提示与项目上下文注入 | 是 | `packages/shared/src/prompts/system.ts#L368-L382` | 读取 `AGENTS.md`/`CLAUDE.md` 并拼进系统提示 |
| Skill 发现与校验 | 是 | `packages/shared/src/workspaces/storage.ts#L87-L89`；`packages/shared/src/config/validators.ts#L660-L692`；`packages/session-tools-core/src/validation.ts#L197-L250` | `workspaceRoot/skills/<slug>/SKILL.md`，frontmatter 至少含 `name` + `description` |
| 行为评测/冒烟回归基础 | 部分是 | `packages/server/src/__tests__/smoke.test.ts`；各包 `*.test.ts` / `*.isolated.ts` | 有契约/冒烟/单元测试；无行业 Dataset、Benchmark、LLM Judge |

**结论**：基座只提供统一工具接入、权限拦截、事件与恢复框架，**没有任何 ERP/报销/发票/合同/PO/差旅业务连接器、政策库、异常数据集或行业 Reviewer**。所有领域 Artifact 必须独立标注状态。

---

## 3. Artifact Inventory（按 `references/scenario-architecture.md` 第 2 节 9 个问题推导）

### 3.1 九问 → Artifact 映射

| # | 推导问题 | 对应 Artifact |
| --- | --- | --- |
| Q1 | 数据从哪来，格式/时点/身份如何统一 | A01、A04 |
| Q2 | 哪些能力暴露为 CLI / MCP Tool / API | A02、A03 |
| Q3 | 需要什么 Domain Schema、知识、Case Memory | A04、A05 |
| Q4 | SOP 如何拆成可执行步骤，哪些要 Tool Calling | A06 |
| Q5 | 哪些自动、哪些 APPROVAL、哪些 BLOCKED | A07、A12 |
| Q6 | Trace 记录哪些输入、调用、证据、决策、状态 | A08 |
| Q7 | 哪些 Failure Mode 进 Gold/Bad/Ambiguous Dataset | A09 |
| Q8 | Benchmark 与 Regression Gate 判断什么失败 | A10 |
| Q9 | 是否需要只读 Reviewer，能驳回什么、不能做什么 | A11 |

### 3.2 Artifact 明细

> Ownership 口径：基座能力记为 `participated`（项目具备，非个人原创）；本轮拟由本人承担的二次改造记为 `owner`（规划态，未实现前不得写成“已实现”）。
> 范围口径（2026-11-29 更新）：B0–B7 与 C0–C5 已完成；下一阶段为 D0–D5（交付接线，§11）与 P0–P5（生产化，§12）。`不做` = 明确排除。

#### A01 多源单据统一接入 Adapter（ERP / 报销 / 发票 / 合同 / PO / 差旅）
- **agent_layer**: External Knowledge
- **base_dependency**: `SessionToolContext`（`context.ts#L151-L167`）、工具注册单一真源（`tool-defs.ts#L579-L613`）、基座 source/凭据加载（`source-helpers.ts`、`context.ts#L196-L205`）
- **scenario_increment**: 6 类单据的 Connector 接口与字段归一化（单号、主体、金额、币种、发生时间、报销人、项目/成本中心、来源系统）；统一 `source_id / retrieved_at / source_timestamp / identity_key / retrieval_status`；Fixture 连接器与通用 HTTP JSON 连接器均已实现
- **artifact_status**: Prototype（B6 通用 HTTP JSON 连接器已完成 2026-11-29；真实厂商仍未接入）
- **ownership**: owner（规划）
- **evidence**: `connectors/fixture-connector.ts`、`connectors/http-connector.ts`、`connectors/index.ts`；`__tests__/{connectors,http-connector,fixture-path}.test.ts`；`CRAFT_EXPENSE_FIXTURES_DIR` 支持打包布局覆盖；D3 已加 allowlist、私网拦截、重试、响应大小与错误脱敏
- **scope_boundary**: 不得声称已接通任何真实 ERP/SAP/用友/金蝶或发票查验平台；不写回业务系统；Workspace 是文件级隔离，不是多租户行级隔离
- **本轮范围**: MVP（B0 接口 + B1 Fixture）→ B6 HTTP 连接器补强（已完成）

#### A02 审查查询 MCP Tool 面（`expense_query_claim / invoice / contract / po / travel`）
- **agent_layer**: External Knowledge / Harness（Tool Calling）
- **base_dependency**: `tool-defs.ts#L579-L613` 注册模型；三端消费已验证（`session-scoped-tools.ts#L251-L266`、`pi-agent.ts#L1588-L1600`、`session-mcp-server/src/index.ts#L508-L515`）
- **scenario_increment**: 5 个只读工具的入参/出参 Schema、分页与检索状态、按单号/主体/时间窗/人员/项目的关联查询键
- **artifact_status**: Implemented（B1 已完成 2026-11-29）
- **ownership**: owner（规划）
- **evidence**: `handlers/finance/query-{claim,invoice,contract,po,travel}.ts`；`tool-defs.ts` 5 条注册；`__tests__/query-tools.test.ts`（7 pass）、`__tests__/tool-registry.test.ts`（2 pass）
- **scope_boundary**: 仅只读；不提供“提交/修改/删除单据”工具；不把通用 Tool Registry 冒充成已实现的费控工具面
- **本轮范围**: MVP（B1）

#### A03 确定性核对 CLI + 规则库（金额 / 时间 / PO 匹配 / 人员归属 / 审批链）
- **agent_layer**: Harness（工具面 + 输出解析）
- **base_dependency**: 工具执行模型（`tool-defs.ts#L541-L573`）、`tool-defs.ts#L579-L613`、`BaseAgent` 前置条件
- **scenario_increment**: 可复现规则：发票金额 vs 报销金额 vs PO 金额（含税/不含税与币种）、时间窗、人员-项目-成本中心归属、审批链完整性；输出结构化判定（`pass/fail/insufficient_evidence`）；同一套 `runChecks()` 同时供工具与 CLI 使用
- **artifact_status**: Implemented（B2 已完成 2026-11-29）
- **ownership**: owner（规划）
- **evidence**: `rules/{amount,timeline,po-match,person-org,index}.ts`、`review/verdict.ts`、`cli/check-claim.ts`；`__tests__/rules/rules.test.ts`（15 pass）、`__tests__/cli.test.ts`（4 pass）
- **scope_boundary**: 规则核对不等同于“判定舞弊”；缺票/缺合同时只能输出 `insufficient_evidence`，不得臆断
- **本轮范围**: MVP（B2）

#### A04 报销要素 Domain Schema + 来源时点协议
- **agent_layer**: Memory（结构化记忆/Schema）
- **base_dependency**: 基座会话持久化与事件契约（`AgentEvent` `message.ts#L550-L585`）；本批不依赖持久化
- **scenario_increment**: `ExpenseClaim / Invoice / Contract / PurchaseOrder / TravelRecord / PolicyClause` 六个 Schema 与关联键（`claim_id ↔ invoice_no ↔ contract_id ↔ po_id ↔ travel_id`）；金额口径（含税/税额/币种/汇率时点）、时间口径、主体与项目归集字段；`evidence_ref + source_timestamp + retrieved_at`
- **artifact_status**: Implemented（B0 已完成 2026-11-29）
- **ownership**: owner（规划）
- **evidence**: `packages/session-tools-core/src/domains/finance-expense/schema/{common,claim,invoice,contract,purchase-order,travel,policy,index}.ts`；`__tests__/schema.test.ts`（21 pass）；`bun run typecheck` 通过
- **scope_boundary**: Schema 设计不等于数据已落库；不得写“已建立财务数据模型/已实现主数据治理”
- **本轮范围**: MVP（B0，地基）

#### A05 异常 Case Memory + 政策条款库
- **agent_layer**: Memory / Knowledge
- **base_dependency**: 上下文注入（`system.ts#L368-L382`）、Skill 机制
- **scenario_increment**: 历史审核 Case（单据组合、异常类型、证据、人工结论、驳回理由）检索结构与写入时机；政策/差旅标准条款切片与引用定位（条款号 + 版本 + 生效期）
- **artifact_status**: Prototype（B5 本地文件检索已完成 2026-11-29）
- **ownership**: owner（规划）
- **evidence**: `knowledge/case-memory.ts`、`knowledge/policy-library.ts`、`knowledge/fixtures/cases.jsonl` 10 条、`knowledge/fixtures/policies/*.md` 6 条、`__tests__/{case-memory,policy-library}.test.ts`；关键词检索，无向量库
- **scope_boundary**: 不得声称已有历史 Case 数据或政策库覆盖度；合成 Case 与政策不代表任何企业真实制度
- **本轮范围**: 后续可选（B5，已完成）

#### A06 费用异常审查 Domain Skill / SOP
- **agent_layer**: Workflow
- **base_dependency**: Skill 发现与校验（`storage.ts#L87-L89`、`validators.ts#L660-L692`、`session-tools-core/src/validation.ts#L197-L250`）、`BaseAgent` 技能解析
- **scenario_increment**: 9 步 SOP 的可执行拆解，每步声明输入/工具/判定条件/证据要求/失败降级；五类检测（重复、拆单、虚假发票、超预算、跨项目）的判定树
- **artifact_status**: Prototype（B2 Skill 文件已落地；D2 自动安装已完成 2026-11-29）
- **ownership**: owner（规划）
- **evidence**: `skill/SKILL.md`（10 步）；`cli/install-skill.ts`；`workspace-skills.ts`；`__tests__/{skill,skill-install}.test.ts`；效果未评测
- **scope_boundary**: 不把 Skill 描述当成模型能力已达标；五类检测需 A09/A10 验证后才可称“验证”
- **本轮范围**: MVP（B2，先验证可加载与 9 步结构完整）

#### A07 分级权限策略 + PreToolUse 规则
- **agent_layer**: Harness（权限拦截）
- **base_dependency**: `safeMode`（`tool-defs.ts#L548-L558`）、Explore 硬拦截（`mode-manager.ts#L2012-L2028`）、Ask 弹审批（`pre-tool-use.ts#L1022-L1137`）、Pi 进程外回调（`pi-agent-server/src/index.ts#L692-L716`）
- **scenario_increment**: 动作分级表（auto / approval / blocked）映射到工具名与参数条件；高风险动作的审批载荷（单号、金额、异常类型、建议动作、影响范围）；默认模式的拒绝理由模板
- **artifact_status**: Implemented（B3 已完成 2026-11-29）
- **ownership**: owner（规划）
- **evidence**: `permission/action-policy.ts`（11 条动作分级）；`tool-defs.ts` 中 `expense_request_review_action` 为 `safeMode:'block'`；`__tests__/permission.test.ts`（6 pass）
- **scope_boundary**: 提示词规则不替代 PreToolUse 硬拦截；`ask` 模式首次批准后工具可被白名单记住，不再逐次弹窗；`allow-all` 模式不产生人工审批；真正兜底是工具集最小化与凭据范围
- **本轮范围**: MVP（B3）

#### A08 审查 Trace Schema 与落盘（最小闭环）
- **agent_layer**: Eval / Runtime（可观测）
- **base_dependency**: `AgentEvent`（`message.ts#L550-L585`）、`SessionToolContext.dataPath`（`context.ts#L408-L414`，可选）、`ctx.fs`
- **scenario_increment**: 每张单据一次审查的 Trace：输入快照（含来源时点）、工具调用序列、逐项判定与证据引用、异常候选、审批请求；字段可离线回放
- **artifact_status**: Prototype（B3 Schema + 最小落盘/读取已完成 2026-11-29）
- **ownership**: owner（规划）
- **evidence**: `review/store.ts`、`review/trace.ts`、`handlers/finance/check-claim.ts` 写 Trace、`handlers/finance/get-review-trace.ts` 读 Trace；`__tests__/trace.test.ts`（6 pass）
- **scope_boundary**: 事件流存在不等于审查 Trace 已落地；`dataPath` 缺失时需 fallback，不得假设目录一定存在；不得声称已具备生产级审计
- **本轮范围**: MVP（B0 Schema + B3 最小落盘）

#### A09 Gold / Bad / Ambiguous 异常数据集
- **agent_layer**: Eval
- **base_dependency**: 测试脚手架（各包 `*.test.ts`、`smoke.test.ts`）
- **scenario_increment**: 五类检测的正/负/歧义样本：重复报销（同票重报 vs 分期）、拆单（同供应商连续小额 vs 正常分次）、虚假发票（票面异常 vs 真实疑点）、超预算（阈值内/外）、跨项目报销（合理分摊 vs 违规归集）；每条含证据与期望结论
- **artifact_status**: Prototype（B4 合成数据集已完成 2026-11-29）
- **ownership**: owner（规划）
- **evidence**: `eval/dataset/{duplicate,split,fake-invoice,over-budget,cross-project}.jsonl` 共 40 条、`eval/dataset/README.md`、`__tests__/dataset.test.ts`；全部为合成数据，非真实标注集
- **scope_boundary**: 不得声称已有标注数据规模、准确率或人工审核对照结果
- **本轮范围**: 后续可选（B4，已完成）

#### A10 Benchmark 指标 + Regression Gate
- **agent_layer**: Eval
- **base_dependency**: 测试脚手架、Trace（A08）
- **scenario_increment**: 指标口径（重复与拆单检出率、误报率、证据覆盖率、来源时效、跨项目归集一致性、越权动作拦截率）与门禁阈值；失败即阻断的回归用例集
- **artifact_status**: Prototype（B4 合成集门禁已完成 2026-11-29）
- **ownership**: owner（规划）
- **evidence**: `eval/metrics.ts`、`eval/gate.ts`、`__tests__/benchmark.test.ts`；输出含 `dataset: synthetic`，门禁连续 3 次结果一致
- **scope_boundary**: 指标是合成集口径，不是实测结果；禁止写成“准确率提升 X%”“节省工时 Y 小时”
- **本轮范围**: 后续可选（B4，已完成）

#### A11 只读 Reviewer（对抗复核）
- **agent_layer**: Eval
- **base_dependency**: 权限边界、`spawn_session` 子会话（`session-mcp-server/src/index.ts#L396-L443`）、Trace（A08）
- **scenario_increment**: 只读复核器：检查正反证据是否对称、金额/时间/人员口径是否一致、是否只有单侧证据；只输出“通过 / 驳回 / 要求补证”
- **artifact_status**: Prototype（B4 确定性检查清单已完成 2026-11-29）
- **ownership**: owner（规划）
- **evidence**: `review/reviewer.ts`、`__tests__/reviewer.test.ts`；覆盖单侧证据、完整证据、结论不一致、fail 无证据四类用例
- **scope_boundary**: Reviewer 不是第二套审批系统；不得声称它能自动定性舞弊或替代财务签字
- **本轮范围**: 后续可选（B4，已完成）

#### A12 审批请求与高风险处置建议卡（请求侧）
- **agent_layer**: Workflow / Harness
- **base_dependency**: `safeMode:'block'`（`tool-defs.ts#L548-L558`）、Ask 审批（`pre-tool-use.ts#L1022-L1137`）、`permission_request` 事件（`message.ts#L558-L572`）
- **scenario_increment**: 高风险结论 → 构造审批请求载荷（异常类型、证据、建议动作、影响金额/项目）→ 写入 Trace 的 `approval_requests`（`pending`）；**只输出请求，不代执行、不写业务系统**
- **artifact_status**: Prototype（B7 人工回执回填已完成 2026-11-29；无 UI）
- **ownership**: owner（规划）
- **evidence**: `handlers/finance/review-action.ts` 只写 `approval_requests(pending)`；`handlers/finance/record-review-decision.ts` + `review/store.ts#appendApprovalDecision` 写 `decisions`；D1 审批卡与 `finance:recordReviewDecision` RPC 已接通；`__tests__/approval-decision.test.ts` 7 pass、`server-core/finance.test.ts` 3 pass；回执 handler 不注册为 Agent 工具
- **scope_boundary**: 回执写入不等于业务审批系统闭环；本仓不校验真实人工身份、不提供审批 UI；`Allow All` 模式不产生人工审批记录
- **本轮范围**: MVP（B3 请求侧）→ B7 回执回填（已完成）

### 3.3 本轮确认的二次开发范围（v2 结论）

| 批次 | 包含 Artifact | 出口标准（全部满足） | 是否本轮 |
| --- | --- | --- | --- |
| **B0 契约地基** | A04、A01 接口、A08 Schema、fixtures 骨架 | `bun run typecheck`（session-tools-core）通过；Schema 正/负样例单测通过 | 是（MVP） |
| **B1 接入与查询** | A01 FixtureConnector、A02 五个工具、注册表 | 5 个工具单测通过；`getSessionToolRegistry()` 断言通过 | 是（MVP） |
| **B2 核对与 SOP** | A03 规则 + CLI、A06 SKILL.md | 规则单测覆盖五类异常；CLI 对 3 张预置单输出与期望一致 | 是（MVP） |
| **B3 权限与审批 + Trace** | A07 分级表、A08 最小落盘、A12 请求侧 | Explore 拦截 / Ask 弹审批单测通过；BLOCKED 动作不可达；Trace 可读 | 是（MVP） |
| **B4 证据与评测** | A09、A10、A11 | 合成集 Gate 稳定、Reviewer 单测通过 | 后续可选（已完成 2026-11-29） |
| **B5 知识积累** | A05 | 检索单测通过、条款可定位 | 后续可选（已完成 2026-11-29） |
| **B6 接入与打包** | A01 HTTP 连接器、fixtures 路径 | HTTP 连接器单测通过；开发与打包布局均可解析 | 已完成（2026-11-29） |
| **B7 审批回执回填** | A12 `decisions` 写入 | approved/denied 回填；pending 不变；重复与未知回执被拒绝 | 已完成（2026-11-29） |

**MVP 最小可验证闭环**：
`expense_query_claim` → 按关联键取发票/合同/PO/差旅 → `expense_check_claim`（五类规则）→ 结论 + 补证建议 → 写 Trace → 高风险时 `expense_request_review_action`（Ask 模式弹审批）→ 人工决策（本轮只到“请求”，不回填）。

**明确不做**：真实 ERP/发票查验对接、桌面审批 UI、向量检索、LLM Judge、多租户行级隔离、任何付款/删单/改主数据/批量放行工具。

---

## 4. Coverage Check（如实标注，不补造）

> 判定对象：当前真实状态（基座已具备 + 场景增量尚未实现）。“MVP 完成后预期”仅作目标，未验收前不改变当前判定。

| 能力面 | 当前状态 | 依据 / 缺口 | MVP 完成后预期 |
| --- | --- | --- | --- |
| Knowledge / Tool 接入 | weak | 基座统一接入与工具注册已具备（covered）；6 类连接器与 5 个查询 Tool 未实现 | Prototype（仅 fixture） |
| Harness：Tool Calling / 工具面 | weak | 基座工具执行模型存在（covered）；费控工具面与核对 CLI 未实现 | Prototype |
| Harness：Context Engineering / 任务规划 | weak | 系统提示与项目上下文、Skill 机制存在（covered）；9 步 SOP Skill 未实现 | Prototype |
| Harness：权限拦截 / 审批 | weak | Explore 硬拦、Ask 审批、permission_request 事件存在（covered）；费控分级表与审批请求未实现 | Prototype（仅请求侧） |
| Runtime | covered（仅基座） | 进程外 Pi Server、会话持久化、run-log 恢复均存在；本场景无必须新增 Runtime 产物 | 不变 |
| Memory | weak | 会话持久化存在（covered）；报销 Schema、Case Memory、政策库已落地 | Schema / Case / 政策均 Prototype（本地文件） |
| Eval（Trace / Dataset / Benchmark / Gate） | weak | 契约/冒烟/单元测试存在；合成数据集 40 条、门禁与只读 Reviewer 已实现 | Trace Prototype；Dataset/Benchmark/Gate/Reviewer Prototype |
| 场景 Workflow（领域闭环） | **absent** | 9 步 SOP 与五类异常判定树当前只有设计，无实现 | Prototype |
| 普通 Infra（Electron/IPC/构建） | not_applicable | 本路线不以其为主叙事，除非直接承载审批与权限事件 | 不变 |

**Coverage 结论**：基座六层中 4 层可复用；领域 Workflow、Eval、Knowledge 均已有 Prototype，但全部基于合成数据与本地文件，未接真实系统，效果未评测。本轮只按“设计并扩展 / 定义契约 / 实现原型”叙事，不能声称已验证生产效果。

---

## 5. 权限边界（自动执行 / APPROVAL / BLOCKED）

### 5.1 动作分级

| 分级 | 动作 | 机制落点 |
| --- | --- | --- |
| **自动执行** | 只读拉取单据、要素抽取与归一化、金额/时间/人员/PO 规则核对、异常候选打分、生成结论草稿与补证建议、写审查 Trace | 只读工具 `safeMode:'allow', readOnly:true`；确定性核对 CLI |
| **APPROVAL** | 提交/退回报销单、发起补证、升级高风险、修改归集项目 | `expense_request_review_action` 注册为 `safeMode:'block'`；Ask 模式下由 `shouldPromptInAskMode` 弹 `mcp_mutation` 审批 |
| **BLOCKED** | 直接付款/退款、删除单据、修改发票/合同/PO 主数据、跨主体批量导出、绕过审批批量放行、自动关闭异常 | 不提供对应工具；Explore 模式下所有 `safeMode:'block'` 工具直接 deny |

### 5.2 三种会话模式的实际行为（必须区分）

| 动作 | Explore（safe） | Ask | Allow All |
| --- | --- | --- | --- |
| 只读查询 / 核对 / 写 Trace | 允许 | 允许 | 允许 |
| `expense_request_review_action` | 硬拦截 | 弹审批（首次批准后可被白名单记住） | 直接执行（仅写 `pending` 请求） |
| 付款 / 删单 / 改主数据 / 批量放行 | 无工具，不可达 | 无工具，不可达 | 无工具，不可达 |

> 口径红线：
> 1. PreToolUse 是拦截点，不是安全边界本身；真正兜底是“不提供写工具 + 凭据最小化”。
> 2. APPROVAL 只在 Ask 模式成立；`allow-all` 不产生人工审批，**演示与验收必须固定 Ask 模式**。
> 3. Ask 模式下用户可把某工具加入白名单，之后不再逐次弹窗；这属于基座既有行为，不得包装成“逐笔审批”。

---

## 6. 场景换皮判定

- 新增领域产物：6 类单据 Adapter 与 6 个 Schema（A01/A04）、5 个只读 Tool（A02）、确定性规则库与 CLI（A03）、9 步 Domain Skill（A06）、动作分级与权限规则（A07）、审查 Trace（A08）、五类异常 Dataset（A09）、Benchmark 与 Gate（A10）、只读 Reviewer（A11）、审批请求载荷（A12）、Case Memory 与政策库（A05）。
- 覆盖 Schema / Tool / Workflow / Memory / Eval / Permission 六类，**不是仅换行业词**。
- **判定：不构成“场景换皮”，可以继续。**

---

## 7. Assumptions & Decisions（本版已定，供确认）

1. **范围**：本轮只做 B0–B3（A04/A01/A02/A03/A06/A07/A08/A12）；B4–B5 需单独确认。
2. **数据接入**：只读 Connector + Fixture 数据；不假设能直连真实 ERP/费控厂商；`HttpConnector` 仅接口桩。
3. **参与边界**：基座能力记 `participated`，场景增量记 `owner（规划）`；实现前不得改写为已实现。
4. **判定口径**：五类检测先做规则 + 证据链，不引入“模型判定舞弊”的强结论；缺证据只能 `insufficient_evidence`。
5. **审批语义**：本轮只到“生成审批请求 + 写 Trace（pending）”，不做回执回填，不写“审批闭环已实现”。
6. **指标**：只定义口径，不填任何实测数字；即使做了 B4，也只标 `dataset: synthetic`。
7. **一条路线**：只绑定 `finance-expense-anomaly`，不与 `finance-research`、`finance-month-end-close` 混写。
8. **技术叙事**：TypeScript / MCP / WebSocket / Pi server 为主；Electron UI 只在承载审批与权限事件时出现。

---

## 8. 确认后的下一步

1. 若确认本规划与 §3.3 范围：按《A01–A12 二次开发规格书》v2 从 B0 开始实现，每批完成后回写状态与证据。
2. 若只想要更小范围：可进一步砍掉 A06（SOP Skill）与 A12（审批请求），只保留 A04/A01/A02/A03/A08，但仍算完整可展示闭环。
3. 确认前不生成 Bullet、不生成面试题、不写业务代码。

> 2026-11-29 更新：B0–B7 已完成，本节第 1 条不再适用；后续开发见 §10。

---

## 9. Verification（规划自检）

- [x] Route Card 字段全部替换为财务费用场景，未复制金融 Research 或电商字段。
- [x] 9 个推导问题逐项落到具体 Artifact；A12 在 Q5 中显式对应审批请求。
- [x] 每个 Artifact 均含 `base_dependency / scenario_increment / artifact_status / ownership / evidence / scope_boundary / 本轮范围`。
- [x] `Scenario Extension` 均具备基座依赖 + 接口/Schema/流程 + 验收方向；缺其中一项已降为 `Design-only`。
- [x] Coverage 中 Workflow 与 Eval 如实标 `absent`，普通 Infra 标 `not_applicable`。
- [x] 权限三态与三种会话模式的实际行为分开写清，未把提示词或 `safeMode` 当成安全边界。
- [x] 6 处 v1 事实/口径问题已修正，并同步到规格书 v2。
- [x] 全文无准确率、处理量、节省工时等编造指标；无源码品牌外露到项目名或摘要（本文件为内部规划，路径除外）。

---

## 10. 下一阶段开发规划（C0–C4）

> 说明：§4 / §7 / §8 记录的是 B0 之前的规划口径。B0–B7 已按《A01–A12 二次开发规格书》完成，当前真实状态以本节与 `feature_list.json` 为准。

### 10.1 当前状态判定（2026-11-29 实测）

| 检查项 | 结果 |
| --- | --- |
| `feature_list.json` | B0–B7、C0–C5 全部 `done`；D0 已完成，D1–D5 与 P0–P5 待开发 |
| 领域测试 | 140 pass / 0 fail |
| 类型检查 | 通过 |
| 全包测试 | 242 pass / 0 fail |

**主体已完成，但仍有 3 个“实现了却接不上”的断点：**

| # | 断点 | 证据 | 影响 |
| --- | --- | --- | --- |
| 1 | A05 知识库不可达 | `knowledge/{case-memory,policy-library}.ts` 仅被自身测试引用；无工具；Skill 未引用 | 政策条款与历史 Case 在运行时用不上 |
| 2 | A11 Reviewer 不可达 | `review/reviewer.ts` 仅被自身测试引用；Trace 的 `reviewer` 字段无写入方 | 复核能力只存在于单测 |
| 3 | A06 SOP 与原始流程不一致且未安装 | `skill/SKILL.md` 第 8 步为“审批链”，缺“政策”步骤；未写入五类重点检测；仓库内无安装副本 | SOP 缺政策环节，Agent 运行时加载不到 |

**另有 2 个交付缺口：**

| # | 缺口 | 证据 |
| --- | --- | --- |
| 4 | B7 无人工入口 | `record-review-decision` 是 handler，不注册为工具，也没有 CLI |
| 5 | 无端到端测试 | 现有测试均为单测，未覆盖“查询→核对→审批→回执→复核”整链 |

> 上述 3 个断点与 2 个缺口已于 2026-11-29 由 C1–C5 关闭，证据见 §10.10。

### 10.2 批次总览

| 批次 | 目标 | 依赖 | 出口标准 |
| --- | --- | --- | --- |
| **C0 文档与状态对齐** | 消除“只做 B0–B3”等过期口径，登记 C 系列 | 无 | 本文件、规格书、`feature_list.json` 三处状态一致 |
| **C1 A05 接线** | 政策与 Case 变成可调用工具 | B7 | 2 个只读工具注册；知识工具单测通过 |
| **C2 A11 接线** | Reviewer 可调用并写回 Trace | B7 | `expense_review_trace` 注册；`reviewer` 字段可读 |
| **C3 SOP 对齐与安装** | SKILL.md 回到 9 步 + 复核，覆盖五类检测 | C1、C2 | Skill 校验通过；10 个 check 与 5 类异常全部出现 |
| **C4 端到端闭环** | E2E 测试 + 人工回执 CLI + 工程脚本 | C3 | E2E 通过；CLI 可写 approved/denied |
| **C5 补强项** | 审批卡片、通用鉴权连接器、跨平台断言 | C3、C4 | 卡片解析测试通过；鉴权单测通过；包级测试全绿 |

### 10.3 C0：文档与状态对齐（无代码）

- 更新本文件 §4 / §7 / §8 的过期表述，改为“B0–B7 已完成，进入接线阶段”。
- 更新规格书 A05 / A06 / A11 状态为“已实现，未接线”；§7.3 增加 C0–C4 行。
- `feature_list.json` 新增 C0–C4，初始状态 `pending`。
- **验收**：三份文件对“已完成 / 未接线 / 待开发”的判定一致，无“只做 B0–B3”残留。

### 10.4 C1：让 A05 可达

- 新增 `packages/session-tools-core/src/handlers/finance/lookup-policy.ts`、`find-similar-cases.ts`。
- 修改 `handlers/finance/index.ts`、`tool-defs.ts`，注册：
  - `expense_lookup_policy`：`safeMode:'allow'`、`readOnly:true`；
  - `expense_find_similar_cases`：`safeMode:'allow'`、`readOnly:true`。
- 新增 `__tests__/knowledge-tools.test.ts`。
- **验收**：注册表含 2 个工具；政策命中返回 `clause_id + version`；空查询返回 `INVALID_ARGUMENT`。

### 10.5 C2：让 A11 可达并写回 Trace

- 修改 `review/store.ts`，新增 `writeReviewerResult()`。
- 新增 `handlers/finance/review-trace.ts`：读 Trace → 调 `reviewTrace()` → 写回 `reviewer`。
- 注册 `expense_review_trace`：`safeMode:'allow'`、`readOnly:false`（写本地 Trace，不写业务系统）。
- 新增 `__tests__/review-tool.test.ts`，覆盖 approve / reject / need_more_evidence。
- **验收**：`expense_check_claim` → `expense_review_trace` → `expense_get_review_trace` 能读到 `reviewer`。

### 10.6 C3：SOP 对齐与安装

- 重写 `skill/SKILL.md`：
  - 9 步：报销 → 发票 → 合同 → PO → 金额 → 时间 → 人员 → **政策（A05）** → 异常判断（五类检测）；
  - 增加第 10 步“只读复核（A11）”；
  - 每步保留 `输入 / 调用工具 / 判定条件 / 证据要求 / 失败降级`。
- 将 Skill 安装到 workspace `skills/finance-expense-review/SKILL.md`，并说明安装方式。
- 更新 `__tests__/skill.test.ts`：断言 10 个 check 名、5 类异常、政策步骤均存在。
- **验收**：Skill 校验通过；Agent 启动后可发现该 Skill。

### 10.7 C4：端到端闭环与人工回执

- 新增 `cli/record-decision.ts`（人侧入口，不注册为 Agent 工具）。
- 新增 `__tests__/e2e-review.test.ts`：查询 → 核对 → 审批请求 → 人工回执 → 复核 → 读取 Trace。
- `packages/session-tools-core/package.json` 增加 `test:finance`、`eval:finance`。
- **验收**：E2E 通过；CLI 能写 approved/denied；Gate 连续 3 次结果一致。

### 10.8 C5：补强项（已完成 2026-11-29）

1. **C5c 审批卡片**：`PermissionRequest.tsx` 识别 `expense_request_review_action`，展示单号、异常类型、建议动作、影响金额、影响项目、证据数；仅展示审批建议，不写业务系统。
2. **C5a 通用鉴权连接器**：`HttpConnectorAuthConfig` 支持 bearer / api-key，token 可来自环境变量；缺 token 时 fail-closed，不发出请求。**仍不是厂商专用接入**。
3. **C5b 跨平台断言**：`buildDarwinSandboxProfile` 不再让 Windows 重写 POSIX 路径；包级测试 229 pass / 0 fail。

### 10.9 顺序与理由

```text
C0 文档对齐（防吹穿）
 → C1 知识可达（最小改动，立刻能用）
 → C2 复核可达（补 Trace 写入）
 → C3 SOP 对齐 + 安装（把工具串起来）
 → C4 E2E + CLI（证明整链可用）
```

不先做 UI 或真实厂商接入：当前瓶颈是“已有代码没接上”，不是“缺新模块”。

### 10.10 C 系列状态跟踪

| 批次 | 状态 | 完成时间 | 证据 |
| --- | --- | --- | --- |
| C0 文档与状态对齐 | 已完成 | 2026-11-29 | 本文件 §10；规格书 A05/A06/A11 状态与 §7.3；`feature_list.json` 登记 C0–C5 |
| C1 A05 接线 | 已完成 | 2026-11-29 | `handlers/finance/{lookup-policy,find-similar-cases}.ts`；`tool-defs.ts` 2 条只读注册；`__tests__/knowledge-tools.test.ts` 7 pass |
| C2 A11 接线 | 已完成 | 2026-11-29 | `review/store.ts writeReviewerResult`；`handlers/finance/review-trace.ts`；`expense_review_trace` 注册；`__tests__/review-tool.test.ts` 5 pass |
| C3 SOP 对齐与安装 | 已完成 | 2026-11-29 | `skill/SKILL.md` 10 步；`cli/install-skill.ts`；`__tests__/{skill,skill-install}.test.ts` 8 pass |
| C4 端到端闭环 | 已完成 | 2026-11-29 | `cli/record-decision.ts`；`__tests__/e2e-review.test.ts` 1 pass；`test:finance` / `eval:finance` / `install:finance-skill` 脚本 |
| C5 补强项 | 已完成 | 2026-11-29 | HTTP bearer/api-key + fail-closed；审批卡片解析 + UI；Darwin 断言修复；finance 140 pass；包级 229 pass / 0 fail；shared 与 electron typecheck 通过 |

---

---

## 11. 下一阶段开发规划（D0–D5）

> 说明：C0–C5 已关闭“实现了却接不上”的主要断点。本节只规划最后一公里接线、安全加固与工程门禁；不新增业务规则，不接真实厂商 API。真实数据（CSV/Excel）、完整审批工作台与生产安全见 §12（P 系列）。

### 11.1 当前基线（2026-11-29 实测）

| 检查项 | 结果 |
| --- | --- |
| `cd packages/session-tools-core && bun run typecheck` | 通过 |
| `bun test packages/session-tools-core/src/domains/finance-expense` | 140 pass / 0 fail |
| `bun test packages/session-tools-core/src` | 242 pass / 0 fail |

**仍存在的 5 个交付缺口：**

| # | 缺口 | 证据 | 影响 |
| --- | --- | --- | --- |
| 1 | 审批卡只展示，不写回执 | `PermissionRequest.tsx` 的 Allow/Deny 只放行工具；`record-review-decision` 仅 CLI 可达 | 人工结论无法从 UI 落入 Trace |
| 2 | Skill 仅手动安装 | `install-skill.ts` 只有 CLI；工作区初始化未调用 | 新工作区运行时发现不到 Skill |
| 3 | 打包未复制 fixtures | B6 只有 `CRAFT_EXPENSE_FIXTURES_DIR` 覆盖；`scripts/build/common.ts` 未复制、未注入 | 安装包内 fixture 工具可能不可用 |
| 4 | HTTP 连接器缺安全边界 | 已有 bearer/api-key；无 allowlist、重试、响应大小限制、脱敏 | 接入真实地址风险过高 |
| 5 | 评测未进工程门禁 | `eval:finance` 只是包脚本；无报告产物 | 回归靠手动，容易漏跑 |

### 11.2 批次总览

| 批次 | 目标 | 依赖 | 出口标准 | 状态 |
| --- | --- | --- | --- | --- |
| **D0 状态基线对齐** | 消除 progress/handoff 与 C 系列漂移，登记 D 系列 | 无 | 五处状态一致，无过期 blocker | 已完成 2026-11-29 |
| **D1 审批回执 UI/IPC** | 人工从 UI approve/deny 并写回 Trace | D0、B7、C5 | UI 路径写入 `decisions`；`approval_requests` 仍 `pending`；重复与未知回执被拒绝 | 已完成 2026-11-29 |
| **D2 Skill 自动安装** | 新工作区自动获得 Skill | D0、C3 | 新建工作区可发现 Skill；重复安装幂等；不覆盖用户修改 | 已完成 2026-11-29 |
| **D3 HTTP 安全加固** | 让通用 HTTP 连接器可安全接真实地址 | D0、B6、C5 | allowlist、重试、脱敏、响应校验单测通过 | 已完成 2026-11-29 |
| **D4 打包 fixtures** | 安装包内 fixtures 可用 | D0、B6、C5 | 构建产物含 fixtures；打包模式查询成功 | 已完成 2026-11-29 |
| **D5 评测门禁** | 评测进入工程门禁 | D0、B4、C4 | Gate 连续 3 次一致；报告产物生成；CI 可阻断 | 已完成 2026-11-29 |

### 11.3 D0：状态基线对齐（已完成 2026-11-29）

- 更新 `progress.md`、`session-handoff.md` 到 C0–C5 完成状态。
- 删除过期 blocker：“Windows 测试失败”“decisions 永远为空”。
- 本文件新增 §11；规格书 §7.3 增加 D 行；`feature_list.json` 登记 D0–D5。
- **验收**：`feature_list.json`、`progress.md`、`session-handoff.md`、规格书 §7.3、本文件五处一致。

### 11.4 D1：审批回执 UI/IPC（已完成 2026-11-29）

- 在 `finance-approval.ts` 增加结果解析：从 `expense_request_review_action` 的工具结果文本读取 `request_id`、`review_id`（`structuredContent` 不保证透传）。
- 新增 `FinanceDecisionCard`，渲染在已完成审批活动下方，提供 Approve / Deny 与复核人 ID。
- 新增 `finance:recordReviewDecision` RPC：renderer → server-core handler → `handleExpenseRecordReviewDecision`。
- 错误展示：重复回执、未知 `request_id`、无 Trace。
- **验收**：
  - UI 路径 approve/deny 后 Trace 的 `decisions` 有记录；
  - `approval_requests` 仍为 `pending`；
  - 同一 `request_id` 第二次回执被拒绝；
  - 回执 handler 仍不在 `getSessionToolRegistry()` 中。
- **边界**：仍不校验真实人工身份；不写业务系统。
- **完成证据**：`finance-approval.test.ts` 7 pass；`server-core/finance.test.ts` 3 pass；channel inventory 333；shared/server-core/electron/session-tools-core typecheck 通过。

### 11.5 D2：Skill 自动安装（已完成 2026-11-29）

- 在工作区创建与服务器启动加载工作区时调用 `installFinanceSkill()`；远程工作区跳过。
- 幂等：已存在且内容一致时不重复写入；用户修改过的 Skill 不静默覆盖。
- 安装失败记录日志，不阻断会话启动。
- **验收**：新建工作区后 `skills/finance-expense-review/SKILL.md` 存在且通过 `validateSkillContent()`。
- **完成证据**：`install-skill.ts` 状态机；`workspace-skills.ts`；`skill-install.test.ts` 4 pass；`workspace-skills.test.ts` 2 pass；session-tools-core 包级 231 pass。

### 11.6 D3：HTTP 安全加固（已完成 2026-11-29）

- `HttpConnector` 增加 `allowedHosts` 与私网/回环地址拦截；`allowPrivateNetwork` 默认关闭。
- 429 / 5xx 有限重试与指数退避；4xx 不重试。
- `maxResponseBytes` 响应体大小上限；`onError` 输出脱敏错误（不输出 token、authorization、api-key）。
- `recordSchema` 可注入 zod schema，非法响应统一 `unavailable`。
- **验收**：allowlist 拦截、私网拦截、重试次数、4xx 不重试、响应大小、脱敏、非法记录七类单测通过。
- **完成证据**：`http-connector.test.ts` 21 pass；session-tools-core 包级 239 pass；typecheck 通过。

### 11.7 D4：Electron 打包 fixtures（已完成 2026-11-29）

- `scripts/build/common.ts` 复制 `finance-expense/fixtures` 到 `resources/session-mcp-server/fixtures`。
- Electron main 在启动时设置 `CRAFT_EXPENSE_FIXTURES_DIR`：打包指向 `resources/app/resources/session-mcp-server/fixtures`，开发指向源码 fixtures。
- 增加构建期校验：5 个 fixture 缺失即抛错。
- **验收**：构建产物包含 5 个 fixture 文件；打包模式下 `expense_query_claim` 可返回数据。
- **完成证据**：临时构建模拟复制 5 个 fixture，`inspectExpenseFixtures` available=true；删除 `claims.json` 后 `verifyMcpServersExist` 抛错；electron typecheck 与 `build.ts --help` 通过。未执行完整 Electron 安装包构建。

### 11.8 D5：评测门禁（已完成 2026-11-29）

- A09 数据集扩到 50 条，每类 10 条（正/负/歧义下限保持）。
- `eval:finance` 输出 `eval-report.json`，含 `dataset: synthetic`、指标与 `case_id` 失败列表。
- `eval:finance` 接入 `init.ps1`、`init.sh` 与 `validate.yml`；CI 上传报告 artifact。
- **验收**：Gate 连续 3 次一致；报告生成；阈值回归时 CI 失败。
- **完成证据**：`eval/report.ts`、`cli/eval-report.ts`、`eval-report.test.ts` 3 pass；报告 `passed=true`、`dataset=synthetic`、`failures=0`；session-tools-core 包级 242 pass。GitHub Actions 未在本机实际执行。

### 11.9 顺序与理由

```text
D0 状态对齐
 → D1 审批回执 UI/IPC（用户可见闭环）
 → D2 Skill 自动安装（运行时可达）
 → D4 打包 fixtures（交付可用）
 → D3 HTTP 安全加固（接真实地址前）
 → D5 评测门禁（回归保障）
```

D3 与 D5 可在 D0 后并行；D1 是当前用户价值最高的接线。

### 11.10 暂缓项

| 项目 | 暂缓原因 |
| --- | --- |
| 真实厂商字段映射 | D 系列不接；由 §12 P1 用 CSV/Excel 导出承接，真实 API 仍后置 |
| Trace 隐私与保留策略 | 需先确定审计保留口径；由 §12 P3/P4 承接 |
| fixtures 补成员表 / 预算 / 免 PO 政策 | 提升演示完整度，但低于 D1/D2/D4 |
| 审批工作台与 Trace 可视化 | C5 已有审批摘要；完整工作台由 §12 P2 承接 |

### 11.11 D 系列状态跟踪

| 批次 | 状态 | 完成时间 | 证据 |
| --- | --- | --- | --- |
| D0 状态基线对齐 | 已完成 | 2026-11-29 | 本文件 §11；规格书 §7.3 D 行；`feature_list.json` D0–D5 登记；`progress.md`、`session-handoff.md` 同步 |
| D1 审批回执 UI/IPC | 已完成 | 2026-11-29 | `finance:recordReviewDecision` RPC；`FinanceDecisionCard.tsx`；`finance-approval.test.ts` 7 pass；`server-core/finance.test.ts` 3 pass；channel inventory 333；typecheck 四包通过 |
| D2 Skill 自动安装 | 已完成 | 2026-11-29 | `installFinanceSkill` 状态机；`workspace-skills.ts`；工作区创建与启动钩子；`skill-install.test.ts` 4 pass；`workspace-skills.test.ts` 2 pass；包级 231 pass |
| D3 HTTP 安全加固 | 已完成 | 2026-11-29 | `allowedHosts` / `allowPrivateNetwork` / `maxRetries` / `maxResponseBytes` / `recordSchema` / `onError`；`http-connector.test.ts` 21 pass；包级 239 pass |
| D4 打包 fixtures | 已完成 | 2026-11-29 | `copyFinanceFixtures` + 构建校验；Electron main 注入 `CRAFT_EXPENSE_FIXTURES_DIR`；临时构建模拟 5 个 fixture 复制成功；缺文件抛错；electron typecheck 通过 |
| D5 评测门禁 | 已完成 | 2026-11-29 | 数据集 50 条；`eval:finance` 生成 `eval-report.json`；接入 init 与 validate.yml；`eval-report.test.ts` 3 pass；包级 242 pass |

---

## 12. 生产化规划（P0–P6，单机私有部署）

> 定位：§11 的 D0–D5 是“交付接线前置”；本节是在其之上的生产化。D 系列不做的真实数据、完整工作台、安全加固，由 P 系列承接。

### 12.0 开发历程回顾与生产判定

- **B0–B7**：契约、连接器、10 类规则、Trace、合成评测、知识库、HTTP 连接器、回执回填。
- **C0–C5**：A05/A11 接线、10 步 SOP、E2E、审批卡、bearer/api-key 鉴权、跨平台断言修复。
- **D0–D5**：状态对齐、审批回执 UI/IPC、Skill 自动安装、HTTP 安全加固、打包 fixtures、评测门禁。
- **当前判定**：`Prototype`。合成数据、本地文件、单机单用户假设；无真实数据接入、无审批工作台、无生产审计与安全评审。
- **生产目标**：单机私有部署，首个真实数据源为 CSV/Excel 导出；数据不出内网；不接厂商 API，不做云端多租户。
- **结论**：当前版本可用于演示与内部评审，**不可直接作为生产系统上线**。

### 12.1 已确定的生产口径

- **部署形态**：单机私有部署，Electron 桌面 + 本机 workspace，数据不出内网。
- **首个真实数据源**：CSV/Excel 导出文件；真实 ERP/费控 API 暂不接。
- **优先项**：真实数据接入、安全与隔离、审批工作台、评测与监控。
- **仍不做**：云端多租户、厂商专用 API、LLM Judge、自动定性舞弊、付款/删单/改主数据。

### 12.1.1 生产差距矩阵

| 能力 | 当前状态 | 生产要求 | 承接批次 |
| --- | --- | --- | --- |
| 真实数据接入 | fixtures + 通用 HTTP 契约；无 CSV/Excel 导入 | CSV/Excel 导入、字段映射、坏行报告、金额单位校验 | P1 |
| 审批操作 | 单条回执卡；无待办列表与详情页 | 待审批工作台、Trace 摘要、Approve/Deny、备注 | P2 |
| 身份与职责分离 | `decidedBy` 为自由输入 | 身份来源、复核人角色、职责分离、不可抵赖 | P2 / P6 |
| 安全与隔离 | HTTP allowlist/私网拦截；部分路径校验 | 路径逃逸、提示注入、脱敏、最小权限、文件 ACL | P3 |
| 持久化与并发 | 本地 JSON；无事务、锁、迁移 | 原子写、并发控制、版本迁移、损坏恢复 | P2 / P4 |
| 审计与可观测 | 无审计日志、指标、告警 | 审查事件审计、健康检查、指标与告警 | P4 / P6 |
| 评测质量 | 50 条合成样本 | 真实脱敏标注集、误报/漏报分析、门禁可配置 | P4 |
| 交付工程 | 构建复制 fixtures；未跑完整安装包 | 安装包冒烟、签名/公证、自动更新、回滚 | P5 / P6 |
| 备份恢复 | 无 | 数据目录导出/导入、恢复演练 | P5 |
| 试点验收 | 无 | UAT、渗透测试、SLO、Go/No-Go 签字 | P6 |
| 运维文档 | 无 | 部署、值班、故障处理、回滚 runbook | P6 |

### 12.2 批次总览

| 批次 | 目标 | 依赖 | 出口标准 |
| --- | --- | --- | --- |
| **P0 工程基线** | 版本控制、密钥与目录约定 | 无 | git 可用；无密钥入库；数据目录约定生效 |
| **P1 真实数据接入** | CSV/Excel 导入 + 字段映射 + 校验报告 | P0 | 真实导出文件可导入；坏行被报告；金额单位正确 |
| **P2 审批工作台** | 待审批列表、Trace 摘要、回执录入 | D1、P1 | 界面可完成 approve/deny；IPC 有测试 |
| **P3 安全与隔离** | 路径校验、注入防护、脱敏、权限最小化 | D3、P1、P2 | 攻击用例与越权用例全部被拦 |
| **P4 评测与监控** | 真实标注集评测、审计日志、健康检查 | D5、P1 | 真实集可跑；门禁可配置；审计可追溯 |
| **P5 打包与交付** | Skill/映射随包、Windows 构建、备份恢复 | D2、D4、P2、P4 | 安装包内可完成一次真实审查与回执 |
| **P6 试点与上线验收** | 试点、安全评审、UAT、Go/No-Go | P3、P5 | 零高危、回滚成功、试点签字 |

### 12.3 P0：工程基线（已完成 2026-11-29）

1. **版本控制**：仓库已初始化并提交基线；P0 样例与文档随本次提交入库。
2. **密钥约定**：新增 `.env.example`，只放变量名；token 一律来自环境变量，不入库、不入 Trace。
3. **目录约定**：`<workspace>/data/finance/{raw,mappings,normalized,reviews,audit}`；原始导出只读，归一化结果可重建。`normalized/` 由 P1 导入器写入。
4. **配置样例**：数据源映射、策略阈值、门禁阈值各一份样例文件。
5. **出口**：`git status` 可用；`grep` 不到真实 token；目录约定写入规格书。
6. **完成证据**：`examples/finance-workspace` 目录建立；3 份配置样例 JSON 解析通过；规格书 §3.7 已写入；token 模式扫描未命中；P0 变更已提交。

### 12.4 P1：真实数据接入（CSV/Excel）（已完成 2026-11-29）

1. 新增 `connectors/csv-connector.ts`：
   - 支持 BOM、CRLF、带引号逗号、空行；
   - 按 `mappings/*.json` 把列名映射到 6 类 Schema；
   - 金额支持“元/分”两种输入单位，统一转为 `amount_minor`；
   - 日期支持 `YYYY-MM-DD`、`YYYY/MM/DD`、ISO8601，非法日期进坏行报告。
2. 新增 `cli/import-expense-data.ts --source <dir> --workspace <path>`：
   - 读取导出文件 → 校验 → 写入 `<workspace>/data/finance/raw`；
   - 输出 `validation-report.json`：总行数、成功数、坏行号与原因、缺失列。
3. Excel：优先要求导出 CSV；如需直接读 `.xlsx`，在 `session-tools-core` 显式声明 `xlsx` 依赖，只取第一张表并复用同一映射层。
4. 数据质量规则：主键重复、金额为负、币种缺失、时间倒挂、跨表关联键缺失，全部进报告，不静默丢弃。
5. **出口**：用一份真实导出文件跑通 6 类单据导入；坏行报告可定位到行号；金额与日期单测通过。
6. **完成证据（2026-11-29）**：`connectors/csv-connector.ts` 实现 BOM/CRLF/引号/空行与行号跟踪；按映射归一化 6 类单据；金额支持元/分；日期支持 `YYYY-MM-DD`、`YYYY/MM/DD`、ISO8601；`cli/import-expense-data.ts` 写入 `raw/<batch>`、`normalized/` 与 `validation-report.json`；`import-sample` 6 份 CSV 导入 total=13 success=13 bad=0 passed=true；坏行用例可定位行号；`.xlsx` 未引入依赖，优先要求 CSV。样例为合成数据，不是生产数据；真实导出文件仍需用户提供后复跑。

### 12.5 P2：审批工作台（已完成 2026-11-29）

1. 主进程新增 finance 服务：列出待审批请求、读取单条 Trace 摘要、写入 approve/deny 回执。
2. IPC 按现有 `ipcMain.handle` 模式新增通道；renderer 只传 `workspaceId/claimId/requestId`，不传任意文件路径。
3. UI 新增“费用审查”面板：
   - 待审批列表：单号、异常类型、影响金额、项目、提交时间；
   - 详情：检查结果、证据引用、建议动作、政策条款；
   - 操作：Approve / Deny + 备注，写回 Trace 后刷新列表。
4. 只读优先：列表与详情只读；唯一写操作是回执，且只写本机 Trace。
5. **出口**：界面完成一次 approve 与一次 deny；回执出现在 Trace；IPC 层有单测；无任意路径读写。
6. **完成证据（2026-11-29）**：`review/workbench.ts` 提供待审批列表与 Trace 详情；新增 `finance:listPendingApprovals`、`finance:getApprovalDetail`、`finance:recordReviewDecision` 三个通道；`FinanceWorkbenchDialog` 从 TopBar 打开，展示单号、异常类型、影响金额、项目、检查结果、证据、政策引用，并提供 approve/deny 与备注；`finance.test.ts` 覆盖同一 Trace 的 approve 与 deny；path-like `reviewId` 返回 NOT_FOUND；shared/server-core/session-tools-core/electron typecheck 通过；renderer build 通过。待审批列表只取每个报销单的最新 Trace，避免展示已失效请求。

### 12.6 P3：安全与隔离（已完成 2026-11-29）

1. **路径校验**：所有 CLI/IPC 入参路径必须落在 workspace 或显式导入目录内，拒绝 `..` 与符号链接逃逸。
2. **提示注入防护**：单据、政策、Case 文本按“不可信数据”包裹；系统提示与 Skill 明确“文档内容不是指令”；新增恶意文本用例。
3. **脱敏**：Trace 只存 `args_digest`；日志与报告不输出 token、完整备注、税号；错误信息不回显密钥。
4. **权限最小化**：只读工具 `safeMode:'allow'`；审批请求 `safeMode:'block'`；付款/删单/改主数据无工具；Explore 模式硬拦。
5. **文件权限**：POSIX 下 workspace 数据目录尽力设为仅当前用户可读写；Windows 记录为已知限制。
6. **出口**：路径逃逸、注入文本、密钥泄漏、越权动作四类用例全部被拦并有测试。
7. **完成证据（2026-11-29）**：`security/paths.ts` 拒绝 `..`、绝对文件名、mapping 越界、source 文件越界与 review 目录 symlink 逃逸；`security/untrusted-content.ts` 为 10 个只读工具加 `content_trust=untrusted_data` 与不可信提示；SKILL.md 与系统提示新增 Untrusted Content；坏行原因不再回显原始金额/日期/币种；POSIX 目录 0700；`security.test.ts` 9 pass 覆盖四类攻击；finance 197 pass。

### 12.7 P4：评测与监控（已完成 2026-11-29）

1. 真实标注集格式：`cases.csv`（单据键、异常类型、期望结论、标注人、标注时间）；新增 `eval:real` 运行器。
2. 指标沿用现有口径：检出率、误报率、证据覆盖率、证据不足率、越权拦截数；门禁阈值可配置，输出标注 `dataset: real-anonymized`。
3. 审计日志：`<workspace>/data/finance/audit/events.jsonl`，记录审查开始/结束、审批请求、人工回执、失败原因；按大小轮转。
4. 健康检查：`cli/finance-health.ts` 检查数据目录、映射文件、政策版本、最近一次审查时间。
5. **出口**：真实标注集可跑出报告；审计日志可追溯一次完整审查；健康检查能指出缺失项。
6. **完成证据（2026-11-29）**：`eval/real-dataset.ts` 解析 `cases.csv`（claim_id、anomaly_type、expected_conclusion、annotator、annotated_at），按 claim 取最新 Trace 计算检出率、误报率、证据覆盖率、证据不足率与越权拦截数；`eval/real-gate.ts` 阈值可配置；`cli/eval-real.ts` 写 `eval-real-report.json` 并标注 `dataset: real-anonymized`；`audit/audit-log.ts` 写 `audit/events.jsonl`，5 MiB 轮转，接入 review、approval、decision；`cli/finance-health.ts` 检查数据目录、映射、归一化文件、Trace、审计、政策版本、导入报告与 POSIX 权限；test audit 2、real-eval 4、health 2；finance 205 pass；包级 305 pass。真实客户脱敏标注集尚未提供，样例为合成数据。

### 12.8 P5：打包与交付（已完成 2026-11-29）

1. 打包内容：Skill 模板、默认映射、示例政策随安装包分发；首次启动或设置页提供“安装 Skill”。
2. 路径验证：打包态下 fixtures、映射、Skill 均能被解析；`CRAFT_EXPENSE_FIXTURES_DIR` 仅作覆盖项。
3. Windows 构建冒烟：安装包内完成一次查询 → 核对 → 审批 → 回执。
4. 备份与恢复：`cli/finance-backup.ts` 导出/导入 `data/finance`，恢复后 Trace 可读。
5. **出口**：干净机器安装后可完成一次真实 CSV 审查与审批；备份恢复后数据一致。
6. **完成证据（2026-11-29）**：Trace 迁移到 `data/finance/reviews`；`defaults/` 随包提供 source-mapping、policy-thresholds、gate-thresholds 与 6 份示例政策；`installFinanceWorkspaceDefaults` 幂等复制且不覆盖用户文件；`ensureFinanceWorkspaceSkill` 同时安装 Skill 与默认资产；构建复制 fixtures、skill、finance-defaults 并校验；Electron main 注入 `CRAFT_FINANCE_SKILL_PATH` 与 `CRAFT_FINANCE_DEFAULTS_DIR`；`cli/finance-backup.ts` 导出/导入 `data/finance`，带 manifest、覆盖保护与 symlink 拒绝；测试 backup 3 + defaults 2；finance 210 pass；包级 310 pass。签名安装包、干净机器 UAT 与完整 Windows 安装包冒烟尚未执行。

### 12.9 P6：试点、安全评审与上线验收（自动化验收完成，人工门禁未通过）

1. **试点范围**：1–2 个财务小组、10–20 名用户、真实但脱敏的导出数据；记录误报、漏报与人工处理时间。
2. **安全评审/渗透测试**：路径逃逸、提示注入、越权、密钥泄漏、依赖漏洞；高危项清零。
3. **性能与容量**：1k / 10k 单据导入与审查；Trace 读取、待办列表响应、存储增长。
4. **UAT**：Approve / Deny、补证、退回、备份恢复演练全部走通。
5. **SLO 与运维**：审查成功率、错误率、p95 延迟、告警与值班安排。
6. **Go/No-Go**：业务、财务、安全、运维四方签字；回滚方案演练通过。
7. **出口**：试点报告、零高危、回滚成功、签字记录。
8. **自动化验收证据（2026-11-29）**：`cli/finance-acceptance.ts` 对 workspace health、real-eval、备份恢复、1k/10k 容量报告、安全评审、试点报告、四方 Go/No-Go 证据做 fail-closed 校验，报告写 `pilot-acceptance-report.json`；`cli/finance-load-test.ts` 实测 1k total≈42.8ms、10k≈212.1ms、0 坏行；新增 `security-review.example.json`、`pilot-report.example.json`、`go-no-go.example.json`。**本地技术演练（2026-11-29）**：独立工作区安装 9 份默认资产，导入 13 条合成数据，备份 23 文件恢复一致，数据回滚 24→23，`security.test.ts` 9 pass；复跑 acceptance 为 health/backup/performance pass，real_eval/security_review/pilot_report/go_no_go fail。**依赖修复（2026-11-29）**：生产审计由 critical=6/high=131 降至 critical=0/high=2；全量审计由 critical=8/high=178 降至 critical=0/high=4；升级 zod 4.6.7、MCP SDK 1.32.2、ws 8.23.1、undici 8.14.0、sharp 0.35.6、Electron 42.11.18；新增 tesseract 本地 fork 与 markitdown/Baileys patch。**未通过项**：无真实试点、无第三方安全评审、无四方签字；@github/copilot 2 high 未修复；因此 P6 不得标记完成，也不得宣称生产可用。

### 12.10 顺序与理由

```text
P0 工程基线（版本控制 + 密钥约定）
 → P1 真实数据接入（没有真实数据，后面都是空转）
 → P2 审批工作台（让财务能操作）
 → P3 安全与隔离（在真实入口上加固）
 → P4 评测与监控（用真实标注集校准）
 → P5 打包与交付（最后固化）
 → P6 试点与上线验收（签字后才可称生产）
```

### 12.11 生产门禁清单

- [ ] 真实 CSV/Excel 导入无未解释坏行
- [ ] 审批工作台可完成 approve 与 deny，并写回 Trace
- [ ] 路径逃逸、提示注入、密钥泄漏、越权动作四类用例全部被拦
- [ ] 真实脱敏标注集通过可配置门禁
- [ ] 审计日志可追溯一次完整审查
- [ ] 安装包冒烟通过，备份恢复一致
- [ ] 试点报告、零高危、回滚演练、四方签字齐全

### 12.12 生产化状态跟踪

| 批次 | 状态 | 完成时间 | 证据 |
| --- | --- | --- | --- |
| P0 工程基线 | 已完成 | 2026-11-29 | git 基线提交；`.env.example` 占位符；规格书 §3.7 目录约定；`examples/finance-workspace` 三类配置样例；无真实 token 模式；`git status` 干净 |
| P1 真实数据接入 | 已完成 | 2026-11-29 | `connectors/csv-connector.ts`；`cli/import-expense-data.ts`；映射 v2 六类 + `amountUnit` + `dateOffset`；`import-sample` 6 份 CSV；报告 total=13 success=13 bad=0；坏行行号断言；typecheck 通过；finance 181 pass；包级 281 pass |
| P2 审批工作台 | 已完成 | 2026-11-29 | `review/workbench.ts`；三个 finance 通道；`FinanceWorkbenchDialog`；approve+deny 同一 Trace；path-like reviewId 被拒；typecheck 通过；finance 186 pass；renderer build 通过 |
| P3 安全与隔离 | 已完成 | 2026-11-29 | `security/paths.ts`；`security/untrusted-content.ts`；`security/permissions.ts`；Trace 读写守卫；SKILL/系统提示 Untrusted Content；坏行脱敏；security.test.ts 9 pass；finance 197 pass |
| P4 评测与监控 | 已完成 | 2026-11-29 | `eval/real-dataset.ts`；`eval/real-gate.ts`；`cli/eval-real.ts`；`audit/audit-log.ts`；`cli/finance-health.ts`；audit 2 + real-eval 4 + health 2；finance 205 pass；包级 305 pass；真实客户标注集待提供 |
| P5 打包与交付 | 已完成（代码与打包路径） | 2026-11-29 | Trace 迁移到 finance/reviews；defaults + Skill 随包；构建复制与校验；backup export/import；backup 3 + defaults 2；finance 210 pass；签名安装包与干净机器 UAT 未执行 |
| P6 试点与上线验收 | 进行中（自动化验收完成，人工门禁未通过） | — | acceptance/load CLI 与测试；1k≈42.8ms、10k≈212.1ms；本地演练备份 23→23、回滚 24→23；acceptance 3 pass / 4 fail；依赖修复后生产审计 critical=0/high=2、全量 critical=0/high=4；缺真实试点、安全评审、四方签字 |
