---
name: finance-academic-pipeline
description: v2.0 星图驱动流程：先激活星图定锚，再按 Tier 1→2→3 协作推演，最后强制 MG5 红队证伪与不可判定标注。
---

# 金融星图分析流程（v2.0）

## 第 0 步 · 定锚（必做，先于任何取数）

1. 先调 `finance_roadmap(action="activate", route=…, query=…, symbol=…, signals=…)`：5 大主星系（MG1 事实 / MG2 基本面 / MG3 定价 / MG4 宏观结构 / MG5 证伪裁决）常亮，6 个专业分星系（SG1 量化 / SG2 因果 / SG3 组合 / SG4 事件 / SG5 跨期 / SG6 反事实）按路由与意图挂载。
2. 读回 `executionOrderByTier`：这是本轮的执行顺序，不得跳过 Tier 1 直接做 Tier 3 结论。
3. 不确定星点编号时用 `finance_roadmap(action="topology")` 查 34 个星点与 39 条相关性边，用 `action="tools"` 查工具能力矩阵。

## 第 1 步 · Tier 1（事实与证据，只允许可核验输入）

- 时间锚点先钉死：`asOf` 一旦越界即前视泄漏，相关结论直接阻断（`finance_macro` / `finance_audit`）。
- 公开披露与财报原件用 `finance_company`；引文台账与口径一致性用 `finance_demo(case="citation-check")`。
- 一手宏观与新闻优先用只读增强层：`econ_news_brief` / `econ_news_list` / `econ_news_read` / `econ_news_index` / `econ_news_status`；网页事实用 `ev_fetch` → `ev_extract` → `ev_claim` → `ev_verify` 证据链，不得用抓取文本直接当结论。
- 行情快照用 `fin_quote` / `fin_kline` / `fin_index`，只作客观读数与拥挤度参照，不作预测。
- 关键披露缺席本身就是结论边界：用 `finance_roadmap(action="get")` 标注缺口，不许用沉默补数。

## 第 2 步 · Tier 2（推演，必须带边界）

- 基本面与商业模式走 `finance_company` / `finance_stock` / `finance_library`；盈利质量与现金流交叉验证要显式写出背离。
- 估值只用显式参数：`finance_valuation`（wacc / g），越界格直接阻断，不给兜底数字；`finance_stock(action="sensitivity")` 只作情景。
- 量化只做逐时点评估：`finance_quant`，缺 manifest 项不出确认性结论；`finance_demo(case="quant-period")` 复核。
- 组合压力用 `finance_portfolio`（S1/S2/S3 固定情景），不外推成持仓建议。
- 需要跨期对照时用 `memory_search` / `memory_related` 取历史判断，并显式标注口径漂移。
- 推演到岔路口时用 `finance_roadmap(action="collide", id="STAR-A,STAR-B")` 强制对撞两颗星点，把隐含前提逼出来。

## 第 3 步 · Tier 3（MG5 红队与裁决，强制）

- **红队证伪不可省略**：必须给出最强反方论点与事前证伪触发指标（`finance_audit(action="challenge")` 提供固定挑战集）。
- **冲突账本**：把 contradicts / falsifies 命中的对撞逐条写出（工具侧对应 `starmapTrace.conflicts` / `falsifications`）。
- **不可判定标注**：缺核验输入的主星系维度必须显式写成「不可判定 + 需要什么工具补证」（对应 `starmapTrace.indeterminables`），禁止静默省略或猜默认值。
- 报告落 `finance_report`，结论分级只有 draft / verified-demo / blocked；不含目标价、买卖点、仓位建议。

## 硬约束

- 顺序固定：受理 → 证据 → 识别/约束 → 确定性计算 → 独立复核 → 披露。每步给状态与稳定原因码，失败不静默。
- 研究类型四选一：description / prediction / causal / valuation。描述与逐时点评估不得称为统计显著、因果、样本外或投资评级。
- 量化只做逐时点评估：退市成分、时点分类、卖空假设、上游局限、样本切分、搜索次数与校正必须写进结构化 manifest；缺项不出确认性结论。
- 报告数字取自既有模块并经独立重算，复现包哈希实算、可复核。
- 模式内只挂 11 个 `finance_*` 工具 + `skill` + 经审定的只读增强层；`bash`、`place_order`、写文件与交易工具一律被拒绝，不读任意文件、不执行脚本、不接触账户。
