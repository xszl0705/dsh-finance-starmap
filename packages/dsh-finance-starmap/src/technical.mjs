// 单股技术面：合成日线 OHLCV 的按 asOf 回放与确定性指标计算。
//
// 与 v0.2 的月度收盘序列是两套独立数据：
//   - 旧序列（fixtures/snapshot.json 的 price/close 证据）继续服务 prices / risk / report，
//     不含成交量、OHLC 与复权因子；
//   - 新序列（fixtures/ohlcv.json）是日线 OHLCV，带交易日历与合成成交量，
//     月末收盘与旧序列的月末收盘锚点数值一致，其余日期为合成插值。
//
// 计算规则（全部只用 asOf 之前已收盘且已披露的 bar）：
//   SMA20 / SMA50：最近 N 根已收盘 bar 的收盘价算术平均；
//   ATR14：最近 14 根已收盘 bar 的真实波幅简单平均（非 Wilder 平滑），
//          TR = max(high - low, |high - 前收|, |low - 前收|)；
//   前 20 根区间：基准 bar 之前 20 根已收盘 bar 的最高 high / 最低 low（不含基准 bar 自身）；
//   收盘突破：基准收盘 > 区间上沿 → 突破上沿；< 下沿 → 跌破下沿；否则区间内。
// 不预测收益、不给概率或胜率、不推断技术形态与未来价格之间的因果。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { ModeError, fail } from './errors.mjs';
import { assertPlainDate, parseInstant } from './time.mjs';

export const TECHNICAL_SCHEMA_VERSION = 1;

export const TECHNICAL_CODES = Object.freeze({
  DATA_INVALID: 'TECHNICAL_DATA_INVALID',
  OHLC_INVALID: 'TECHNICAL_OHLC_INVALID',
  VOLUME_INVALID: 'TECHNICAL_VOLUME_INVALID',
  DUPLICATE_BAR: 'TECHNICAL_DUPLICATE_BAR',
  DATE_ORDER: 'TECHNICAL_DATE_ORDER_INVALID',
  CALENDAR_MISMATCH: 'TECHNICAL_CALENDAR_MISMATCH',
  SERIES_MIXED: 'TECHNICAL_SERIES_MIXED',
  CUTOFF_OUT_OF_RANGE: 'TECHNICAL_CUTOFF_OUT_OF_RANGE',
  NO_CLOSED_BAR: 'TECHNICAL_NO_CLOSED_BAR',
  INCOMPLETE_WINDOW: 'TECHNICAL_INCOMPLETE_WINDOW',
  LOOKAHEAD: 'TECHNICAL_LOOKAHEAD',
});

export const TECHNICAL_WINDOWS = Object.freeze({ smaFast: 20, smaSlow: 50, atr: 14, range: 20 });
export const TECHNICAL_RECENT = Object.freeze({ min: 5, max: 20, default: 10 });
export const TECHNICAL_MAX_MARKDOWN = 6000;

const SRC_DIR = dirname(fileURLToPath(import.meta.url));
export const OHLCV_PATH = join(SRC_DIR, '..', 'fixtures', 'ohlcv.json');

let cachedDataset = null;

export function loadOhlcvDataset(path = OHLCV_PATH) {
  if (path === OHLCV_PATH && cachedDataset) return structuredClone(cachedDataset);
  const dataset = JSON.parse(readFileSync(path, 'utf8'));
  if (path === OHLCV_PATH) cachedDataset = dataset;
  return structuredClone(dataset);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function fmt(value, digits = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'null';
  const fixed = value.toFixed(digits);
  const [int, dec] = fixed.split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return dec === undefined ? grouped : `${grouped}.${dec}`;
}

function pct(value, digits = 2) {
  return `${fmt(value * 100, digits)}%`;
}

function round(value, digits = 4) {
  const factor = 10 ** digits;
  const scaled = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(scaled, -0) ? 0 : scaled;
}

function clip(markdown) {
  if (markdown.length <= TECHNICAL_MAX_MARKDOWN) return markdown;
  return `${markdown.slice(0, TECHNICAL_MAX_MARKDOWN)}\n\n…（输出已截断，共 ${markdown.length} 字符）`;
}

function weekday(date) {
  const ms = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
  const day = new Date(ms).getUTCDay();
  return day >= 1 && day <= 5;
}

function hoursOf(session) {
  const match = /^(\d{2}):(\d{2})$/.exec(String(session ?? ''));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/**
 * 结构性校验：OHLC 合理性、成交量非负、日期严格递增且不重复、
 * 币种与复权口径单一、bar 落在声明的交易日历内、时刻先后合理。
 * 任一项不满足都整体拒绝（技术指标在坏数据上算出来没有意义）。
 */
export function validateOhlcvDataset(dataset, { symbol = 'XSYN:000001', entityId = 'ENT-SYN-A', currency = 'CNY' } = {}) {
  if (!isPlainObject(dataset)) fail(TECHNICAL_CODES.DATA_INVALID, 'OHLCV 数据集必须是对象');
  if (dataset.synthetic !== true) fail(TECHNICAL_CODES.DATA_INVALID, '技术数据只接受标记为合成（synthetic: true）的数据集');
  if (dataset.symbol !== symbol) {
    fail(TECHNICAL_CODES.SERIES_MIXED, `数据集标的是 ${String(dataset.symbol)}，本工具只覆盖 ${symbol}`);
  }
  if (dataset.entityId !== undefined && dataset.entityId !== entityId) {
    fail(TECHNICAL_CODES.SERIES_MIXED, `数据集实体是 ${String(dataset.entityId)}，期望 ${entityId}`);
  }
  if (dataset.currency !== currency) {
    fail(TECHNICAL_CODES.SERIES_MIXED, `数据集币种是 ${String(dataset.currency)}，本工具只接受 ${currency}`);
  }
  if (typeof dataset.adjustment !== 'string' || dataset.adjustment.trim() === '') {
    fail(TECHNICAL_CODES.SERIES_MIXED, '数据集缺少复权口径（adjustment）');
  }
  if (dataset.adjustment === 'mixed') {
    fail(TECHNICAL_CODES.SERIES_MIXED, '数据集复权口径标记为 mixed，拒绝在同一序列上计算指标');
  }
  const calendar = isPlainObject(dataset.calendar) ? dataset.calendar : null;
  if (!calendar || typeof calendar.timezone !== 'string' || typeof calendar.utcOffset !== 'string') {
    fail(TECHNICAL_CODES.DATA_INVALID, '数据集缺少交易日历（timezone / utcOffset）');
  }
  const { bars } = dataset;
  if (!Array.isArray(bars) || bars.length === 0) fail(TECHNICAL_CODES.DATA_INVALID, '数据集没有 bar');
  parseInstant(dataset.cutoff, 'dataset.cutoff');

  const issues = [];
  const seenIds = new Set();
  const seenDates = new Set();
  const holidays = new Set(Array.isArray(calendar.holidays) ? calendar.holidays : []);
  const openMinutes = hoursOf(calendar.session?.open);
  const closeMinutes = hoursOf(calendar.session?.close);
  let previousDate = null;

  for (const bar of bars) {
    const barId = typeof bar?.barId === 'string' && bar.barId !== '' ? bar.barId : null;
    if (!barId) {
      issues.push({ code: TECHNICAL_CODES.DATA_INVALID, message: 'bar 缺少 barId' });
      continue;
    }
    if (seenIds.has(barId)) {
      issues.push({ code: TECHNICAL_CODES.DUPLICATE_BAR, barId, message: `重复的 barId: ${barId}` });
      continue;
    }
    seenIds.add(barId);
    try {
      assertPlainDate(bar.date, `${barId}.date`);
    } catch (error) {
      issues.push({ code: TECHNICAL_CODES.DATA_INVALID, barId, message: error.message });
      continue;
    }
    if (seenDates.has(bar.date)) {
      issues.push({
        code: TECHNICAL_CODES.DUPLICATE_BAR,
        barId,
        date: bar.date,
        message: `同一日期出现多个 bar（同日冲突）: ${bar.date}`,
      });
      continue;
    }
    seenDates.add(bar.date);
    if (previousDate !== null && bar.date <= previousDate) {
      issues.push({
        code: TECHNICAL_CODES.DATE_ORDER,
        barId,
        date: bar.date,
        message: `bar 未按日期严格递增: ${previousDate} → ${bar.date}`,
      });
    }
    previousDate = bar.date;

    if (bar.currency !== undefined && bar.currency !== dataset.currency) {
      issues.push({
        code: TECHNICAL_CODES.SERIES_MIXED,
        barId,
        message: `bar 币种 ${bar.currency} 与数据集 ${dataset.currency} 不一致`,
      });
    }
    if (bar.adjustment !== undefined && bar.adjustment !== dataset.adjustment) {
      issues.push({
        code: TECHNICAL_CODES.SERIES_MIXED,
        barId,
        message: `bar 复权口径 ${bar.adjustment} 与数据集 ${dataset.adjustment} 不一致`,
      });
    }

    for (const field of ['open', 'high', 'low', 'close']) {
      const value = bar[field];
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        issues.push({
          code: TECHNICAL_CODES.OHLC_INVALID,
          barId,
          message: `${field} 必须是有限正数，实际 ${String(value)}`,
        });
      }
    }
    if (typeof bar.volume !== 'number' || !Number.isFinite(bar.volume) || bar.volume < 0 || !Number.isInteger(bar.volume)) {
      issues.push({
        code: TECHNICAL_CODES.VOLUME_INVALID,
        barId,
        message: `volume 必须是 >= 0 的整数，实际 ${String(bar.volume)}`,
      });
    }
    if (Number.isFinite(bar.high) && Number.isFinite(bar.low) && Number.isFinite(bar.open) && Number.isFinite(bar.close)) {
      if (bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close) || bar.high < bar.low) {
        issues.push({
          code: TECHNICAL_CODES.OHLC_INVALID,
          barId,
          message: `OHLC 不自洽：open ${bar.open} high ${bar.high} low ${bar.low} close ${bar.close}`,
        });
      }
    }

    if (weekday(bar.date) === false || holidays.has(bar.date)) {
      issues.push({
        code: TECHNICAL_CODES.CALENDAR_MISMATCH,
        barId,
        date: bar.date,
        message: `${bar.date} 不在声明的交易日历内（周末或节假日）`,
      });
    }
    try {
      const openMs = parseInstant(bar.sessionOpenAt, `${barId}.sessionOpenAt`).ms;
      const closeMs = parseInstant(bar.sessionCloseAt, `${barId}.sessionCloseAt`).ms;
      const disclosedMs = parseInstant(bar.disclosedAt, `${barId}.disclosedAt`).ms;
      if (closeMs <= openMs) {
        issues.push({ code: TECHNICAL_CODES.DATA_INVALID, barId, message: '收盘时刻不晚于开盘时刻' });
      }
      if (disclosedMs < closeMs) {
        issues.push({ code: TECHNICAL_CODES.DATA_INVALID, barId, message: '披露时刻早于收盘时刻' });
      }
      if (bar.sessionOpenAt.slice(-6) !== calendar.utcOffset || bar.sessionCloseAt.slice(-6) !== calendar.utcOffset) {
        issues.push({
          code: TECHNICAL_CODES.CALENDAR_MISMATCH,
          barId,
          message: `bar 时区 offset 与日历 ${calendar.utcOffset} 不一致`,
        });
      }
      if (openMinutes !== null && bar.sessionOpenAt.slice(11, 16) !== calendar.session.open) {
        issues.push({ code: TECHNICAL_CODES.CALENDAR_MISMATCH, barId, message: '开盘时刻与日历不一致' });
      }
      if (closeMinutes !== null && bar.sessionCloseAt.slice(11, 16) !== calendar.session.close) {
        issues.push({ code: TECHNICAL_CODES.CALENDAR_MISMATCH, barId, message: '收盘时刻与日历不一致' });
      }
    } catch (error) {
      issues.push({ code: TECHNICAL_CODES.DATA_INVALID, barId, message: error.message });
    }
    if (issues.length >= 20) break;
  }

  if (issues.length > 0) {
    const error = new ModeError(issues[0].code, `OHLCV 数据集未通过校验：${issues[0].message}`, { issues });
    throw error;
  }
  return {
    bars: dataset.bars.map((bar) => ({ ...bar })),
    calendar: { ...calendar },
    source: dataset.source ?? null,
    datasetId: dataset.datasetId ?? null,
    cutoff: dataset.cutoff,
    adjustment: dataset.adjustment,
    currency: dataset.currency,
    anchorCount: Array.isArray(dataset.anchors) ? dataset.anchors.length : 0,
  };
}

/**
 * 按 asOf 回放：只保留 sessionCloseAt 与 disclosedAt 都不晚于 asOf 的 bar。
 * 返回被排除的第一根 bar 与原因，便于解释「为什么最后一根不是今天」。
 */
export function replayOhlcv(dataset, asOfText) {
  const at = parseInstant(asOfText, 'asOf');
  const cutoff = parseInstant(dataset.cutoff, 'dataset.cutoff');
  if (at.ms > cutoff.ms) {
    fail(TECHNICAL_CODES.CUTOFF_OUT_OF_RANGE, `asOf ${asOfText} 晚于技术数据截止 ${dataset.cutoff}，不推断未来 bar`, {
      asOf: asOfText,
      cutoff: dataset.cutoff,
    });
  }
  const included = [];
  let boundary = null;
  for (const bar of dataset.bars) {
    const closeMs = parseInstant(bar.sessionCloseAt, `${bar.barId}.sessionCloseAt`).ms;
    const disclosedMs = parseInstant(bar.disclosedAt, `${bar.barId}.disclosedAt`).ms;
    if (closeMs <= at.ms && disclosedMs <= at.ms) {
      included.push(bar);
      continue;
    }
    if (boundary === null) {
      boundary = {
        barId: bar.barId,
        date: bar.date,
        reason: closeMs > at.ms ? 'SESSION_NOT_CLOSED' : 'DISCLOSURE_PENDING',
        sessionCloseAt: bar.sessionCloseAt,
        disclosedAt: bar.disclosedAt,
        message: closeMs > at.ms
          ? `${bar.date} 尚未收盘（收盘 ${bar.sessionCloseAt}），未进入技术计算`
          : `${bar.date} 已收盘但行情尚未披露（披露 ${bar.disclosedAt}），未进入技术计算`,
      };
    }
  }
  return {
    cutoff: asOfText,
    included,
    excluded: dataset.bars.length - included.length,
    boundary,
  };
}

function tail(bars, count) {
  return bars.slice(bars.length - count);
}

function meanOf(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function smaWindow(bars, index, size) {
  if (index + 1 < size) return null;
  const windowBars = bars.slice(index - size + 1, index + 1);
  return {
    value: round(meanOf(windowBars.map(({ close }) => close))),
    size,
    startBarId: windowBars[0].barId,
    endBarId: windowBars[windowBars.length - 1].barId,
    startDate: windowBars[0].date,
    endDate: windowBars[windowBars.length - 1].date,
  };
}

function trueRange(bar, previousClose) {
  return Math.max(bar.high - bar.low, Math.abs(bar.high - previousClose), Math.abs(bar.low - previousClose));
}

function atrWindow(bars, index, size) {
  // TR 需要前一根收盘，因此 14 期 ATR 需要 index-14 >= 0。
  if (index - size < 0) return null;
  const ranges = [];
  for (let k = index - size + 1; k <= index; k += 1) ranges.push(trueRange(bars[k], bars[k - 1].close));
  return {
    value: round(meanOf(ranges)),
    size,
    method: 'simple-average-true-range',
    methodNote: 'TR = max(high−low, |high−前收|, |low−前收|)，取最近 14 根已收盘 bar 的简单平均（非 Wilder 平滑）。',
    startBarId: bars[index - size + 1].barId,
    endBarId: bars[index].barId,
    trs: ranges.map((value) => round(value)),
  };
}

function priorRange(bars, index, size) {
  // 区间取基准 bar 之前的 size 根，不含基准 bar 自身，避免自我引用。
  if (index - size < 0) return null;
  const windowBars = bars.slice(index - size, index);
  let highBar = windowBars[0];
  let lowBar = windowBars[0];
  for (const bar of windowBars) {
    if (bar.high > highBar.high) highBar = bar;
    if (bar.low < lowBar.low) lowBar = bar;
  }
  return {
    high: highBar.high,
    low: lowBar.low,
    size,
    highBarId: highBar.barId,
    lowBarId: lowBar.barId,
    startBarId: windowBars[0].barId,
    endBarId: windowBars[windowBars.length - 1].barId,
    startDate: windowBars[0].date,
    endDate: windowBars[windowBars.length - 1].date,
  };
}

function breakoutOf(close, range) {
  if (!range) return null;
  if (close > range.high) {
    return {
      status: 'breakout-up',
      label: '收盘突破区间上沿',
      margin: round((close - range.high) / range.high),
      marginPct: round(((close - range.high) / range.high) * 100),
    };
  }
  if (close < range.low) {
    return {
      status: 'breakout-down',
      label: '收盘跌破区间下沿',
      margin: round((close - range.low) / range.low),
      marginPct: round(((close - range.low) / range.low) * 100),
    };
  }
  const position = (close - range.low) / (range.high - range.low);
  return {
    status: 'inside',
    label: '区间内',
    position: round(position),
    positionPct: round(position * 100),
  };
}

function statusAt(bars, index, size) {
  const range = priorRange(bars, index, size);
  if (!range) return null;
  return breakoutOf(bars[index].close, range)?.status ?? null;
}

/**
 * 技术分析入口（纯函数）。
 * @param {object} dataset fixtures/ohlcv.json 结构
 * @param {{asOf?:string, recent?:number, symbol?:string, entityId?:string}} options
 */
export function analyzeTechnical(dataset, options = {}) {
  const { asOf, recent = TECHNICAL_RECENT.default, symbol = 'XSYN:000001', entityId = 'ENT-SYN-A' } = options;
  if (!Number.isInteger(recent) || recent < TECHNICAL_RECENT.min || recent > TECHNICAL_RECENT.max) {
    fail(TECHNICAL_CODES.DATA_INVALID, `recent 须为 ${TECHNICAL_RECENT.min}–${TECHNICAL_RECENT.max} 的整数，实际 ${String(recent)}`);
  }
  const validated = validateOhlcvDataset(dataset, { symbol, entityId });
  const cutoffText = asOf ?? validated.cutoff;
  const replayed = replayOhlcv({ ...dataset, bars: validated.bars }, cutoffText);
  const bars = replayed.included;
  const base = {
    tool: 'finance_stock',
    action: 'technical',
    symbol,
    datasetId: validated.datasetId,
    synthetic: true,
    currency: validated.currency,
    adjustment: validated.adjustment,
    source: validated.source,
    calendar: {
      timezone: validated.calendar.timezone,
      utcOffset: validated.calendar.utcOffset,
      session: validated.calendar.session,
      definition: validated.calendar.definition,
      calendarNote: validated.calendar.calendarNote ?? null,
      holidays: validated.calendar.holidays ?? [],
      tradingDays: validated.calendar.tradingDays ?? null,
    },
    cutoff: cutoffText,
    dataCutoff: validated.cutoff,
    windows: { ...TECHNICAL_WINDOWS },
    sample: { included: bars.length, excluded: replayed.excluded, boundary: replayed.boundary },
  };

  if (bars.length === 0) {
    const markdown = [
      '# 合成甲公司（XSYN:000001）· 技术回放',
      '',
      `- 截止：${cutoffText}`,
      '- 状态：blocked —— 截至该时点没有任何已收盘且已披露的日线 bar。',
      ...(replayed.boundary ? [`- 首根被排除的 bar：${replayed.boundary.message}`] : []),
      '- 数据：合成日线，非实时；不给技术结论。',
    ].join('\n');
    return {
      ...base,
      status: 'blocked',
      metrics: { sma20: null, sma50: null, atr14: null, range20: null },
      breakout: null,
      signal: null,
      series: [],
      unavailable: [
        { window: 'sma20', code: TECHNICAL_CODES.INCOMPLETE_WINDOW, available: 0, required: TECHNICAL_WINDOWS.smaFast },
      ],
      markdown: clip(markdown),
    };
  }

  const lastIndex = bars.length - 1;
  const baseBar = bars[lastIndex];
  const smaFast = smaWindow(bars, lastIndex, TECHNICAL_WINDOWS.smaFast);
  const smaSlow = smaWindow(bars, lastIndex, TECHNICAL_WINDOWS.smaSlow);
  const atr = atrWindow(bars, lastIndex, TECHNICAL_WINDOWS.atr);
  const range = priorRange(bars, lastIndex, TECHNICAL_WINDOWS.range);
  const breakout = breakoutOf(baseBar.close, range);

  const unavailable = [];
  if (!smaFast) unavailable.push({ window: 'sma20', code: TECHNICAL_CODES.INCOMPLETE_WINDOW, available: bars.length, required: TECHNICAL_WINDOWS.smaFast });
  if (!smaSlow) unavailable.push({ window: 'sma50', code: TECHNICAL_CODES.INCOMPLETE_WINDOW, available: bars.length, required: TECHNICAL_WINDOWS.smaSlow });
  if (!atr) unavailable.push({ window: 'atr14', code: TECHNICAL_CODES.INCOMPLETE_WINDOW, available: bars.length, required: TECHNICAL_WINDOWS.atr + 1 });
  if (!range) unavailable.push({ window: 'range20', code: TECHNICAL_CODES.INCOMPLETE_WINDOW, available: bars.length, required: TECHNICAL_WINDOWS.range + 1 });

  let signal = null;
  if (range) {
    const statuses = bars.map((_, index) => statusAt(bars, index, TECHNICAL_WINDOWS.range));
    const status = statuses[lastIndex];
    let firstOfStreak = lastIndex;
    while (firstOfStreak > 0 && statuses[firstOfStreak - 1] === status) firstOfStreak -= 1;
    const since = bars[firstOfStreak];
    signal = {
      status,
      label: breakout.label,
      streakBars: lastIndex - firstOfStreak + 1,
      since: {
        barId: since.barId,
        date: since.date,
        sessionCloseAt: since.sessionCloseAt,
        disclosedAt: since.disclosedAt,
      },
      basis: [
        `基准 bar ${baseBar.barId} 收盘 ${fmt(baseBar.close)} 与之前 ${TECHNICAL_WINDOWS.range} 根已收盘 bar 的区间 [${fmt(range.low)}, ${fmt(range.high)}] 比较`,
        `区间由 bar ${range.startBarId} → ${range.endBarId} 的 high/low 取得，不含基准 bar 自身`,
        '收盘价高于上沿记为突破上沿，低于下沿记为跌破下沿，其余记区间内；只描述历史收盘，不预测后续',
      ],
    };
  }

  const status = smaFast && smaSlow && atr && range ? 'ok' : 'degraded';
  const series = tail(bars, recent).map((bar, index, list) => {
    const position = bars.length - list.length + index;
    const previous = position > 0 ? bars[position - 1] : null;
    return {
      barId: bar.barId,
      date: bar.date,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: bar.volume,
      changePct: previous ? round(((bar.close - previous.close) / previous.close) * 100) : null,
      sessionCloseAt: bar.sessionCloseAt,
      disclosedAt: bar.disclosedAt,
    };
  });

  const metrics = {
    sma20: smaFast,
    sma50: smaSlow,
    atr14: atr ? { ...atr, percentOfClose: round((atr.value / baseBar.close) * 100) } : null,
    range20: range,
  };

  const unavailableText = unavailable.map((item) => `- ${item.window}：样本不足（需要 ${item.required} 根，已有 ${item.available} 根）`).join('\n');
  const lines = [
    `# 合成甲公司（${symbol}）· 技术回放`,
    '',
    `- 截止（asOf）：${cutoffText}；技术数据截止：${validated.cutoff}`,
    `- 已收盘且已披露 bar：${bars.length} 根（${bars[0].date} → ${baseBar.date}），排除 ${replayed.excluded} 根`,
    replayed.boundary ? `- 下一根被排除：${replayed.boundary.message}` : '- 下一根被排除：无（数据已到截止）',
    `- 数据源：${validated.source?.publisher ?? 'SYNTHETIC'} / ${validated.datasetId ?? '—'}；口径：${validated.adjustment}、${validated.currency}；合成、非实时`,
    `- 交易日历：${validated.calendar.timezone}（${validated.calendar.utcOffset}），${validated.calendar.session.open}–${validated.calendar.session.close}`,
    '',
    `## 1. 最近关键结果（基准 bar ${baseBar.barId}）`,
    '',
    '| 指标 | 值 | 样本 | 窗口 bar |',
    '| --- | ---: | ---: | --- |',
    `| SMA20 | ${smaFast ? fmt(smaFast.value, 4) : '不可用'} | ${smaFast ? smaFast.size : 0} | ${smaFast ? `${smaFast.startBarId} → ${smaFast.endBarId}` : '—'} |`,
    `| SMA50 | ${smaSlow ? fmt(smaSlow.value, 4) : '不可用'} | ${smaSlow ? smaSlow.size : 0} | ${smaSlow ? `${smaSlow.startBarId} → ${smaSlow.endBarId}` : '—'} |`,
    `| ATR14 | ${atr ? fmt(atr.value, 4) : '不可用'} | ${atr ? atr.size : 0} | ${atr ? `${atr.startBarId} → ${atr.endBarId}` : '—'} |`,
    `| 前 20 根高低区间 | ${range ? `${fmt(range.low)} – ${fmt(range.high)}` : '不可用'} | ${range ? range.size : 0} | ${range ? `${range.startBarId} → ${range.endBarId}` : '—'} |`,
    `| 基准收盘 | ${fmt(baseBar.close)} ${validated.currency}/股 | 1 | ${baseBar.barId} |`,
    '',
    `## 2. 收盘突破状态`,
    '',
    breakout
      ? `- 状态：**${breakout.label}**${breakout.marginPct !== undefined ? `（相对${breakout.status === 'breakout-up' ? '上沿' : '下沿'} ${fmt(breakout.marginPct)}%）` : `（区间位置 ${fmt(breakout.positionPct)}%）`}`
      : '- 状态：不可用 —— 前 20 根区间样本不足',
    range ? `- 区间上沿 ${fmt(range.high)}（${range.highBarId}），下沿 ${fmt(range.low)}（${range.lowBarId}）` : '- 区间：不可用',
    '',
    '## 3. 信号形成时点',
    '',
    signal
      ? `- 自 **${signal.since.date}** 起连续 ${signal.streakBars} 根维持「${signal.label}」；该状态的形成 bar 为 ${signal.since.barId}（收盘 ${signal.since.sessionCloseAt}，披露 ${signal.since.disclosedAt}）。`
      : '- 不可用：区间窗口不足，无法定位形成时点。',
    ...(signal ? signal.basis.map((line) => `- 判定依据：${line}`) : []),
    '',
    `## 4. 最近 ${series.length} 根已收盘 bar（左旧右新）`,
    '',
    '| bar ID | 日期 | 开 | 高 | 低 | 收 | 量 | 涨跌 |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...series.map((row) => `| ${row.barId} | ${row.date} | ${fmt(row.open)} | ${fmt(row.high)} | ${fmt(row.low)} | ${fmt(row.close)} | ${fmt(row.volume, 0)} | ${row.changePct === null ? '—' : `${fmt(row.changePct)}%`} |`),
    '',
    '## 5. 口径、局限与不可用项',
    '',
    '- 技术指标只用 asOf 之前已收盘且已披露的 bar；未收盘 bar 不进入计算，历史回放不会用未来 bar 建窗口。',
    '- 日线粒度：信号到收盘才成立，收盘价不是可成交价；形成时点在披露之后，不能按当日收盘成交。',
    `- 未复权（${validated.adjustment}）：跨除权日不可直接比较；成交量是合成的整数，只用于形态核对。`,
    '- 不预测收益、不给胜率或概率、不推断技术形态与后续价格的因果关系。',
    '- 数据为离线合成 fixture，非交易所行情、非实时。',
    ...(unavailable.length > 0 ? ['', '不可用项：', unavailableText] : []),
  ];

  return {
    ...base,
    status,
    metrics,
    breakout,
    signal,
    series,
    unavailable,
    markdown: clip(lines.join('\n')),
  };
}
