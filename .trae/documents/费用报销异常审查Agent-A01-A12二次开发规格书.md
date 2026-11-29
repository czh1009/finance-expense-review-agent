# 费用报销异常审查 Agent｜A01–A12 二次开发规格书

> 上游文档：`费用报销异常审查Agent-场景改造规划.md`（Route Card / Artifact Inventory / Coverage Check，v2 终稿）。
> 本文档定位：把 A01–A12 从“范围与状态”推进到“可执行规格”——每个 Artifact 给出落点、契约、实现要点、依赖、验收标准与边界。
> 本文档状态：**v2 规划稿（已按源码复核修正，待确认范围）**。仓库内尚未按本文档写入任何业务代码；所有“目标状态”在对应批次验收通过前不得写成“已实现”。
> 本轮范围：只做 **B0–B3（MVP：A04/A01/A02/A03/A06/A07/A08/A12）**；B4–B5（A09/A10/A11/A05）为后续可选批次。
> 真实性红线：不写准确率、处理量、节省工时；不声称接通真实 ERP/费控厂商；合成数据上的指标只标注为合成口径。

---

## 0. 阅读方式

1. 先读 §1–§4（全局约定、架构、公共契约、批次规划），确定实现边界与顺序。
2. 再按批次读对应 Artifact 规格（§5），一次只做一个批次。
3. 每批完成后按 §7 回写状态与证据，再进入下一批。
4. 若某 Artifact 在实现中发现契约不成立，先改本规格书，再改代码。

---

## 1. 全局约定

### 1.1 状态口径（沿用上游文档，不新增词）

| 状态 | 判定标准 |
| --- | --- |
| `Implemented` | 仓库内有源码 + 有可运行验收（测试或命令），本规格书对应条目已回写证据 |
| `Prototype` | 有可运行代码但仅覆盖主路径、无完整验收 |
| `Scenario Extension` | 有基座依赖 + 明确接口/Schema/流程 + 验收方案，代码尚未落地 |
| `Design-only` | 只有方向，没有接口级设计 |
| `absent` / `not_applicable` | 仅用于 Coverage Check，不用于 Artifact |

**升格规则**：`Design-only → Scenario Extension` 需要本规格书中的接口草案；`Scenario Extension → Implemented` 需要 §7 的 Definition of Done 全部勾选。

> 注意：§5 每个 Artifact 的“状态”一行里同时写了**当前态 → 目标态**。目标态只作验收口径，不构成当前状态；未通过验收前，上游规划文档与本文件都必须保持当前态。

### 1.2 代码落点总原则

- **不新建 workspace package**。领域代码放进已有包 `packages/session-tools-core`，避免新增 `package.json`、根 `tsconfig.json` references 与依赖联动。
- 领域模块统一放在 `packages/session-tools-core/src/domains/finance-expense/`。
- 工具 handler 放在 `packages/session-tools-core/src/handlers/finance/`。
- 工具注册只改一处：`packages/session-tools-core/src/tool-defs.ts` 的 `SESSION_TOOL_DEFS`（`#L579-L613`，源码注释已声明这是 single source of truth）。
- 注册后 Claude / Pi / session-mcp-server 三端自动获得工具，**不需要修改**消费端实现（已核对）：
  - Claude：`packages/shared/src/agent/session-scoped-tools.ts#L251-L266` 从 `SESSION_TOOL_REGISTRY` 取 handler；
  - Pi：`packages/shared/src/agent/pi-agent.ts#L1588-L1600` 取 handler；
  - MCP：`packages/session-mcp-server/src/index.ts#L508-L515` 用 `getSessionToolRegistry`。
- 新增文件之间的相对导入必须带 `.ts` 后缀（包 `tsconfig.json` 已开启 `allowImportingTsExtensions`，既有代码均如此）。
- JSON fixtures 用 `ctx.fs.readFile` / `readFileSync` 读取；如确需 `import`，基座已开启 `resolveJsonModule`，但测试更推荐用 fs，便于注入固定路径。

### 1.3 命名约定

- 工具名：小写蛇形，统一前缀 `expense_`，例如 `expense_query_claim`、`expense_check_claim`。
- Schema 类型：PascalCase，文件用 kebab-case。
- 判定枚举：只允许 `pass | fail | insufficient_evidence`。
- 金额字段一律为最小货币单位整数（分），并携带 `currency`；禁止浮点金额参与比较。
- 权限元数据必须显式声明：只读工具 `safeMode:'allow' + readOnly:true`；需要人工确认的工具 `safeMode:'block'`；BLOCKED 动作不提供工具。
- 工具描述只写“只读/生成建议”，不得出现“可提交/可修改/可删除”等误导措辞。

### 1.4 目录结构（目标态）

```text
packages/session-tools-core/src/
├── domains/finance-expense/
│   ├── schema/
│   │   ├── common.ts            # SourceRef / Money / TimeWindow / EvidenceRef / RetrievalStatus
│   │   ├── claim.ts             # ExpenseClaim
│   │   ├── invoice.ts           # Invoice
│   │   ├── contract.ts          # Contract
│   │   ├── purchase-order.ts    # PurchaseOrder
│   │   ├── travel.ts            # TravelRecord
│   │   ├── policy.ts            # PolicyClause
│   │   └── index.ts
│   ├── connectors/
│   │   ├── types.ts             # DocumentConnector / QuerySpec / PageResult
│   │   ├── fixture-connector.ts # 本地样例数据连接器（本批唯一真实实现）
│   │   ├── http-connector.ts    # 真实厂商接入位（仅接口 + 未实现桩）
│   │   └── index.ts
│   ├── rules/
│   │   ├── amount.ts
│   │   ├── timeline.ts
│   │   ├── po-match.ts
│   │   ├── person-org.ts
│   │   ├── duplicate.ts
│   │   ├── split-order.ts
│   │   ├── budget.ts
│   │   ├── cross-project.ts
│   │   └── index.ts
│   ├── review/
│   │   ├── verdict.ts           # AnomalyVerdict / ReviewConclusion
│   │   ├── sop.ts               # 9 步 SOP 定义
│   │   ├── trace.ts             # ReviewTrace
│   │   ├── reviewer.ts          # 只读复核器
│   │   └── store.ts             # Trace 落盘/读取
│   ├── knowledge/
│   │   ├── case-memory.ts       # 历史 Case 检索
│   │   └── policy-library.ts    # 政策条款检索
│   ├── permission/
│   │   └── action-policy.ts     # 自动 / APPROVAL / BLOCKED 分级表
│   ├── eval/
│   │   ├── dataset/*.jsonl      # Gold / Bad / Ambiguous
│   │   ├── metrics.ts
│   │   └── gate.ts
│   ├── fixtures/*.json          # 合成样例数据
│   ├── cli/check-claim.ts       # 确定性核对 CLI 入口
│   ├── skill/SKILL.md           # 领域 SOP Skill 模板
│   └── __tests__/               # 按 Artifact 拆分测试
├── handlers/finance/
│   ├── query-claim.ts
│   ├── query-invoice.ts
│   ├── query-contract.ts
│   ├── query-po.ts
│   ├── query-travel.ts
│   ├── check-claim.ts
│   ├── review-action.ts
│   ├── get-review-trace.ts
│   └── index.ts
└── tool-defs.ts                 # 唯一注册入口（修改）
```

---

## 2. 总体架构与数据流

```text
[Fixture / HTTP Connector]                       A01
        │ 归一化为领域单据
        ▼
[A04 Schema：Claim / Invoice / Contract / PO / Travel / Policy]
        │
        ├──► A02 只读查询工具（5 个）───┐
        ├──► A05 Case Memory / 政策库 ──┤
        ▼                               ▼
[A03 确定性规则核对]  ◄──── A06 9 步 SOP（Skill 编排）
        │
        ▼
[A08 ReviewTrace] ──► [A11 只读 Reviewer]
        │                    │
        ▼                    ▼
[A12 审批请求（pending）]   [A09 Dataset] ──► [A10 Metrics + Gate]
        │
        ▼
[A07 权限分级：auto / approval / blocked]
```

一次审查（单个 claim）的目标链路：

1. `expense_query_claim` 取报销单；
2. 按关联键取发票、合同、PO、差旅；
3. `expense_check_claim` 跑确定性规则，得到逐项 `pass/fail/insufficient_evidence`；
4. SOP 汇总为异常候选与补证建议；
5. 写 `ReviewTrace`；
6. 高风险结论调用 `expense_request_review_action`（Ask 模式弹审批），只写 `approval_requests(pending)`，**不回填人工决策**；
7. （后续可选）Reviewer 只读复核，输出“通过 / 驳回 / 要求补证”。

---

## 3. 跨 Artifact 公共契约（先冻结，后实现）

> 这些类型是所有 Artifact 的共同底座，必须在 B0 批次先落地，避免后续各写一套。

### 3.1 SourceRef：来源可追溯

```ts
export type RetrievalStatus = 'ok' | 'not_found' | 'partial' | 'unavailable' | 'stale';

export interface SourceRef {
  source_id: string;          // 来源系统内的唯一 ID
  source_system: 'erp' | 'claim' | 'invoice' | 'contract' | 'po' | 'travel';
  retrieved_at: string;       // ISO8601，本次拉取时间
  source_timestamp: string;   // ISO8601，业务系统内该记录的更新时间
  identity_key: string;       // 归一化业务主键（如 invoice_no）
  retrieval_status: RetrievalStatus;
}
```

### 3.2 Money：金额口径

```ts
export interface Money {
  amount_minor: number;   // 最小货币单位整数（分）
  currency: string;       // ISO4217
  tax_included: boolean;
  tax_amount_minor?: number;
  fx_rate?: number;       // 折算到报销币种的汇率
  fx_rate_at?: string;    // 汇率时点
}
```

### 3.3 EvidenceRef：证据引用

```ts
export interface EvidenceRef {
  artifact: 'claim' | 'invoice' | 'contract' | 'po' | 'travel' | 'policy' | 'case';
  id: string;
  field?: string;         // 具体字段，如 'total_amount'
  source_ref: SourceRef;
  snippet?: string;       // 条款/字段原文片段
}
```

### 3.4 判定结果

```ts
export type CheckStatus = 'pass' | 'fail' | 'insufficient_evidence';

export interface CheckResult {
  check:
    | 'amount_consistency'
    | 'timeline_consistency'
    | 'po_match'
    | 'person_org_attribution'
    | 'duplicate_claim'
    | 'split_order'
    | 'fake_invoice_signal'
    | 'budget_overrun'
    | 'cross_project'
    | 'approval_chain';
  status: CheckStatus;
  expected?: string;
  actual?: string;
  reason: string;
  evidence: EvidenceRef[];
}
```

硬规则：`status = fail` 必须至少带 1 条 `EvidenceRef`；证据不足只能给 `insufficient_evidence`，**不得降级成 fail**。

### 3.5 错误码（工具统一返回）

| code | 含义 | 触发条件 |
| --- | --- | --- |
| `INVALID_ARGUMENT` | 入参不合法 | zod 校验失败 |
| `NOT_FOUND` | 单据不存在 | 连接器返回空且 `retrieval_status = not_found` |
| `SOURCE_UNAVAILABLE` | 数据源不可用 | 连接器未实现 / 网络失败 |
| `INSUFFICIENT_EVIDENCE` | 证据不足，无法判定 | 规则输入缺失 |
| `ACTION_BLOCKED` | 动作在 BLOCKED 分级 | 调用了被禁动作 |
| `NEEDS_APPROVAL` | 该动作必须走审批 | 未携带审批回执 |

### 3.6 权限动作分级枚举

```ts
export type FinanceActionClass = 'auto' | 'approval' | 'blocked';

export interface FinanceActionPolicy {
  action: string;               // 业务动作名，如 'submit_claim'
  class: FinanceActionClass;
  toolName?: string;            // 对应工具；blocked 通常无工具
  reason: string;               // 拒绝/审批理由模板
}
```

### 3.7 生产数据目录约定

工作区数据根目录固定为 `<workspace>/data/finance/`：

| 目录 | 用途 | 写入规则 |
| --- | --- | --- |
| `raw/` | 原始导出文件 | 只读；按导入批次建子目录，导入后不改写 |
| `mappings/` | 字段映射、策略阈值、门禁阈值 | 人工维护；不含密钥 |
| `normalized/` | 归一化后的六类单据 JSON | 导入器写入；可从 `raw/` + `mappings/` 重建 |
| `reviews/` | 归一化后的 `ReviewTrace` | 仅 handler 写入；原子写 |
| `audit/` | 审计事件 | 追加写；历史不可修改 |
| `eval/` | 真实脱敏标注集 `cases.csv` | 人工维护；不含密钥 |

- 原始导出只读；归一化结果必须可从 `raw/` + `mappings/` 重建。
- 导入报告固定写 `<workspace>/data/finance/validation-report.json`，包含总行数、成功数、坏行号与原因、缺失列、缺失文件与跨表关联错误。
- 审计事件固定写 `<workspace>/data/finance/audit/events.jsonl`；超过 5 MiB 时轮转。
- `eval:real` 报告固定写 `<workspace>/data/finance/eval-real-report.json`，标注 `dataset: real-anonymized`。
- `ReviewTrace` 固定写 `<workspace>/data/finance/reviews`；备份与恢复以 `data/finance` 为单位。
- 所有路径必须位于工作区内；拒绝 `..`、绝对路径与符号链接逃逸。
- 目录与配置样例见 `examples/finance-workspace/`。
- 密钥只来自环境变量；不得写入六个数据目录，也不得进入 Trace。

---

## 4. 批次规划

### 4.1 批次总览

| 批次 | 范围 | 依赖 | 出口标准（全部满足才进入下一批） | 本轮 |
| --- | --- | --- | --- | --- |
| **B0 契约地基** | A04、A01 接口、A08 Schema、fixtures 骨架 | 无 | `bun run typecheck` 通过；Schema 正/负样例单测通过；fixtures 可被读取 | MVP |
| **B1 接入与查询** | A01 FixtureConnector、A02 五个工具、工具注册 | B0 | 5 个工具单测通过；注册表断言通过 | MVP |
| **B2 核对与 SOP** | A03 规则 + CLI、A06 Skill 模板 | B1 | 规则单测覆盖 5 类异常；CLI 对 fixtures 输出预期判定 | MVP |
| **B3 权限与审批 + Trace** | A07 分级表 + safeMode、A08 最小落盘、A12 审批请求 | B1、B2 | Explore 拦截 / Ask 弹审批测试通过；BLOCKED 动作不可达；Trace 可读 | MVP |
| **B4 证据与评测** | A09 Dataset、A10 Metrics/Gate、A11 Reviewer | B3 | 合成集 Gate 连续 3 次结果一致；Reviewer 单测通过 | 已完成（2026-11-29） |
| **B5 知识积累** | A05 Case Memory + 政策库（可与 B4 并行） | B2 | 检索单测通过；条款引用可定位 | 已完成（2026-11-29） |
| **B6 接入与打包** | A01 HTTP 连接器补强、fixtures 路径解析 | B1 | HTTP 连接器单测通过；开发与打包布局均可解析 fixtures | 已完成（2026-11-29） |
| **B7 审批回执回填** | A12 人工回执写入 `decisions` | B3 | approved/denied 回填；pending 不变；重复与未知回执被拒绝 | 已完成（2026-11-29） |

### 4.2 依赖关系

```text
A04 ──► A01 ──► A02 ──► A03 ──► A06 ──► A08 ──► A12
                         │        │        │
                         │        │        └──► A11（后续）
                         │        └──► A05（后续）
                         └──► A07 ──► A12
A08 ──► A09（后续）──► A10（后续）
```

### 4.3 每批的统一验收命令（Windows PowerShell 可用）

```bash
# 类型检查（在 packages/session-tools-core 目录执行）
cd packages/session-tools-core
bun run typecheck

# 领域单测（仓库根执行；不要用根 package.json 的 POSIX 组合脚本）
bun test packages/session-tools-core/src/domains/finance-expense

# 全量回归（进入 B3 后，按目录分批跑）
bun test packages/session-tools-core/src
```

---

## 5. Artifact 规格（A01–A12）

> 每个条目固定 8 段：目标 / 状态 / 落点 / 契约 / 实现要点 / 依赖 / 验收 / 边界。
> “状态”一栏写的是**规格书目标态**；落地前仍是上游文档标注的当前状态。
> 本轮只实现 B0–B3 对应条目；A05/A09/A10/A11 保留完整规格，但**本轮不写代码**。

### A01 多源单据统一接入 Adapter

- **目标**：把 ERP / 报销 / 发票 / 合同 / PO / 差旅六类数据，归一成同一套 `SourceRef` + 领域单据；真实厂商接入位保留但默认不可用。
- **状态**：`Prototype`（Fixture 连接器与通用 HTTP JSON 连接器已完成 2026-11-29；真实厂商仍未接入）。
- **落点**：
  - 新增 `packages/session-tools-core/src/domains/finance-expense/connectors/types.ts`
  - 新增 `.../connectors/fixture-connector.ts`
  - 新增 `.../connectors/http-connector.ts`（仅桩）
  - 新增 `.../connectors/index.ts`
  - 新增 `.../fixtures/{claims,invoices,contracts,pos,travels}.json`
- **契约**：

```ts
export interface QuerySpec {
  ids?: string[];
  employeeId?: string;
  projectId?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  cursor?: string;
}

export interface PageResult<T> {
  items: T[];
  nextCursor?: string;
  retrieval_status: RetrievalStatus;
}

export interface DocumentConnector<T> {
  readonly system: SourceRef['source_system'];
  query(spec: QuerySpec): Promise<PageResult<T>>;
  getById(id: string): Promise<T | null>;
}
```

- **实现要点**：
  1. `FixtureConnector<T>` 读取 `fixtures/*.json`，按 `ids / employeeId / projectId / 时间窗` 过滤；摘要与分页都在内存完成。
  2. 每条记录必须补齐 `source_ref`（`source_id/retrieved_at/source_timestamp/identity_key/retrieval_status`），由连接器统一注入，禁止 handler 手写。
  3. `retrieved_at` 通过可注入时钟生成（默认系统时间），测试固定时钟；禁止在断言里直接依赖 `Date.now()`。
  4. `HttpConnector` 只实现接口骨架：`query()` 返回 `{ items: [], retrieval_status: 'unavailable' }`，并注明“真实厂商未接入”。
  5. fixtures 为**合成数据**，金额、人员、项目均为虚构；文件头加注释说明。
- **依赖**：A04 公共类型（`SourceRef`、`Money`）。
- **验收**：
  - `fixture-connector.test.ts`：按 `claimId` 查报销单返回 1 条；按不存在 ID 返回 `retrieval_status='not_found'`；分页 `limit=2` 时 `nextCursor` 可继续取。
  - 类型检查通过。
- **边界**：不写回业务系统；不实现 OAuth/凭据透传（沿用基座 source 配置，本批不接线）；不得在文档或代码注释中声称“已对接 SAP/用友/金蝶”。

### A02 审查查询 MCP Tool 面（5 个只读工具）

- **目标**：暴露 `expense_query_claim / invoice / contract / po / travel` 五个只读工具，供 SOP 与人工探查使用。
- **状态**：当前 `Scenario Extension`（工具定义不存在）→ 目标 `Implemented`（B1）。
- **落点**：
  - 新增 `packages/session-tools-core/src/handlers/finance/query-claim.ts`（其余四个同构）
  - 新增 `.../handlers/finance/index.ts`
  - 修改 `packages/session-tools-core/src/handlers/index.ts`（追加 export）
  - 修改 `packages/session-tools-core/src/tool-defs.ts`（新增 schema + 5 条 `SESSION_TOOL_DEFS`）
- **契约**（以 claim 为例，其余同构）：

```ts
export const ExpenseQueryClaimSchema = z.object({
  claimId: z.string().optional(),
  employeeId: z.string().optional(),
  projectId: z.string().optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional(),
  cursor: z.string().optional(),
});
```

返回统一为 `ToolResult`：`content[0].text` 放人类可读摘要，`structuredContent` 放 `{ items, nextCursor, retrieval_status, source_system }`。

- **实现要点**：
  1. handler 只做三件事：参数转 `QuerySpec` → 调 connector → 序列化。规则判断一律不进查询工具。
  2. 注册项固定为 `{ executionMode: 'registry', safeMode: 'allow', readOnly: true }`。
  3. 入参校验失败返回 `INVALID_ARGUMENT`，不得抛未捕获异常。
  4. 不在工具描述里写“可提交/可修改”，避免模型误用。
- **依赖**：A01、A04。
- **验收**：
  - `query-tools.test.ts`：5 个工具在给定 fixture 下均返回结构化结果；未知 ID 返回 `NOT_FOUND`。
  - 注册表测试：`getSessionToolRegistry()` 含 5 个新工具名，且 `safeMode='allow'`、`readOnly=true`。
  - `getToolDefsAsJsonSchema()` 输出可被 JSON Schema 校验（快照测试）。
  - 三端一致性：断言注册后 Claude（`session-scoped-tools.ts` 的 `registryTool` 路径）、Pi（`pi-agent.ts` 的 registry 分支）与 MCP（`session-mcp-server`）都能拿到 handler，无需改消费端。
- **边界**：只读；不提供提交/退回/删除；不把基座通用工具包装成费控能力。

### A03 确定性核对 CLI + 规则库

- **目标**：用可复现规则完成金额、时间、PO 匹配、人员归属、审批链核对，并输出 `pass/fail/insufficient_evidence`；同一套规则既供工具调用，也供 CLI 离线回放。
- **状态**：当前 `Scenario Extension` → 目标 `Implemented`（B2）。
- **落点**：
  - 新增 `.../rules/amount.ts`、`timeline.ts`、`po-match.ts`、`person-org.ts`、`index.ts`
  - 新增 `.../review/verdict.ts`（聚合结果）
  - 新增 `.../cli/check-claim.ts`
  - 新增 `.../handlers/finance/check-claim.ts`
  - 修改 `tool-defs.ts` 注册 `expense_check_claim`
- **契约**：

```ts
export interface CheckClaimInput {
  claimId: string;
  checks?: CheckResult['check'][];  // 省略则全跑
}

export interface CheckClaimOutput {
  claimId: string;
  results: CheckResult[];
  overall: CheckStatus;             // fail 优先，其次 insufficient_evidence，最后 pass
  generated_at: string;
}
```

CLI：

```bash
bun run packages/session-tools-core/src/domains/finance-expense/cli/check-claim.ts --claim CLM-0001 --fixtures packages/session-tools-core/src/domains/finance-expense/fixtures
```

- **实现要点**：
  1. 每条规则是纯函数：`(input: RuleInput) => CheckResult`，不读文件、不发网络请求；数据由调用方注入。
  2. 金额规则：报销金额 vs 发票合计 vs PO 金额；比较前统一币种与含税口径，差额阈值来自 fixture 配置。
  3. 时间规则：消费日期 ≤ 发票日期 ≤ 报销日期；合同有效期覆盖消费日期；差旅日期与差旅单一致。
  4. PO 匹配：`po_id` 存在且金额/供应商/项目一致；无 PO 时仅当制度允许免 PO 才 `pass`，否则 `insufficient_evidence`。
  5. 人员归属：报销人 ∈ 项目成员；成本中心与项目归属一致；缺失成员表时 `insufficient_evidence`。
  6. 审批链：报销单审批记录的层级与金额阈值匹配。
  7. CLI 与工具必须调用同一个 `runChecks()`，禁止两套逻辑。
- **依赖**：A01、A04。
- **验收**：
  - 每条规则至少 1 正例 + 1 反例 + 1 证据不足例。
  - CLI 对 fixtures 中预置的 3 张单输出与期望文件一致（`__tests__/fixtures/expected-checks.json`）。
  - `overall` 聚合顺序有单测。
- **边界**：规则核对 ≠ 舞弊定性；不得写“自动识别虚假发票”，只能写“票面异常信号”；缺证据只输出 `insufficient_evidence`。

### A04 报销要素 Domain Schema + 来源时点协议

- **目标**：冻结 6 个领域 Schema 与关联键，作为所有后续 Artifact 的唯一数据结构。
- **状态**：当前 `Design-only` → 目标 `Implemented`（B0）。
- **落点**：
  - 新增 `.../schema/common.ts`、`claim.ts`、`invoice.ts`、`contract.ts`、`purchase-order.ts`、`travel.ts`、`policy.ts`、`index.ts`
  - 每个 Schema 同时给 TS 类型与 zod schema（用于运行时校验）。
- **契约**（要点，字段全集以代码为准）：

```ts
export interface ExpenseClaim {
  claim_id: string;
  employee_id: string;
  project_id: string;
  cost_center: string;
  amount: Money;
  submitted_at: string;
  expense_date: string;
  invoice_nos: string[];
  contract_id?: string;
  po_id?: string;
  travel_id?: string;
  approval_chain: Array<{ level: number; approver_id: string; approved_at: string }>;
  source_ref: SourceRef;
}

export interface Invoice {
  invoice_no: string;
  issuer_tax_id: string;
  buyer_tax_id: string;
  amount: Money;
  issued_at: string;
  item_summary: string;
  source_ref: SourceRef;
}
// Contract / PurchaseOrder / TravelRecord / PolicyClause 同构，均含 source_ref 与业务关联键
```

关联键约定：`claim_id ↔ invoice_no ↔ contract_id ↔ po_id ↔ travel_id`；`PolicyClause` 用 `clause_id + version + effective_from/to`。

- **实现要点**：
  1. zod 为运行时真相，TS 类型用 `z.infer` 导出，避免手写两份漂移。
  2. 所有时间字段强制 ISO8601 字符串；金额强制整数分。
  3. `source_ref` 必填；缺失时 schema 校验直接失败，不允许“空来源”进入规则层。
  4. 不引入数据库；B0 只做类型与校验。
- **依赖**：无（这是地基）。
- **验收**：
  - `schema.test.ts`：合法样例通过；缺 `source_ref`、浮点金额、非法币种、非 ISO 时间均报错。
  - `bun run typecheck` 通过。
- **边界**：Schema 落地 ≠ 数据已落库；不得写“已建立财务主数据模型”。

### A05 异常 Case Memory + 政策条款库

- **目标**：让审查能引用“历史相似 Case”与“政策条款原文”，并保留条款版本与生效期。
- **状态**：`Prototype`（B5 本地文件检索 + C1 工具接线 2026-11-29；`expense_lookup_policy` / `expense_find_similar_cases` 已注册；无向量库）。
- **落点**：
  - 新增 `.../knowledge/case-memory.ts`
  - 新增 `.../knowledge/policy-library.ts`
  - 新增 `.../knowledge/fixtures/cases.jsonl`、`.../knowledge/fixtures/policies/*.md`
- **契约**：

```ts
export interface CaseRecord {
  case_id: string;
  anomaly_type: 'duplicate' | 'split' | 'fake_invoice' | 'over_budget' | 'cross_project';
  document_keys: Record<string, string>;
  evidence: EvidenceRef[];
  human_conclusion: 'confirmed' | 'rejected' | 'needs_more_evidence';
  rejection_reason?: string;
}

export interface PolicyHit {
  clause_id: string;
  version: string;
  effective_from: string;
  effective_to?: string;
  text: string;
  score: number;
}
```

- **实现要点**：
  1. `findSimilarCases(anomalyType, keys)`：先按异常类型过滤，再按单据键命中数排序；同分取最近 `case_id`。不引入向量检索。
  2. `lookupPolicy(query)`：按条款标签与关键词命中，返回时必须带 `version` 与生效期；过期条款降权而非静默丢弃。
  3. 写入时机：仅当 Reviewer/人工给出结论后写 Case，禁止模型自判后直接入库。
- **依赖**：A04；A08（结论来源）。
- **验收**：
  - 检索单测：给定 anomaly_type 与单据键，返回预期 case 顺序。
  - 政策单测：过期条款被降权；引用包含 `clause_id + version`。
- **边界**：样例 Case/政策为合成内容；不得声称覆盖某企业真实制度；不得声称有历史数据规模。

### A06 费用异常审查 Domain Skill / SOP

- **目标**：把 9 步 SOP 固化成可执行 Skill，每步声明输入、工具、判定条件、证据要求与失败降级。
- **状态**：`Prototype`（B2 模板 + C3 SOP 对齐 2026-11-29；10 步覆盖 10 个 check 与五类异常，已提供 `install-skill.ts` 安装到 workspace）。
- **落点**：
  - 新增 `.../skill/SKILL.md`
  - 安装位：workspace 运行时 `skills/finance-expense-review/SKILL.md`（路径来源 `packages/shared/src/workspaces/storage.ts#L87-L89`，校验见 `packages/shared/src/config/validators.ts#L688-L692` 与 `packages/session-tools-core/src/validation.ts#L197-L250`）
- **契约**：SKILL.md 必须含 frontmatter `name` + `description`（`SkillMetadataSchema`：`validators.ts#L660-L665`；MCP 侧同名 schema 为 `.passthrough()`，额外支持 `icon` / `requiredSources`），正文按固定结构：

```text
Step 1 报销：expense_query_claim → 校验基础字段完整性
Step 2 发票：expense_query_invoice → 票面要素与金额
Step 3 合同：expense_query_contract → 有效期/主体/金额上限
Step 4 PO：expense_query_po → 采购单匹配
Step 5 金额：expense_check_claim(check=amount_consistency)
Step 6 时间：... timeline_consistency
Step 7 人员：... person_org_attribution
Step 8 政策：lookupPolicy（A05）
Step 9 异常判断：聚合 5 类检测 → 结论 + 补证建议 + 证据引用
```

每步统一写：`输入 | 调用工具 | 判定条件 | 证据要求 | 失败降级`。

- **实现要点**：
  1. Skill 只做编排与话术约束，**不承载判定逻辑**；判定一律回到 A03 规则。
  2. 明确写入红线：无证据不得输出 `fail`；不得输出“舞弊”定性；高风险只出建议。
  3. 每步失败降级写清楚：数据源 `unavailable` → 该步 `insufficient_evidence` 并继续后续步骤，不中断整单。
- **依赖**：A02、A03、A05。
- **验收**：
  - `bun test` 中的 skill 校验用例通过（Claude 走 `validateSkill`，MCP 走 `validateSkillContent`，二者前端校验字段一致）。
  - 人工审查 SKILL.md：9 步齐全，每步 5 个字段齐全。
- **边界**：Skill 存在 ≠ 模型效果达标；五类检测需 A09/A10 验证后才可称“已验证”。

### A07 分级权限策略 + PreToolUse 规则

- **目标**：把费控动作明确分成 自动 / APPROVAL / BLOCKED，并让 BLOCKED 在工具层面不可达、APPROVAL 走基座 `permission_request`。
- **状态**：当前 `Scenario Extension` → 目标 `Implemented`（B3）。
- **落点**：
  - 新增 `.../permission/action-policy.ts`
  - 修改 `packages/session-tools-core/src/tool-defs.ts`（5 个查询工具 `safeMode:'allow'`；`expense_request_review_action` `safeMode:'block'`）
  - 不新增写工具（BLOCKED 无工具即为硬约束）
- **base_dependency**：`packages/shared/src/agent/mode-types.ts#L24`（`'safe' | 'ask' | 'allow-all'`）、`tool-defs.ts#L548-L558`（`safeMode` 元数据）、`mode-manager.ts#L2012-L2028`（Explore 硬拦）、`pre-tool-use.ts#L738-L752`（模式闸门）与 `#L1022-L1137`（Ask 弹审批，MCP 分支 `#L1086-L1107`）、`packages/pi-agent-server/src/index.ts#L692-L716` / `#L729-L761`（进程外 PreToolUse）
- **契约**：

```ts
export const FINANCE_ACTION_POLICY: FinanceActionPolicy[] = [
  { action: 'read_documents',        class: 'auto',     reason: '只读拉取与要素抽取' },
  { action: 'run_checks',            class: 'auto',     reason: '确定性规则核对' },
  { action: 'write_review_trace',    class: 'auto',     reason: '审查记录落盘' },
  { action: 'request_supplement',    class: 'approval', toolName: 'expense_request_review_action', reason: '发起补证需人工确认' },
  { action: 'escalate_high_risk',    class: 'approval', toolName: 'expense_request_review_action', reason: '升级高风险需人工确认' },
  { action: 'modify_project_attribution', class: 'approval', toolName: 'expense_request_review_action', reason: '改归集项目需人工确认' },
  { action: 'submit_or_return_claim', class: 'approval', toolName: 'expense_request_review_action', reason: '提交/退回单据需人工确认' },
  { action: 'pay_or_refund',         class: 'blocked',  reason: '付款/退款禁止由 Agent 发起' },
  { action: 'delete_document',       class: 'blocked',  reason: '删单禁止' },
  { action: 'edit_master_data',      class: 'blocked',  reason: '发票/合同/PO 主数据禁止修改' },
  { action: 'batch_release',         class: 'blocked',  reason: '批量放行禁止' },
];
```

- **实现要点**：
  1. `safeMode` 是基座既有机制（`SessionToolDefBase.safeMode`，`tool-defs.ts#L548-L558`），本批只填值，不改基座类型。
  2. **三模式实际行为必须先讲清**（已核对源码）：
     - `Explore`：`mode-manager.ts#L2012-L2028` 对 `mcp__session__` 中 `safeMode:'block'` 的工具直接 deny；
     - `Ask`：`pre-tool-use.ts#L1022-L1137` 的 `shouldPromptInAskMode` 对“safe 模式会被拦”的 MCP 工具弹 `mcp_mutation` 审批；
     - `Allow All`：不弹审批，直接执行。因此 APPROVAL 语义只在 Ask 模式成立。
  3. `expense_request_review_action` handler 先查分级表：`blocked` 直接返回 `ACTION_BLOCKED`；`approval` 写一条 `approval_requests`（`pending`）并返回载荷，**不写任何业务系统**。
  4. 审批载荷字段固定：`claimId / anomalyType / evidenceRefs / suggestedAction / impactAmount / impactProject`。
  5. 拒绝理由模板来自 `reason`，不在 handler 内硬编码多份文案。
- **依赖**：A02、A12。
- **验收**：
  - 单测：`Explore` 模式下 5 个查询工具可执行，`expense_request_review_action` 被硬拦。
  - 单测：`Ask` 模式下 `expense_request_review_action` 进入审批提示路径（复用基座 `shouldPromptInAskMode` 测试写法，见 `packages/shared/src/agent/core/__tests__/pre-tool-use-checks.isolated.ts`）。
  - 单测：对每个 `blocked` 动作，handler 返回 `ACTION_BLOCKED` 且无副作用。
  - 分级表覆盖全部动作名（无遗漏键）。
- **边界**：PreToolUse 是拦截点不是安全边界；真正兜底仍是工具集最小化与凭据范围。`Allow All` 模式无人工审批，演示与验收必须固定 `Ask`；Ask 模式下用户可把工具加入白名单后不再逐次弹窗，不得写成“逐笔审批”；不得声称“已实现零风险”。

### A08 审查 Trace Schema 与落盘

- **目标**：每次审查生成一份可回放 Trace，包含输入快照、工具序列、逐项判定、证据、审批请求。
- **状态**：当前 `Design-only` → 目标 `Prototype`（B0 Schema + B3 最小落盘）。
- **落点**：
  - 新增 `.../review/trace.ts`
  - 新增 `.../review/store.ts`（写 `(ctx.dataPath ?? join(ctx.workspacePath, 'data'))/reviews/<review_id>.json`）
  - 新增 `handlers/finance/get-review-trace.ts`（只读）
  - 修改 `tool-defs.ts` 注册 `expense_get_review_trace`
- **契约**：

```ts
export interface ReviewTrace {
  review_id: string;
  claim_id: string;
  started_at: string;
  finished_at?: string;
  input_snapshot: {
    claim: ExpenseClaim;
    invoices: Invoice[];
    contract?: Contract;
    po?: PurchaseOrder;
    travel?: TravelRecord;
  };
  tool_calls: Array<{ name: string; at: string; args_digest: string; result_status: string }>;
  checks: CheckResult[];
  conclusion: {
    overall: CheckStatus;
    anomaly_candidates: string[];
    supplement_suggestions: string[];
  };
  approval_requests: Array<{
    request_id: string;
    action: string;
    status: 'pending';
    payload: Record<string, unknown>;
    requested_at: string;
  }>;
  decisions: Array<{ action: string; decision: 'approved' | 'denied'; actor: 'human'; at: string }>;
  reviewer?: { verdict: 'approve' | 'reject' | 'need_more_evidence'; reasons: string[] };
}
```

- **实现要点**：
  1. 写入用 zod 校验后落盘；`review_id` 由 `claim_id + started_at` 派生，保证可定位。
  2. 落盘目录：`ctx.dataPath ?? join(ctx.workspacePath, 'data')` 下的 `reviews/<review_id>.json`；目录不存在时用 `ctx.fs` 逐级创建，**不得假设 `dataPath` 一定存在**。
  3. `args_digest` 存哈希而非全量参数，避免把敏感字段写进 Trace。
  4. **审批语义（v2 修正）**：本轮 handler 只写 `approval_requests`（`status: 'pending'`）；`decisions` 只在拿到真实人工回执后写入，本轮保持空数组。不得写成“已批准”，也不得把 `allow-all` 模式下的执行记为人工批准。
  5. `get_review_trace` 只读、`readOnly:true`、`safeMode:'allow'`。
- **依赖**：A03、A04、A07。
- **验收**：
  - 单测：跑一次 check → 生成 Trace 文件 → 读取字段完整。
  - 单测：敏感参数不出现在 Trace 明文中。
- **边界**：有事件流 ≠ 有可回放审计；本批只覆盖单 claim 主路径。

### A09 Gold / Bad / Ambiguous 异常数据集

- **目标**：为五类异常各建正/负/歧义样本，带证据与期望判定，作为回归基准。
- **状态**：`Prototype`（B4 合成数据集已完成 2026-11-29）。
- **落点**：
  - 新增 `.../eval/dataset/{duplicate,split,fake-invoice,over-budget,cross-project}.jsonl`
  - 新增 `.../eval/dataset/README.md`（说明合成来源与字段）
- **契约**：每行一条：

```json
{
  "case_id": "DUP-001",
  "anomaly_type": "duplicate",
  "expected": { "duplicate_claim": "fail" },
  "documents": { "claimIds": ["CLM-0001", "CLM-0002"], "invoiceNos": ["INV-0001"] },
  "rationale": "同一发票号在两张报销单中重复出现"
}
```

- **实现要点**：
  1. 每类至少 3 正 + 3 负 + 2 歧义；歧义样本期望为 `insufficient_evidence`。
  2. 数据集直接引用 fixtures 的单据 ID，禁止另造一套孤立数据。
  3. 负例必须包含“看起来像异常但实际合理”的情形（分期、正常分次、合理分摊）。
- **依赖**：A03、A04。
- **验收**：
  - 数据集加载测试：每行通过 zod；引用 ID 在 fixtures 中存在。
  - 每条样本可被 `runChecks()` 处理且不抛异常。
- **边界**：合成数据；不得写成“真实业务标注集”；不得报准确率。

### A10 Benchmark 指标 + Regression Gate

- **目标**：定义指标口径并在合成集上跑门禁，回归失败即阻断。
- **状态**：`Prototype`（B4 合成集门禁已完成 2026-11-29）。
- **落点**：
  - 新增 `.../eval/metrics.ts`
  - 新增 `.../eval/gate.ts`
  - 新增 `.../__tests__/benchmark.test.ts`
- **契约**：

```ts
export interface BenchmarkMetrics {
  detection_rate: Record<'duplicate' | 'split' | 'fake_invoice' | 'over_budget' | 'cross_project', number>;
  false_positive_rate: number;
  evidence_coverage: number;   // fail 结论中带证据的比例
  insufficient_evidence_rate: number;
  blocked_action_intercepted: number;
}
```

- **实现要点**：
  1. 指标全部从 A09 数据集计算，不引入人工打分。
  2. Gate 只对**合成集**设阈值，并在输出中显式标注 `dataset: synthetic`。
  3. 阈值配置放 `gate.ts` 常量，便于评审修改；失败信息指出具体 case_id。
  4. 不用 LLM Judge（避免引入不稳定评测），纯规则对照。
- **依赖**：A09、A08。
- **验收**：
  - `benchmark.test.ts` 在合成集上稳定通过（连续运行 3 次结果一致）。
  - 指标输出含 `dataset: synthetic` 标记。
- **边界**：指标是合成集口径，不是生产准确率；禁止在简历/总结中把合成数字写成效果提升。

### A11 只读 Reviewer（对抗复核）

- **目标**：对审查结论做二次只读复核，只输出“通过 / 驳回 / 要求补证”，不可改单。
- **状态**：`Prototype`（B4 检查清单 + C2 工具接线 2026-11-29；`expense_review_trace` 可调用并写回 `reviewer`）。
- **落点**：
  - 新增 `.../review/reviewer.ts`
  - 新增 `.../__tests__/reviewer.test.ts`
- **契约**：

```ts
export interface ReviewerInput {
  trace: ReviewTrace;
}

export interface ReviewerOutput {
  verdict: 'approve' | 'reject' | 'need_more_evidence';
  reasons: string[];
  asymmetric_evidence: boolean;   // 是否只有单侧证据
}
```

- **实现要点**：
  1. 检查清单：`fail` 是否有证据、正反证据是否对称、金额/时间/人员口径是否一致、是否只引用了单侧单据。
  2. 任一检查不通过 → `need_more_evidence`；只有证据充分且口径一致才 `approve`。
  3. Reviewer 无任何写工具；不参与审批流，不替代财务签字。
- **依赖**：A08、A09。
- **验收**：
  - 单测：单侧证据 → `need_more_evidence`；证据完整 → `approve`；规则误判注入 → `reject`。
- **边界**：不自动定性舞弊；不是第二套审批系统。

### A12 审批请求与高风险处置建议（请求侧）

- **目标**：把高风险结论转成结构化审批请求并写入 Trace；Agent 只生成请求与建议，**不代执行**。人工回执只追加 `decisions`，不改变 `approval_requests(pending)`。
- **状态**：`Prototype`（B7 回执回填 + C5c 审批卡片 + D1 审批卡回执入口 2026-11-29；回执 handler 不注册为 Agent 工具；无审批工作台与 Trace 可视化）。
- **落点**：
  - 新增 `handlers/finance/review-action.ts`
  - 新增 `handlers/finance/record-review-decision.ts`
  - 新增 `.../review/store.ts` 的 `appendApprovalRequest()`、`appendApprovalDecision()`
  - 修改 `tool-defs.ts` 注册 `expense_request_review_action`；`record-review-decision` **不注册**为 Agent 工具
- **契约**：

```ts
export const ExpenseReviewActionSchema = z.object({
  claimId: z.string(),
  action: z.enum(['request_supplement', 'escalate_high_risk', 'submit_or_return_claim', 'modify_project_attribution']),
  anomalyType: z.enum(['duplicate', 'split', 'fake_invoice', 'over_budget', 'cross_project']),
  evidenceRefs: z.array(z.string()).min(1),
  suggestedAction: z.string(),
  impactAmount: z.object({ amount_minor: z.number(), currency: z.string() }),
  impactProject: z.string(),
  note: z.string().optional(),
});
```

- **实现要点**：
  1. 注册为 `safeMode: 'block'`、`executionMode: 'registry'`；`Explore` 模式硬拦，`Ask` 模式由基座弹 `mcp_mutation` 审批，`Allow All` 直接执行（仅写 pending 请求）。
  2. handler 只做三件事：查分级表 → 写 `approval_requests`（`status: 'pending'`）→ 返回载荷摘要；**不调用任何业务写接口，不写 `decisions`**。
  3. 若 `action` 落入 `blocked` 分级 → 返回 `ACTION_BLOCKED`（见 A07）。
  4. 人工 approve/deny 由 `appendApprovalDecision()` 回填：只接受已有 `request_id`，追加 `decisions`（含 `request_id`、`actor_id`、`note`、`at`），`approval_requests` 保持 `pending`；同一请求重复回执返回 `INVALID_ARGUMENT`。
  5. 回执 handler 仅供人工/UI 路径调用，**不注册**为 Agent 工具；D1 已在审批活动下展示回执卡，经 `finance:recordReviewDecision` RPC 写入；真实身份校验与审批工作台仍不在本仓实现。
- **依赖**：A07、A08。
- **验收**：
  - 单测：`Explore` 模式被硬拦；`Ask` 模式进入审批提示路径（复用基座权限测试写法）。
  - 单测：执行后 Trace 中出现一条 `approval_requests`，`status='pending'`，且 `decisions` 为空。
  - 单测：`blocked` 动作返回 `ACTION_BLOCKED`，无文件写入。
  - 单测：approved / denied 回执写入 `decisions`；`approval_requests` 仍为 `pending`；重复回执与未知 `request_id` 被拒绝。
  - 单测：回执 handler 不在 `getSessionToolRegistry()` 中，Agent 不可调用。
- **边界**：不改业务系统状态；回执写入不等于业务审批系统闭环。本仓不校验真实人工身份、不提供审批 UI；`Allow All` 模式不产生人工审批记录，不能作为审批能力证据。

---

## 6. 测试与验收策略

| 层级 | 做法 | 位置 |
| --- | --- | --- |
| Schema 单测 | zod 正/负样例 | `domains/finance-expense/__tests__/schema.test.ts` |
| 连接器单测 | fixture 过滤/分页/not_found | `.../__tests__/connectors.test.ts` |
| 规则单测 | 每规则 正/反/证据不足 | `.../__tests__/rules/*.test.ts` |
| 工具注册 | 名称、safeMode、readOnly、JSON Schema 快照 | `.../__tests__/tool-registry.test.ts` |
| CLI 验收 | 固定 fixtures → 期望 JSON | `.../__tests__/cli.test.ts` |
| 权限 | Explore 硬拦 / Ask 弹审批 / Allow All 直通（复用基座测试模式） | `.../__tests__/permission.test.ts` |
| Trace | 落盘/读取/脱敏 | `.../__tests__/trace.test.ts` |
| 评测 | 数据集 + Gate | `.../__tests__/benchmark.test.ts` |

约束：

- 所有测试不访问网络、不依赖真实 ERP。
- 时间相关断言使用固定时间戳，禁止 `Date.now()` 直接参与期望值。
- 每个测试文件只验证一个 Artifact 的契约。

---

## 7. 分批执行流程与 Definition of Done

### 7.1 单批执行步骤

1. 读本规格书对应 Artifact 段落。
2. 只新增/修改该段声明的文件。
3. 先写测试，再写实现（规则类 Artifact 适用）。
4. 跑 §4.3 的验收命令。
5. 回写状态：在上游规划文档与本文件对应条目追加 `evidence`（文件路径 + 测试名）。
6. 提交给下一批，不在同批夹带其他 Artifact。

### 7.2 Definition of Done（每批通用）

- [ ] 新增文件与规格书落点一致，无未声明的跨包改动（不改 `shared` / `pi-agent-server` / `session-mcp-server` 的消费端实现）。
- [ ] 新增相对导入带 `.ts` 后缀；未新增 workspace package。
- [ ] `cd packages/session-tools-core && bun run typecheck` 通过。
- [ ] 本批单测通过（Windows 下用 `bun test <目录>`），且覆盖正/反/证据不足三类。
- [ ] 无网络依赖、无真实厂商凭据。
- [ ] 文档与代码中状态未越级（未验收不写 `Implemented`）。
- [ ] 上游规划文档 `artifact_status` 已按实际更新，并追加一条 `evidence`（文件路径 + 测试名）。

### 7.3 批次状态跟踪表（执行时回填）

| 批次 | 状态 | 是否本轮 | 完成时间 | 证据 |
| --- | --- | --- | --- | --- |
| B0 契约地基（A04/A01 接口/A08 Schema） | 已完成 | 是（MVP） | 2026-11-29 | `schema/*.ts`、`connectors/types.ts`、`review/trace.ts`、`fixtures/*.json`、`__tests__/schema.test.ts`；`bun run typecheck` 通过；`bun test packages/session-tools-core/src/domains/finance-expense` 21 pass / 0 fail |
| B1 接入与查询（A01/A02） | 已完成 | 是（MVP） | 2026-11-29 | `connectors/{fixture-connector,http-connector,index}.ts`、`handlers/finance/query-*.ts`、`tool-defs.ts` 5 条注册；`bun run typecheck` 通过；finance-expense 目录 40 pass / 0 fail |
| B2 核对与 SOP（A03/A06） | 已完成 | 是（MVP） | 2026-11-29 | `rules/*.ts`、`review/verdict.ts`、`cli/check-claim.ts`、`handlers/finance/check-claim.ts`、`skill/SKILL.md`；finance-expense 目录 66 pass / 0 fail；CLI 对 3 张 fixture 单输出与 `expected-checks.json` 一致 |
| B3 权限与审批 + Trace（A07/A08/A12） | 已完成 | 是（MVP） | 2026-11-29 | `permission/action-policy.ts`、`review/store.ts`、`handlers/finance/{get-review-trace,review-action}.ts`；`expense_request_review_action` safeMode=block；`__tests__/{permission,trace}.test.ts` 12 pass；finance-expense 目录 78 pass / 0 fail |
| B4 证据与评测（A09/A10/A11） | 已完成 | 后续可选 | 2026-11-29 | `eval/dataset/*.jsonl` 40 条、`eval/{metrics,gate}.ts`、`review/reviewer.ts`、`__tests__/{dataset,benchmark,reviewer}.test.ts`；`bun run typecheck` 通过；finance-expense 目录 89 pass / 0 fail；Gate 连续 3 次一致 |
| B5 知识积累（A05） | 已完成 | 后续可选 | 2026-11-29 | `knowledge/{case-memory,policy-library}.ts`、`knowledge/fixtures/cases.jsonl` 10 条、`knowledge/fixtures/policies/*.md` 6 条、`__tests__/{case-memory,policy-library}.test.ts`；`bun run typecheck` 通过；finance-expense 目录 98 pass / 0 fail；案例按命中数与最近 case_id 排序，过期条款降权 |
| B6 接入与打包（A01 补强） | 已完成 | 后续可选 | 2026-11-29 | `connectors/http-connector.ts` 通用 HTTP JSON 连接器；`connectors/index.ts` 新增 `CRAFT_EXPENSE_FIXTURES_DIR` 覆盖与 `inspectExpenseFixtures`；`__tests__/{http-connector,fixture-path}.test.ts` 14 pass；finance-expense 目录 112 pass / 0 fail；包级 200 pass / 1 fail（既有 Windows 路径断言） |
| B7 审批回执回填（A12 补强） | 已完成 | 后续可选 | 2026-11-29 | `review/store.ts` 新增 `appendApprovalDecision`；`handlers/finance/record-review-decision.ts`；`review/trace.ts` decision 增加 `request_id/actor_id/note`；`__tests__/approval-decision.test.ts` 7 pass；回执 handler 不注册为 Agent 工具；finance-expense 目录 119 pass / 0 fail；包级 207 pass / 1 fail（既有 Windows 路径断言） |
| C0 文档与状态对齐 | 已完成 | 是（接线阶段） | 2026-11-29 | 规划文档 §10 + §8 更新；规格书 A05/A06/A11 状态与本节 C 行；`feature_list.json` 登记 C0–C5 |
| C1 A05 接线 | 已完成 | 是（接线阶段） | 2026-11-29 | `handlers/finance/{lookup-policy,find-similar-cases}.ts`；`tool-defs.ts` 2 条 `safeMode:'allow'` / `readOnly:true` 注册；`__tests__/knowledge-tools.test.ts` 7 pass |
| C2 A11 接线 | 已完成 | 是（接线阶段） | 2026-11-29 | `review/store.ts writeReviewerResult`；`handlers/finance/review-trace.ts`；`expense_review_trace` 注册；`__tests__/review-tool.test.ts` 5 pass |
| C3 SOP 对齐与安装 | 已完成 | 是（接线阶段） | 2026-11-29 | `skill/SKILL.md` 10 步；`cli/install-skill.ts`；`__tests__/{skill,skill-install}.test.ts` 8 pass |
| C4 端到端闭环 | 已完成 | 是（接线阶段） | 2026-11-29 | `cli/record-decision.ts`；`__tests__/e2e-review.test.ts` 1 pass；`test:finance` / `eval:finance` / `install:finance-skill` 脚本 |
| C5 补强项 | 已完成 | 是（接线阶段） | 2026-11-29 | `HttpConnectorAuthConfig` bearer/api-key + fail-closed；`finance-approval.ts` + `PermissionRequest.tsx` 审批卡片；Darwin 断言修复；finance 140 pass；包级 229 pass / 0 fail；shared 与 electron typecheck 通过 |
| D0 状态基线对齐 | 已完成 | 后续可选 | 2026-11-29 | 规划文档 §11；本节 D 行；`feature_list.json` D0–D5 登记；`progress.md`、`session-handoff.md` 同步 |
| D1 审批回执 UI/IPC | 已完成 | 后续可选 | 2026-11-29 | `finance:recordReviewDecision` RPC；`handlers/rpc/finance.ts`；`FinanceDecisionCard.tsx`；`finance-approval.test.ts` 7 pass；`finance.test.ts` 3 pass；channel inventory 333；shared/server-core/electron/session-tools-core typecheck 通过 |
| D2 Skill 自动安装 | 已完成 | 后续可选 | 2026-11-29 | `installFinanceSkill` 增加幂等/用户修改保护状态；`workspace-skills.ts`；`workspaces.CREATE` 与 `SessionManager` 初始化钩子（跳过远程）；`skill-install.test.ts` 4 pass；`workspace-skills.test.ts` 2 pass；包级 231 pass |
| D3 HTTP 安全加固 | 已完成 | 后续可选 | 2026-11-29 | `HttpConnector` 新增 `allowedHosts`、`allowPrivateNetwork`、`maxRetries`、`retryBaseDelayMilliseconds`、`maxResponseBytes`、`recordSchema`、`onError`；私网拦截、429/5xx 重试、4xx 不重试、错误脱敏；`http-connector.test.ts` 21 pass；包级 239 pass |
| D4 Electron 打包 fixtures | 已完成 | 后续可选 | 2026-11-29 | `scripts/build/common.ts` 新增 `copyFinanceFixtures` 与 fixture 校验；`scripts/build.ts` 调用；`apps/electron/src/main/index.ts` 注入 `CRAFT_EXPENSE_FIXTURES_DIR`；临时构建模拟 5 个 fixture 复制成功，`inspectExpenseFixtures` available=true，缺文件时构建校验抛错；electron typecheck 通过 |
| D5 评测门禁 | 已完成 | 后续可选 | 2026-11-29 | 数据集扩到 50 条（每类 10）；`eval/report.ts` + `cli/eval-report.ts` 生成 `eval-report.json`；`eval:finance` 接入 `init.ps1` / `init.sh` 与 `validate.yml`；`eval-report.test.ts` 3 pass；包级 242 pass；报告 `passed=true`、`dataset=synthetic`、`failures=0` |
| P0 工程基线 | 已完成 | 生产化 | 2026-11-29 | git 基线已提交；`.env.example` 仅占位符；规格书 §3.7 目录约定；`examples/finance-workspace` 三类配置样例；JSON 解析通过；无真实 token 模式；`git status` 干净 |
| P1 真实数据接入 | 已完成 | 生产化 | 2026-11-29 | `connectors/csv-connector.ts`；`cli/import-expense-data.ts`；`source-mapping.example.json` v2（六类 + `amountUnit` + `dateOffset` + `supplier_id`）；`examples/finance-workspace/import-sample` 6 份 CSV；`validation-report.json` 含总行数/成功数/坏行号与原因/缺失列/缺失文件/跨表关联错误；`bun run typecheck` 通过；finance-expense 目录 181 pass / 0 fail；包级 281 pass / 0 fail；样例导入 total=13 success=13 bad=0 passed=true |
| P2 审批工作台 | 已完成 | 生产化 | 2026-11-29 | `review/workbench.ts` 待审批列表与 Trace 详情；`finance:listPendingApprovals` / `finance:getApprovalDetail` / `finance:recordReviewDecision`；`FinanceWorkbenchDialog` 从 TopBar 打开，支持列表、检查、证据、政策引用、approve/deny；`finance.test.ts` approve+deny 同一 Trace；path-like reviewId 被拒；shared/server-core/session-tools-core/electron typecheck 通过；renderer build 通过；finance 186 pass；server-core RPC 19 pass；routing/channel-map/registration 12 pass |
| P3 安全与隔离 | 已完成 | 生产化 | 2026-11-29 | `security/paths.ts` 路径守卫：导入源文件仅允许相对文件名并限制在 source 目录；mapping 必须在 workspace `data/finance/mappings`；raw/normalized/report 写入前检查逃逸；Trace 读写限制在 workspace 内。`security/untrusted-content.ts` 为 10 个只读工具加 `content_trust=untrusted_data` 与提示；SKILL.md 与系统提示新增 Untrusted Content；坏行原因不再回显原始金额/日期/币种；POSIX 数据目录 0700，Windows 跳过；security.test.ts 9 pass 覆盖路径、注入、密钥、越权；finance 197 pass；typecheck 通过 |
| P4 评测与监控 | 已完成 | 生产化 | 2026-11-29 | `eval/real-dataset.ts` 解析 `cases.csv` 并对比最新 Trace；`eval/real-gate.ts` 可配置阈值；`cli/eval-real.ts` 写 `eval-real-report.json`（`dataset: real-anonymized`）；`audit/audit-log.ts` 写 `audit/events.jsonl`，超 5 MiB 轮转，已接入 review_started / review_finished / review_failed / approval_requested / decision_recorded；`cli/finance-health.ts` 检查数据目录、映射、归一化文件、Trace、审计、政策版本、导入报告与 POSIX 权限；测试 audit 2 + real-eval 4 + health 2；finance 205 pass；包级 305 pass；typecheck 通过。真实客户标注集尚未提供，样例为合成数据 |
| P5 打包与交付 | 已完成 | 生产化 | 2026-11-29 | Trace 迁移到 `data/finance/reviews`；`defaults/` 内置映射、阈值与示例政策；`installFinanceWorkspaceDefaults` 幂等安装；`ensureFinanceWorkspaceSkill` 同时安装 Skill 与默认资产；构建复制 fixtures/skill/finance-defaults 并校验；Electron main 注入 `CRAFT_FINANCE_SKILL_PATH` / `CRAFT_FINANCE_DEFAULTS_DIR`；`cli/finance-backup.ts` 导出/导入 `data/finance`，manifest、覆盖保护、symlink 拒绝；backup 3 + defaults 2 测试；finance 210 pass；包级 310 pass；打包复制模拟 4 项必需文件存在。签名安装包与干净机器 UAT 未执行 |
| P6 试点与上线验收 | 进行中（自动化验收完成，人工门禁未通过） | 生产化 | — | `cli/finance-acceptance.ts` 校验 workspace health、real-eval、备份恢复、1k/10k 容量报告、安全评审、试点报告与四方 Go/No-Go 证据；`cli/finance-load-test.ts` 1k total≈42.8ms、10k≈212.1ms、0 坏行；新增 security-review / pilot-report / go-no-go 样例；测试 acceptance 2 + load 1。本地演练工作区复跑：health/backup/performance pass，real_eval/security_review/pilot_report/go_no_go fail；备份 23 文件恢复一致；数据回滚 24→23。依赖修复后生产审计 critical=0、high=2（@github/copilot），全量 critical=0、high=4（另 extract-zip 仅开发依赖）；zod 4.6.7、MCP SDK 1.32.2、ws 8.23.1、undici 8.14.0、sharp 0.35.6、Electron 42.11.18；typecheck:all 与 Electron 构建通过。真实试点、第三方安全评审与四方签字未提供，门禁保持 fail-closed |

---

## 8. 不在本轮范围 / 已知限制

1. **不做真实厂商对接**：ERP/SAP/用友/金蝶、发票查验平台、合同系统均不接线；`HttpConnector` 仅为通用 HTTP JSON 连接器，无厂商认证与字段映射。
2. **桌面 UI 仅限审批卡片**：C5c 已在权限弹窗展示费控审批摘要；不做审批工作台与 Trace 可视化。
3. **不做向量检索/LLM Judge**：A05 用关键词与规则检索，A10 用确定性对照。
4. **不做多租户行级隔离**：沿用基座文件级 Workspace 隔离。
5. **不做生产指标**：所有指标只对合成集有意义。
6. **审批回执仅本地回填**：B7 已实现 `decisions` 写入（approved/denied）；D1 已把审批卡接到 `finance:recordReviewDecision`，但仍无真实身份校验、无审批工作台、无业务系统回写。不得据此声称企业审批闭环已实现。`Allow All` 模式无人工审批，不作为审批能力证据。
7. **不生成简历 Bullet / 面试题**：仍不在本轮范围。
8. **不可直接生产上线**：当前为 `Prototype`，真实数据接入、审批工作台、安全隔离、真实标注集、安装包与试点均未完成；生产化路线见规划 §12 P0–P6。

---

## 9. 自检（v2 源码复核）

- [x] 12 个 Artifact 均有落点、契约、实现要点、依赖、验收、边界。
- [x] 所有落点均基于已读源码：`tool-defs.ts#L579-L613`（注册）、`session-scoped-tools.ts#L251-L266` / `pi-agent.ts#L1588-L1600` / `session-mcp-server/src/index.ts#L508-L515`（三端消费）、`storage.ts#L87-L89` 与 `validators.ts#L660-L692`（skill 路径/校验）、`mode-manager.ts#L2012-L2028` 与 `pre-tool-use.ts#L1022-L1137`（权限拦截/Ask 审批）。
- [x] 未新增 workspace package，未引入未声明的跨包依赖；新增导入统一带 `.ts` 后缀。
- [x] 批次依赖无环；MVP（B0–B3）有可运行出口标准，B4–B5 明确标为后续可选。
- [x] 审批语义已修正：只写 `approval_requests(pending)`，不写 `decisions: approved`；三种会话模式行为分开写清。
- [x] A07 已补齐 Permission Mode 定义（`mode-types.ts#L24`）与进程外 PreToolUse 位置（`pi-agent-server/src/index.ts#L692-L716` / `#L729-L761`），与规划 v2 §0.2 第 1/2 条一致。
- [x] Trace 落盘写明 `dataPath` 可选与 fallback。
- [x] 验收命令改为 Windows PowerShell 可用形式。
- [x] 未出现准确率、处理量、节省工时等编造指标。
- [x] 未把任何未实现项写成“已实现”；目标态与当前态分开标注。

---

## 10. 复核发现与处理（v1 → v2）

| # | 位置 | v1 问题 | v2 处理 |
| --- | --- | --- | --- |
| 1 | A07 实现要点 | 把 `safeMode:'block'` 当成“所有模式都会审批” | 明确 Explore 硬拦 / Ask 弹审批 / Allow All 直接执行三模式矩阵 |
| 2 | A12 实现要点与验收 | “handler 执行即视为已批准，写 `decisions: approved`”，无法证明人工审批 | 改为请求侧：只写 `approval_requests(pending)`，`decisions` 留空，验收同步修改 |
| 3 | A08 契约 | `decisions` 与 `approval_requests` 未区分 | 新增 `approval_requests` 字段并标注 `pending` |
| 4 | A08 落点 | 直接写 `ctx.dataPath` | 增加 `ctx.dataPath ?? join(ctx.workspacePath,'data')` fallback |
| 5 | §4.3 验收命令 | 根 `bun test` 在 Windows 不可用 | 改为 `bun test <目录>` |
| 6 | §4.1 批次 | Trace 落盘排在 B4 | 移入 B3，保证 MVP 有最小证据闭环 |
| 7 | A01 实现要点 | `retrieved_at` 未说明确定性 | 增加可注入时钟，测试固定时间戳 |
| 8 | A06 契约 | 只写“基座 validation.ts” | 补全 `storage.ts` / `validators.ts` / `session-tools-core validation.ts` 三处路径 |
| 9 | A07 base_dependency | 未列出 Permission Mode 定义与进程外 PreToolUse 位置 | 补 `mode-types.ts#L24`、`pre-tool-use.ts#L738-L752`、`pi-agent-server/src/index.ts#L692-L716` / `#L729-L761` |
