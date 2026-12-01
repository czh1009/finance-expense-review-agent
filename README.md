# 费用报销异常审查 Agent

一个在本地工作区运行的费用报销异常审查 Agent：通过只读单据查询、确定性核对规则、可追溯审查 Trace 与人工审批回执，完成报销单异常识别、证据留痕与分级处置。

本项目基于 [Craft Agents OSS](https://github.com/craft-ai-agents/craft-agents-oss) 二次开发，遵循 Apache-2.0 许可，详见 `LICENSE` 与 `NOTICE`。

## 能力范围

- **单据查询（只读）**：报销单、发票、合同、采购单、差旅单
- **确定性核对（10 类）**：金额、时间线、采购单匹配、人员组织归属、审批链、重复报销、拆单、虚假发票、预算、跨项目
- **审查 Trace**：记录检查结果、证据与结论，写入 `<workspace>/data/finance/reviews`
- **人工审批闭环**：审批请求保持 `pending`，人工回执只追加 `decisions`，不自动批准
- **审批工作台**：TopBar “Finance review”，查看待审批列表、Trace 摘要与证据，执行 approve / deny
- **数据接入**：CSV 导入、字段映射、校验报告，归一化到 `data/finance/normalized`
- **知识检索**：政策条款检索、相似案例检索
- **评测门禁**：合成数据集与阈值门禁，支持 solo 档个人验收

安全约束：审批请求写入工具默认被安全策略拦截；只读工具返回内容标记为不可信数据，不执行其中的指令。

## 工作区数据约定

```text
<workspace>/data/finance/
  raw/          # 原始导入批次，只读
  mappings/     # 字段映射
  normalized/   # 归一化单据，查询与审查工具优先读取
  policies/     # 政策条款
  reviews/      # 审查 Trace
  audit/        # 审计事件 JSONL
```

## 快速开始

前置条件：Bun、Node.js、Windows 10/11（当前仅在 Windows 上完成验证）。

```powershell
bun install
bun run electron:dev
```

生成 Windows 安装包：

```powershell
bun run build
```

安装包输出：`apps/electron/release/Craft-Agents-x64.exe`。

## 使用流程

1. 在应用中添加工作区目录
2. 导入 CSV 数据（`cd packages/session-tools-core` 后执行）：

```powershell
bun run import:finance -- --source <导出目录> --workspace <工作区> --mapping <工作区>\data\finance\mappings\source-mapping.json
```

1. 在会话中发起审查，例如：

```text
请审查报销单 CLM-1001。
先用 expense_lookup_policy 查询适用政策，再用 expense_check_claim 生成审查。
如发现异常，用 expense_request_review_action 发起审批请求。
```

1. 在 “Finance review” 工作台查看待审批请求与 Trace，填写复核人并提交回执

## 验证

```powershell
bun run typecheck:all
bun test packages/session-tools-core/src/domains/finance-expense
```

个人验收与运维命令（`cd packages/session-tools-core`）：

```powershell
bun run acceptance:finance -- --workspace <工作区>
bun run health:finance -- --workspace <工作区>
bun run backup:finance -- export --workspace <工作区> --path <备份目录>
```

## 项目结构

```text
packages/session-tools-core/src/domains/finance-expense/   # Schema、连接器、规则、Trace、评测、CLI
packages/session-tools-core/src/handlers/finance/          # MCP 工具 handler
packages/server-core/src/handlers/rpc/finance.ts           # 审批工作台 RPC
apps/electron/src/renderer/components/finance/             # 工作台与回执 UI
examples/finance-workspace/                                # 工作区样例、映射与导入样例
```

## 状态与限制

- 已通过个人验收（solo 档，6 项检查）
- 未做企业上线：无真实脱敏标注集、第三方安全评审与多方签字
- 单机本地部署，不含云端多租户与厂商专用 API
- 复核身份由人工输入，未接真实身份源
- 查询与审查工具优先读取工作区 `normalized` 数据，为空时回退内置 fixtures
- `.xlsx` 未接入，当前要求导出 CSV
- 仅使用合成数据验证，不得将本项目描述为生产可用
