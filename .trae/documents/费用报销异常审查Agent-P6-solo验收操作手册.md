# P6 solo 验收操作手册

适用对象：单人维护者。
目标：完成 solo 档 6 项验收，`production_ready` 保持 `false`。
不适用：企业上线。production 档需第三方评审与四方签字，见文末附录 D。

---

## 0. 开工前须知

| 项 | 值 |
|---|---|
| 仓库路径 | `d:\ai_agent_project\craft-agents-oss-main` |
| 试点工作区 | `d:\ai_agent_project\finance-pilot-workspace` |
| 证据目录 | `d:\ai_agent_project\finance-pilot-evidence` |
| 验收命令 | `bun run acceptance:finance -- --workspace <工作区> --profile solo` |
| 通过标准 | `passed=true`，6 项检查全 `pass`，`production_ready=false` |

三条硬规则：

1. 没执行的动作，不写 `pass`。
2. solo 档报告不得写成生产可用。
3. 每步失败先修，不跳步。

全程约分三段：准备（步骤 1–2）、执行（步骤 3–6）、收口（步骤 7–10）。

---

## 1. 确认当前状态

打开 PowerShell，设置变量：

```powershell
$Repo = "d:\ai_agent_project\craft-agents-oss-main"
$Workspace = "d:\ai_agent_project\finance-pilot-workspace"
$Evidence = "d:\ai_agent_project\finance-pilot-evidence"
```

依次执行并核对输出。

### 1.1 工作区健康

```powershell
cd "$Repo\packages\session-tools-core"
bun run health:finance -- --workspace "$Workspace"
```

预期：`healthy: true`。允许出现 `warn`。出现 `fail` 先修。

### 1.2 容量报告

```powershell
bun run load:finance -- --workspace "$Workspace" --sizes "1000,10000"
```

预期：`passed: true`，`sizes` 含 1000 与 10000，坏行 0。
注意：PowerShell 里 `1000,10000` 必须加引号。

### 1.3 安全自评

```powershell
Set-Location "$Repo"
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$env:BUN_CONFIG_REGISTRY = "https://registry.npmjs.org"
bun audit --production --json > "$Evidence\audit-$stamp.json"
$audit = Get-Content "$Evidence\audit-$stamp.json" -Raw | ConvertFrom-Json
$critical = 0; $high = 0
foreach ($p in $audit.PSObject.Properties) {
  foreach ($a in $p.Value) {
    if ($a.severity -eq 'critical') { $critical++ }
    if ($a.severity -eq 'high') { $high++ }
  }
}
Write-Output "critical=$critical high=$high"
```

预期：`critical=0`。`high` 可能大于 0，记录即可。

```powershell
cd "$Repo\packages\session-tools-core"
bun test src/domains/finance-expense/__tests__/security.test.ts
```

预期：9 pass / 0 fail。

`security-self-assessment.json` 已按以上真实结果生成。若数字变化，更新该文件。

### 1.4 当前验收

```powershell
bun run acceptance:finance -- --workspace "$Workspace" --profile solo
```

预期：4 项 pass，`uat_report` 与 `release_checklist` fail。这是本手册的起点。

---

## 2. 构建并安装

### 2.1 选择路径

| 路径 | 适用 | 说明 |
|---|---|---|
| A 完整构建 | 推荐 | 生成含 SDK、Bun、uv 的安装包 |
| B 源码运行 | 仅排障 | 不算安装，`install` 步骤不得记 pass |

### 2.2 路径 A：完整构建

先关闭正在运行的 Craft Agents 与 Electron。构建脚本会结束 node、electron 进程。

```powershell
cd "$Repo"
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"
bun run build
```

预期结尾出现：

```text
=== Build Complete ===
Installer: ...\apps\electron\release\Craft-Agents-x64.exe
```

检查产物：

```powershell
Get-Item "$Repo\apps\electron\release\Craft-Agents-x64.exe" | Select-Object FullName, Length
```

### 2.3 安装

1. 双击 `Craft-Agents-x64.exe`。
2. 安装包未签名，SmartScreen 会拦截。选择“更多信息” → “仍要运行”。
3. 安装完成后启动 Craft Agents。

### 2.4 路径 B：源码运行（仅排障）

```powershell
cd "$Repo"
bun run electron:dev
```

使用路径 B 时，`uat-report.json` 的 `install` 步骤只能写 `skipped`。
`solo` 档要求 `install` 为 `pass`，因此路径 B 不能通过验收。

---

## 3. 导入数据

```powershell
cd "$Repo\packages\session-tools-core"
bun run import:finance -- `
  --source "$Repo\examples\finance-workspace\import-sample" `
  --workspace "$Workspace" `
  --mapping "$Workspace\data\finance\mappings\source-mapping.json"
```

预期：

```text
total=13 success=13 bad=0 missingFiles=0 crossReferenceErrors=0 passed=true
```

注意：`--mapping` 必须指向工作区内的 `data\finance\mappings`。指向仓库 examples 会被路径守卫拒绝。

---

## 4. GUI 审查与回执

### 4.1 前置条件

- 应用已启动。
- 已配置至少一个 LLM 连接并能正常对话。
- 工作区 `finance-pilot-workspace` 已在应用中打开。

### 4.2 添加工作区

1. 在应用中选择“Add workspace”或新建工作区。
2. 路径填 `d:\ai_agent_project\finance-pilot-workspace`。
3. 保存后确认 `skills\finance-expense-review\SKILL.md` 存在。应用会自动安装。
4. 在该工作区新建一个会话。

### 4.3 发起审查

在会话中发送：

```text
请审查报销单 CLM-1001。
先用 expense_lookup_policy 查询适用政策，再用 expense_check_claim 生成审查。
如发现异常，用 expense_request_review_action 发起审批请求。
```

预期：

- 工具返回 `review_id`。
- 产生 `data\finance\reviews\<review_id>.json`。
- 如发起审批，Trace 内 `approval_requests` 有一条 `pending`。

### 4.4 打开审批工作台

1. 点击顶栏 “Finance review” 按钮。
2. 左侧出现待审批列表。
3. 右侧显示检查证据、政策引用、回执历史。

### 4.5 记录回执

1. 选择 `approved` 或 `denied`。
2. 复核人填你的姓名或工号。
3. 可填备注。
4. 提交。

预期：

- `decisions` 追加一条记录。
- `approval_requests` 仍为 `pending`。
- 待审批列表不再显示该请求。

核对 Trace：

```powershell
Get-ChildItem "$Workspace\data\finance\reviews" | Select-Object Name, LastWriteTime
```

### 4.6 无 LLM 连接时

本步骤无法完成。先配置连接，再回到 4.3。
不得手工伪造 Trace。

---

## 5. 备份恢复演练

```powershell
cd "$Repo\packages\session-tools-core"
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = "$Evidence\backup-$stamp"
bun run backup:finance -- export --workspace "$Workspace" --path "$backup"
```

预期：输出 `file_count`。记下数字。

恢复到独立目录：

```powershell
$restore = "$Evidence\restore-$stamp"
New-Item -ItemType Directory -Force $restore | Out-Null
bun run backup:finance -- import --workspace $restore --path "$backup"
```

预期：`file_count` 与导出数字一致。

恢复后健康检查：

```powershell
bun run health:finance -- --workspace $restore
```

预期：`healthy: true`。

---

## 6. 回滚演练

### 6.1 数据回滚

1. 在 `$Workspace\data\finance` 写入一个标记文件：

```powershell
Set-Content -Path "$Workspace\data\finance\rollback-marker.txt" -Value "drill"
```

2. 用备份覆盖恢复：

```powershell
bun run backup:finance -- import --workspace "$Workspace" --path "$backup" --overwrite
```

3. 验证标记文件消失：

```powershell
Test-Path "$Workspace\data\finance\rollback-marker.txt"
```

预期：`False`。

### 6.2 应用版本回滚（可选）

有上一版安装包时：卸载当前版本，安装旧版，确认可启动。

无旧版时：在 UAT 报告里写 `app_version_rollback: skipped`，不写 pass。

---

## 7. 填写 uat-report.json

复制模板：

```powershell
Copy-Item "$Repo\examples\finance-workspace\data\finance\uat-report.example.json" `
  "$Workspace\data\finance\uat-report.json"
```

用编辑器按实际结果修改。字段规则：

| 字段 | 类型 | 通过条件 |
|---|---|---|
| `executed_at` | ISO 时间 | 必填 |
| `executed_by` | 字符串 | 非空 |
| `platform` | 字符串 | 非空，如 `Windows 11 x64` |
| `gui_uat_executed` | 布尔 | 实际用过 GUI 才写 `true` |
| `steps` | 数组 | 见下 |

`steps` 必须包含五项，且 `status` 均为 `pass`：

| name | 含义 | 证据建议 |
|---|---|---|
| `install` | 安装并启动 | 安装完成截图 |
| `import_csv` | CSV 导入 | 导入报告 bad=0 |
| `run_review` | 生成审查 Trace | `review_id` |
| `record_decision` | 审批回执 | Trace `decisions` 截图 |
| `backup_restore` | 备份恢复 | 文件数一致 |

未执行的项写实际值，不写 `pass`。

---

## 8. 填写 release-checklist.json

复制模板：

```powershell
Copy-Item "$Repo\examples\finance-workspace\data\finance\release-checklist.example.json" `
  "$Workspace\data\finance\release-checklist.json"
```

四项逐条确认：

| 检查项 | 判定方法 |
|---|---|
| `claims_reviewed` | 通读 README 与文档，无“生产可用”“已上线”表述 |
| `rollback_drill` | 步骤 6 已完成，标记文件被清除 |
| `no_production_claim` | 验收报告 `production_ready=false` 且带免责声明 |
| `version_tagged` | 执行版本打标命令 |

版本打标：

```powershell
cd "$Repo"
git tag -a p6-solo-1 -m "P6 solo acceptance"
git tag --list "p6-solo-*"
```

最后填 `signed_by` 与 `signed_at`，签你的姓名与当前时间。

---

## 9. 运行最终验收

```powershell
cd "$Repo\packages\session-tools-core"
bun run acceptance:finance -- --workspace "$Workspace" --profile solo
```

预期输出摘要：

```json
{
  "profile": "solo",
  "production_ready": false,
  "passed": true,
  "blockers": [],
  "disclaimer": "solo acceptance tier; this is not a production sign-off and must not be reported as production ready"
}
```

6 项检查：

1. `workspace_health` pass
2. `backup_restore` pass
3. `performance` pass
4. `security_self_assessment` pass
5. `uat_report` pass
6. `release_checklist` pass

保存报告：

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Copy-Item "$Workspace\data\finance\pilot-acceptance-report.json" `
  "$Evidence\pilot-acceptance-report-solo-$stamp.json"
```

同时确认生产档仍被阻断：

```powershell
bun run acceptance:finance -- --workspace "$Workspace" --profile production
```

预期：`passed=false`，`production_ready=false`。这是正确行为。

---

## 10. 回写状态

验收通过后，按顺序更新四个文件。

### 10.1 feature_list.json

推荐拆成两条，避免把 solo 与生产混为一谈：

```json
{
  "id": "P6",
  "status": "done",
  "evidence": "solo profile 6/6 pass; acceptance report saved"
},
{
  "id": "P6-production",
  "status": "not-started",
  "description": "企业上线档：真实脱敏标注集、第三方安全评审零高危、至少 10 人试点、四方签字",
  "dependencies": ["P6"]
}
```

只有 `acceptance --profile solo` 实际通过，才允许把 P6 写成 `done`。

### 10.2 progress.md

- Last Updated 改为当天日期。
- What's Done 追加 solo 验收通过记录。
- What's Next 改为 production 档准备事项。
- Evidence of Completion 追加验收报告路径与 6 项 pass。

### 10.3 session-handoff.md

- Current status 改为 P6 solo 完成，production 未开始。
- 证据表追加最终验收命令与结果。
- Recommended Next Step 指向 production 档。

### 10.4 规格书 §7.3

P6 行状态改为“已完成（solo 档）；production 档未开始”，并写证据摘要。

### 10.5 提交

```powershell
cd "$Repo"
git add -A
git commit -m "chore(finance): record P6 solo acceptance"
```

---

## 11. 故障排查

| 现象 | 原因 | 处理 |
|---|---|---|
| `bun audit` 退出码 1 | 存在漏洞 | 正常；看 JSON 里的 critical 与 high |
| `bun audit` 404 | 镜像源不支持审计接口 | 设置 `BUN_CONFIG_REGISTRY=https://registry.npmjs.org` |
| 安装包被 SmartScreen 拦截 | 未签名 | 更多信息 → 仍要运行 |
| 安装后缺少 SDK 或 Bun | 只跑了 `electron-builder`，未跑完整构建 | 回到步骤 2.2 |
| `mapping file escapes the allowed directory` | 映射不在工作区 | 改指向 `$Workspace\data\finance\mappings\...` |
| 容量测试只跑了一个规模 | 逗号被 PowerShell 拆分 | `--sizes "1000,10000"` 加引号 |
| 工作台无待审批 | 没有 `pending` 审批请求 | 先执行 4.3 |
| `record-decision` 报未知请求 | `request_id` 不存在或已回执 | 从 Trace 复制正确 `request_id` |
| 备份导入报覆盖错误 | 目标工作区已有数据 | 加 `--overwrite`，或换空目录 |
| 构建中途文件被占用 | node 或 electron 未退出 | 关闭应用后重试 |
| 应用无法加载工作区 | 路径或权限问题 | 确认路径存在且可读写 |

---

## 附录 A：证据字段速查

### A.1 security-self-assessment.json

| 字段 | 通过条件 |
|---|---|
| `reviewer` | 非空 |
| `critical_count` | 等于 0 |
| `path_escape_passed` | true |
| `prompt_injection_passed` | true |
| `secret_leak_passed` | true |
| `privilege_passed` | true |
| `tools[].name` | 至少包含 `dependency_audit` 与 `security_tests` |

### A.2 uat-report.json

| 字段 | 通过条件 |
|---|---|
| `executed_by` | 非空 |
| `platform` | 非空 |
| `gui_uat_executed` | true |
| `steps` | 五项必需步骤均为 pass |

### A.3 release-checklist.json

| 字段 | 通过条件 |
|---|---|
| `signed_by` | 非空 |
| `signed_at` | 非空 |
| `checks.claims_reviewed` | true |
| `checks.rollback_drill` | true |
| `checks.no_production_claim` | true |
| `checks.version_tagged` | true |

---

## 附录 B：归档清单

存入 `d:\ai_agent_project\finance-pilot-evidence`：

- 安装完成截图。
- 导入报告 `validation-report.json`。
- 审查 Trace 的 `review_id` 与截图。
- 审批回执截图。
- 备份 `manifest.json`。
- 恢复后健康检查输出。
- 回滚演练记录。
- `pilot-acceptance-report.json`。
- 依赖审计 JSON。
- 安全测试输出。

---

## 附录 C：常见问题

**问：solo 通过了，能不能说生产可用？**
不能。`production_ready` 固定 `false`。

**问：为什么 production 档还能跑？**
保留给真实部署。它读取另一组证据文件，与 solo 档互不替代。

**问：high 漏洞为什么允许存在？**
solo 档只阻断 critical。high 记录在案，production 档要求第三方评审零高危。

**问：能否不装应用，直接跑 CLI 完成 UAT？**
不能。`gui_uat_executed` 要求真实 GUI 操作。

---

## 附录 D：production 档留档

企业上线时需要的材料：

1. 真实脱敏标注集 `data\finance\eval\cases.csv`。
2. 第三方安全评审 `security-review.json`，高危为 0。
3. 至少 10 人试点报告 `pilot-report.json`。
4. 四方签字 `go-no-go.json`。
5. 签名安装包与干净机器 UAT。
6. 应用版本回滚演练。

在 P6-production 条目完成前，不得宣称生产可用。
