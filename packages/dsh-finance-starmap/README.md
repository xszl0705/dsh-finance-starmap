# dsh-finance-starmap · 金融星图模式（v0.7.0）

DeepSeek Harness（DSH）原生综合插件，将原「学术经金研究 v0.4」收口升级为单一稳定入口 **「金融星图模式」**，并内置原生交互式 **「星图」** 可视化面板。

## 核心架构

- **稳定身份（版本覆盖，不再并行）**
  - 原生 Preset ID：`finance-research-academic`
  - 下拉展示名：**`金融星图模式`**（版本号仅写在 `package.json` 与 `description`）
  - Loader 行：`preset-finance-research-academic` + `finance-starmap-panel`
  - 原生 UI 入口：左侧栏全局面板 `sidebar.panellist`（`id: finance-starmap` / `order: 50` / 标签 **`星图`**）+ 主视图 `main`（`key: finance-starmap`），不占用会话顶栏 `conversation.view` 与 `shell.overlay`，与 `dsh-rp-mode`「🎴 卡库」零重叠。
- **单一数据源与三元组同源校验**
  - 目录：`knowledge/roadmap-catalog.json`（WAVE-03 **v1.2**：14 星系、237 命题 = 200 原始 + 37 派生、30 已成卡 / 7 展开中 / 200 未领取、12 分岔闸门含 Q01/Q03/Q05 比较包、4 推进路线、38 主实验含 E23-A..H、14 研究轴）。
  - 宿主路由、事务存储、`finance_roadmap` 工具与前端星图面板严格校验 `{ version, sourceSha256, catalogSha256 }` 三元组，失配即拒绝渲染并报告字段差异。
- **交互式星图面板（双视图，`plugins/roadmap/client/index.js`）**
  - **双视图切换（Wave 3）**：`✦ 分析星图（v2 主/分星系）` 与 `◈ 命题宇宙（G01–G14）` 两个宇宙模式共用一个面板。分析视图以双环画布呈现 5 主星系 + 6 专业分星系 + 16 三层星座 + 34 星点 + 39 条 8 类相关性边（T1 观测 / T2 推演 / T3 裁决三色），支持场景点亮（输入 route/intent/symbol/signals 后按 Tier 1→2→3 高亮）与双星对撞（选两颗星点看直接边与二跳桥接）；图例 8 类图标横排不撑爆宽度，浮卡固定在右下角、不遮挡星系标签。窄屏（≤834px）与宽屏（1414px）均实测无裁切。
  - **三条只读分析路由（Wave 3）**：`GET /api/finance-starmap/v1/analysis/topology`、`GET /api/finance-starmap/v1/analysis/activate?route=&intent=&symbol=&signals=&depth=`、`GET /api/finance-starmap/v1/analysis/collide?from=STAR-A&to=STAR-B`。三条路由与 `finance_roadmap` 的 `topology` / `activate` / `collide` 同源同实现，纯只读、不写库、不动命题状态；未知星点返回 `not-found`，非法参数返回结构化错误码。面板本身不直连网络，只读本机路由。
  - **全景星座星图**：支持缩放、拖拽、点击星系聚焦，悬停/点选星点实时点亮跨星系关联星座连线与 HUD 提示；外环呈现 37 条派生命题脉冲星。
  - **14 星系轨道卡**：暗空轨道矩阵，显示匹配/总数与五态光晕，点击星系直达列表。
  - **列表 / 派生 / 路线·闸门·实验·研究轴**：支持全角兼容（如 `Ｐ－Ｘ－１８`）检索、五态筛选、路线阶段跳转、闸门与实验详情查验。
  - **命题详情抽屉与五态流转**：按合法状态边推进（`unclaimed → developing → carded / feedback / rejected`），强制校验理由与卡号/结果标识，单次原子提交写入审计账本（`who / when / why`）并实时同步给 `finance_roadmap` 工具。
  - **宿主持久化研究队列**：按操作者隔离，支持上移/下移/移除与整队「导出 DSH 摘要」（支持一键复制或直接填入对话输入框），不向 `localStorage` 写队列或状态。
- **11 个金融研究工具 + 15 个随包技能**
  - 完整保留 `finance_audit`、`finance_company`（中矿资源 002738 公开披露选集）、`finance_demo`、`finance_library`、`finance_macro`、`finance_portfolio`、`finance_quant`、`finance_report`、`finance_roadmap`、`finance_stock`、`finance_valuation` 及 `skill` 白名单。
- **v0.7 星图驱动编排（`orchestration: "starmap-v2"`）**
  - 分析星图 `knowledge/analysis-starmap.json`：5 主星系（MG1–MG5）+ 6 专业分星系（SG1–SG6）+ 16 三层星座 + 34 星点 + 39 条 8 类相关性边，带 `toolTiers` 工具分层。
  - `finance_roadmap` 新增 `topology` / `activate` / `collide` / `tools` 四个动作（原 `overview` / `search` / `get` / `gate` / `experiment` 契约不变）：先 `activate` 定锚点亮星系与 Tier 1→2→3 执行顺序，推演中用 `collide` 强制对撞两颗星点。
  - `runResearch` 增量返回 `starmapTrace`（模块结果映射为星点状态 → 相关性边协作评估 → 冲突账本 / 证伪记录 / 不可判定清单 / 主星系覆盖率）；未传 trace 时报告输出逐字节不变。
  - `renderReport` 在 `starmapTrace` 存在时追加「星图覆盖与留白」「星际冲突与证伪挑战」「不可判定与补证清单」三节。
- **18 个经审定的只读增强工具层（`ENHANCED_READONLY_TOOLS`）**
  - 行情与面板：`fin_quote`、`fin_kline`、`fin_index`、`fin_dashboard`、`fin_market_review`。
  - 网页证据链：`ev_fetch`、`ev_extract`、`ev_claim`、`ev_search`、`ev_verify`。
  - 一手宏观新闻（只读查询类）：`econ_news_brief`、`econ_news_list`、`econ_news_read`、`econ_news_index`、`econ_news_status`。
  - 长期记忆与本地摘要：`memory_search`、`memory_related`、`qwen4_status`。
  - 增强层只补真实行情、一手宏观/新闻、网页证据与历史判断；`bash`、`place_order`、写文件与交易类工具仍在 deny 列表里。

## 工具

> 名单来源：`preset.mjs` 的工具注册表（`ctx.tools.register` 三处：内联 `finance_demo` / `finance_stock` + `finance_library` + `extended` 数组里的 8 个 nativeTool），共 11 个 `finance_*`。参数取自各工具的 `parameters` 定义，未在代码里出现的参数不列。

| 工具 | 用途 | 关键参数 | 失败边界 |
|---|---|---|---|
| `finance_demo` | 跑内置合成用例（描述/估值/宏观/逐时点量化/因果识别/预测/引文台账/复现校验），回结构化状态、原因码与既有计算值 | `case`（必填，固定枚举 9 值）、`detail`=`summary`\|`steps` | 用例是固定枚举；不接受文件路径、URL、脚本或交易参数 |
| `finance_stock` | 合成标的 XSYN:000001 的资料卡、月度收盘、日线技术回放、财务、DCF、敏感性、时间线、风险、证据与研究摘要 | `action`（必填 11 值）、`symbol`、`asOf`、`evidenceId`、`shares`、`bars` | 只接受完整合成代码（裸代码/真实代码/URL/路径一律拒）；`asOf` 晚于快照直接拒；`shares` 限 1–100,000,000 的整数且仅 `risk` 可用；`bars` 限 5–20 |
| `finance_library` | 离线检索专业方法的编号与核对步骤（行情时点/财务/估值/K 线/回测/风险/宏观/审计） | `action`（必填：`topics`/`list`/`search`/`get`）、`topic`、`query`、`id`、`limit` | 库内资料只解释方法，不作标的结论；查不到编号就报无，不编条目 |
| `finance_company` | 研究真实 A 股公开披露：财报、现金流、项目公告与来源 | `symbol`（必填，代码或简称）、`action`=`analyze`/`financials`/`announcements`/`sources`、`asOf` | 只覆盖已核验的公开披露选集（当前为中矿资源 002738），选集外一律报未覆盖 |
| `finance_valuation` | DCF 桥接与 WACC×增长率敏感性核对 | `action`=`bridge`/`sensitivity`、`asOf`、`wacc`、`g` | 只支持 `wacc`/`g` 两项显式参数；`wacc ≤ g` 或越界格直接阻断，不给兜底数字 |
| `finance_macro` | 合成宏观指标的可用版本与两时点修订回放 | `action`=`value`/`compare`、`periodEnd`、`asOf`、`before` | 只用该时点已发布的版本，不用后期修订值；指标为合成样本 |
| `finance_quant` | 合成时间序列逐时点评估，支持成本基点 | `action`=`replay`/`audit`、`asOf`、`costBps` | 样本不足显式标局限，不补零；结论不外推到真实市场 |
| `finance_portfolio` | 合成组合暴露与压力结果 | `action`=`stress`/`exposure`、`scenario`=`S1`/`S2`/`S3`、`shock` | 情景只有三档，不接受自定义情景；不构成持仓建议 |
| `finance_audit` | 重放复核合成研报：数值、期间、披露时点错配挑战与单条证据查询 | `action`=`replay`/`challenge`/`evidence`、`evidenceId`、`asOf` | 挑战项是固定题目集；复核结论只针对该研报 |
| `finance_report` | 生成有来源的公司研究摘要（真实标的走公开披露，合成标的走合成链路） | `symbol`（必填）、`asOf` | 无来源的推断不进摘要，缺来源段标 missing；不是投资建议 |
| `finance_roadmap` | 查命题星图（四条路线、12 道闸门、38 项实验）并驱动 v2 分析星图：看拓扑、按路由点亮星系、强制对撞星点、查工具矩阵；与「星图」面板共享同一目录指纹与实时五态 | `action`（必填 9 值：`overview`/`search`/`get`/`gate`/`experiment`/`topology`/`activate`/`collide`/`tools`）、`query`、`id`、`limit`、`route`、`symbol`、`signals`、`targetId` | 三元组（version / sourceSha256 / catalogSha256）失配即拒绝渲染；`unclaimed`/`developing` 命题不得当结论引用；`activate` 只为有真实输入的维度点亮，缺输入标 `indeterminable`；`collide` 只认 34 个已登记星点 |

另注册一个随包技能白名单 `skill`（只允许 `skills/finance-*` 15 个），并放行 18 个经审定的只读增强工具（`fin_*` 5 / `ev_*` 5 / `econ_news_*` 5 / `memory_*` 2 / `qwen4_status`，导出常量 `ENHANCED_READONLY_TOOLS`）；preset 内其余工具由 `ctx.tools.restrict` + `ctx.tools.guard` 拒绝（`bash`、`place_order`、写文件与交易工具 100% deny）。

## 验证与回滚

- 全套单元测试与契约验收：
  ```powershell
  node tests/run-all.mjs
  ```
- 隔离 DSH 宿主实机验收：
  ```powershell
  node tests/verify-isolated-dsh.mjs
  ```
- 回滚路径：用 `E:\工作区\backups\20261205-finance-starmap-v05\` 中的备份恢复桌面 `package.json` 与 `slim.json`，然后重启 DSH 即可；已提交的状态与审计记录保留在 `~/.dsh/storages/finance-starmap/state.v1.json` 不被覆盖。

## 变更记录

- **2026-12-06（0.6.0 → 0.7.0）**：Wave 2 星图驱动编排落地。`mode.json` 保持 `schemaVersion: 1`、版本升 `0.7.0`，增量写 `orchestration: "starmap-v2"` 与 18 项 `enhancedReadOnlyTools`；`src/index.mjs` 的 `runResearch` 增量调用 `activateStarmap` + `evaluateStarmapCollaboration`，把模块结果映射成星点状态并挂 `starmapTrace`（旧字段与旧报告不变）；`src/report.mjs` 在 trace 存在时追加「星图覆盖与留白 / 星际冲突与证伪挑战 / 不可判定与补证清单」；`src/native-roadmap.mjs` 增 `topology` / `activate` / `collide` / `tools` 四动作（原 5 动作契约不动）；`preset.mjs` 放行 18 个只读增强工具并导出 `ENHANCED_READONLY_TOOLS`，`finance_*` 注册数仍为 11；`skills/finance-academic-pipeline/SKILL.md` 改写为 v2.0 星图思考协议。验证：`node tests/run-all.mjs`（15 suites 全过，含 Wave 2 新增 6 条断言）、`tests/starmap-v2.test.mjs` 5/5、`tools/plugin-audit.mjs` 与 `tools/readme-tools.mjs` 退出码 0。

  **Wave 3 补记（同日，双视图面板）**：`plugins/roadmap/client/index.js` 增 `✦ 分析星图（v2 主/分星系）` 双视图与双环画布，宿主侧 `plugins/roadmap/host/routes.mjs` 提供三条只读分析路由（`analysis/topology` / `analysis/activate` / `analysis/collide`）；同日完成 P0 视觉返修（CSS 直接子代隔离、图例横排、对比度与浮卡右下定位）。验证：`tests/starmap-v2-panel.test.mjs` **11/11 全绿**（SVG 序列化闭合、px 单位补齐、可见星点 34/34、可见边 39/39、图例 8 项图标 16×6 折行 0、浮卡遮挡 0），并出宽屏 1414px 与窄屏 834px 无头 Edge 截图各一张（509 KB / 355 KB）；`tests/run-all.mjs` 15 suites、`tests/starmap-v2.test.mjs` 5/5 同步复跑通过。

- **2026-12-06（0.5.0 → 0.6.0）**：补 `## 工具` 章节（11 个 `finance_*` 逐项列用途/关键参数/失败边界，名单来源写明 `preset.mjs` 工具注册表）与 `capability.json`（此前缺失，是 `plugin-audit` 唯一红灯）。原因：`tools/plugin-audit.mjs` 对 `dsh-finance-starmap` 报「缺 capability.json」，三件套不齐。验证：`tools/plugin-audit.mjs` → exit 0（`✓ dsh-finance-starmap`）；`tools/readme-tools.mjs` → exit 0；`tests/run-all.mjs` 见下条同批。

- **2026-12-06**：将「星图」面板入口从会话顶栏 `conversation.view` 迁移至左侧栏全局面板 `sidebar.panellist`（`id: finance-starmap` / `order: 50` / 标签「星图」/ 星芒伴星单色线性图标）+ 主视图 `main`（`key: finance-starmap`），并为根容器 `[data-starmap-root]` 补齐 `height: 100%; min-height: 0; overflow-y: auto` 适配主视图滚动。验证：`node tests/run-all.mjs`。
