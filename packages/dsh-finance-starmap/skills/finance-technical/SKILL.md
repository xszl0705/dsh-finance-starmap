---
name: finance-technical
description: finance_stock 的 technical 操作：合成日线 OHLCV 回放、SMA20/SMA50、ATR14、前 20 根区间与收盘突破的算法与限制。
---

# 技术面回放（合成日线）

## 数据

- 序列：`fixtures/ohlcv.json`，标的 `XSYN:000001`，日线 OHLCV，182 根（2026-01-05 → 2026-09-30），数据截止 `2026-09-30T16:00:00+08:00`。
- 来源：`SYNTHETIC-MARKET-DATA / SYN-OHLCV-XSYN-000001-V1`，合成、离线、非交易所行情。
- 口径：`CNY`、`unadjusted`（不复权）。跨除权日不可直接比较。
- 交易日历：`Asia/Shanghai (+08:00)`，09:30–15:00，周一至周五减节假日；收盘后 30 分钟发布日线。
- 与旧序列的关系：月末锚点收盘值与 `fixtures/snapshot.json` 的 `EV-SYN-A-CLOSE-*` 一致；其余日期是确定性插值的另一组日线，不替换、不补齐旧估值/回撤序列。

## 时点规则

- 只使用 `sessionCloseAt <= asOf` 且 `disclosedAt <= asOf` 的 bar；未收盘、未披露的 bar 一律排除，并给出排除原因（`SESSION_NOT_CLOSED` / `DISCLOSURE_PENDING`）。
- 历史回放按 bar 顺序只向前建窗口，不使用当前或未来 bar；同一 asOf 的回放与截断数据重算结果一致。
- `asOf` 晚于快照/数据截止直接拒绝；无 offset 的时点直接拒绝。
- 日线粒度：信号到收盘才成立，形成时点在披露之后，收盘价不是可成交价。

## 算法（固定，不接受自定义窗口）

- `SMA20` / `SMA50`：最近 N 根已收盘 bar 的收盘价算术平均。
- `ATR14`：真实波幅简单平均（非 Wilder 平滑）。`TR = max(high−low, |high−前收|, |low−前收|)`，取最近 14 根。
- 前 20 根区间：基准 bar 之前 20 根已收盘 bar 的 `max(high)` / `min(low)`，不含基准 bar 自身。
- 收盘突破：基准收盘 > 上沿 → `breakout-up`；< 下沿 → `breakout-down`；否则 `inside`。
- `signal.since`：当前状态连续维持的第一根 bar（`barId` + 收盘/披露时刻），用于定位信号形成时点。

## 校验与降级

- 拒绝：OHLC 不自洽、成交量非整数或为负、日期重复或倒序、bar 不在交易日历内、时刻先后错乱、混用币种或复权口径、非合成数据、未知参数。
- 窗口不足时保留可用指标并标记 `TECHNICAL_INCOMPLETE_WINDOW`，不猜值；无任何已收盘 bar 时状态为 `blocked`。
- 参数只有 `action` / `symbol` / `asOf` / `bars`（5–20，控制回显的最近 bar 数）；其余字段一律拒绝。

## 说话方式

- 报结论时同时给基准 bar ID、样本根数、窗口起止 bar ID，方便回查。
- 不用技术指标承诺收益、胜率、概率或形态因果；数据是合成 fixture，不对外发布。
