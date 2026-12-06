// 时点工具。金融分析里「能不能用这条数据」全部归结为时间戳比较，
// 因此这里的解析是严格的：只接受带显式 offset 的 ISO 8601，
// 非法日历日（2026-02-30）、无 offset、本机时区隐含一律显式失败。
import { fail, CODES } from './errors.mjs';

export const DAY_MS = 86400000;

// YYYY-MM-DDTHH:MM:SS[.sss](Z|±HH:MM)
const ISO_INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;
const ISO_NO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?$/;
const PLAIN_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function daysInMonth(year, month) {
  // month 为 1..12
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function assertPlainDate(value, field = 'date') {
  if (typeof value !== 'string') {
    fail(CODES.BAD_PLAIN_DATE, `${field} 必须是 YYYY-MM-DD 字符串`, { field, value });
  }
  const m = PLAIN_DATE.exec(value);
  if (!m) {
    fail(CODES.BAD_PLAIN_DATE, `${field} 不是合法的 YYYY-MM-DD: ${value}`, { field, value });
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12) {
    fail(CODES.ILLEGAL_DATE, `${field} 月份非法: ${value}`, { field, value });
  }
  if (d < 1 || d > daysInMonth(y, mo)) {
    fail(CODES.ILLEGAL_DATE, `${field} 日期不存在: ${value}`, { field, value });
  }
  return value;
}

export function isPlainDate(value) {
  try {
    assertPlainDate(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * 解析严格 ISO 8601 时刻。
 * 返回 { ms, text, offsetMinutes, offsetText }；ms 为 UTC 毫秒。
 */
export function parseInstant(value, field = 'timestamp') {
  if (typeof value !== 'string' || value.trim() === '') {
    fail(CODES.BAD_TIMESTAMP, `${field} 必须是 ISO 8601 时刻字符串`, { field, value });
  }
  const text = value.trim();
  if (ISO_NO_OFFSET.test(text)) {
    // 关键拒绝点：无 offset 会被 Date.parse 当成本机时区，必须显式拒绝。
    fail(CODES.TIMESTAMP_WITHOUT_OFFSET, `${field} 缺少时区 offset，拒绝按本机时区猜测: ${text}`, {
      field,
      value: text,
    });
  }
  const m = ISO_INSTANT.exec(text);
  if (!m) {
    fail(CODES.BAD_TIMESTAMP, `${field} 不是合法的 ISO 8601 时刻: ${text}`, { field, value: text });
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  const offsetText = m[8];

  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    fail(CODES.ILLEGAL_DATE, `${field} 日期不存在: ${text}`, { field, value: text });
  }
  if (hour > 23 || minute > 59 || second > 59) {
    fail(CODES.ILLEGAL_TIME, `${field} 时间越界: ${text}`, { field, value: text });
  }

  let offsetMinutes = 0;
  if (offsetText !== 'Z') {
    const sign = offsetText.startsWith('-') ? -1 : 1;
    const oh = Number(offsetText.slice(1, 3));
    const om = Number(offsetText.slice(4, 6));
    if (oh > 14 || om > 59) {
      fail(CODES.BAD_OFFSET, `${field} offset 越界: ${text}`, { field, value: text });
    }
    offsetMinutes = sign * (oh * 60 + om);
  }

  const ms = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60000;
  return { ms, text, offsetMinutes, offsetText };
}

export function toInstant(value, field = 'timestamp') {
  return parseInstant(value, field).ms;
}

export function isOnOrBefore(a, b, aField = 'a', bField = 'b') {
  return toInstant(a, aField) <= toInstant(b, bField);
}

export function daysBetween(from, to) {
  return (toInstant(to, 'to') - toInstant(from, 'from')) / DAY_MS;
}

export function daysBetweenPlain(from, to) {
  const a = assertPlainDate(from, 'from');
  const b = assertPlainDate(to, 'to');
  const pa = Date.UTC(Number(a.slice(0, 4)), Number(a.slice(5, 7)) - 1, Number(a.slice(8, 10)));
  const pb = Date.UTC(Number(b.slice(0, 4)), Number(b.slice(5, 7)) - 1, Number(b.slice(8, 10)));
  return (pb - pa) / DAY_MS;
}

/** 同一天、同一时刻的等值比较：offset 不同但瞬间相同即相等。 */
export function sameInstant(a, b) {
  return toInstant(a) === toInstant(b);
}

export function formatInstant(ms) {
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}

/** 纯日历日加减，避免用 UTC 时刻切片导致跨日偏移。 */
export function addDaysPlain(date, days) {
  const value = assertPlainDate(date, 'date');
  if (!Number.isInteger(days)) {
    fail(CODES.SCHEMA_INVALID, `addDaysPlain 的天数必须是整数: ${days}`, { days });
  }
  const base = Date.UTC(
    Number(value.slice(0, 4)),
    Number(value.slice(5, 7)) - 1,
    Number(value.slice(8, 10)),
  );
  const shifted = new Date(base + days * DAY_MS);
  return shifted.toISOString().slice(0, 10);
}
