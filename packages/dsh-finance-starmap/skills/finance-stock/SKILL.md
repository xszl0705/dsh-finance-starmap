---
name: finance-stock
description: 单股模拟工具 finance_stock 的操作、时点、技术回放与拒绝规则。
---

# 单股模拟

- 只覆盖合成标的 `XSYN:000001`（合成甲公司）。裸代码、真实行情代码、URL、文件路径、未知操作都会被拒绝；不要尝试用其它代码或路径绕过。
- 用 `finance_stock` 选栏目：`help` 用法、`overview` 资料卡、`prices` 月度收盘序列、`technical` 合成日线技术回放、`financials` 财务、`valuation` 估值、`sensitivity` WACC×g 情景、`timeline` 披露时间线、`risk` 风险、`evidence` 查证、`report` 研究摘要。
- 面向实际资金决策的提问先调用 `risk`，需要更细核查时加载 `finance-stock-risk`。其中的收盘回撤和线性压力损失使用合成数据。
- 要看 SMA20/SMA50、ATR14、前 20 根高低区间与收盘突破，调用 `technical`；详细口径见 `finance-technical`。它使用另一套合成日线 OHLCV（`fixtures/ohlcv.json`），月末收盘锚点与旧收盘序列一致，其余日期不互相替代。
- `asOf` 可省略，默认快照截止（2026-09-30T16:00:00+08:00）；早于披露时点会降级并说明，晚于快照直接拒绝。历史报价与披露都只到 `asOf`，不回显未来数据。
- 旧月度序列的成交量、OHLC、复权仍标为不可用；`technical` 的日线有合成成交量与开高低，但不代表真实盘中路径，也不是可成交价。
- 查来源用 `evidence`：精确 ID 必须属于该股且在 `asOf` 前已披露，否则分别报 `EVIDENCE_NOT_STOCK` / `EVIDENCE_NOT_VISIBLE`。
- 回答用户时优先贴工具返回的 Markdown 表格与迷你趋势；数值、期间、披露时间、单位和定位都按返回内容复述，不补造。
- 技术指标只描述历史收盘，不给收益预测、胜率、概率或技术形态的因果解释；日线信号到收盘才成立，形成时点在披露之后。
