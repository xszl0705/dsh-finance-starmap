// 规范化序列化 + SHA-256。v0.2 的复现导出只依赖 Node 标准库。
// 规则：对象键按码点排序、拒绝非有限数值、-0 归一为 0、不写入时间戳。
import { createHash } from 'node:crypto';

export function canonicalJson(value) {
  return JSON.stringify(normalize(value));
}

function normalize(value, path = '$') {
  if (value === null) return null;
  const type = typeof value;
  if (type === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`规范化失败：${path} 不是有限数值`);
    }
    return Object.is(value, -0) ? 0 : value;
  }
  if (type === 'string' || type === 'boolean') return value;
  if (type === 'undefined') throw new TypeError(`规范化失败：${path} 是 undefined`);
  if (type === 'function' || type === 'symbol' || type === 'bigint') {
    throw new TypeError(`规范化失败：${path} 类型 ${type} 不可序列化`);
  }
  if (Array.isArray(value)) {
    return value.map((item, index) => normalize(item, `${path}[${index}]`));
  }
  if (type === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new TypeError(`规范化失败：${path} 必须是普通对象`);
    }
    const out = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = normalize(value[key], `${path}.${key}`);
    }
    return out;
  }
  throw new TypeError(`规范化失败：${path} 类型不支持`);
}

export function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function hashOf(value) {
  return sha256Hex(canonicalJson(value));
}

/** 结构摘要：只保留给定字段，便于稳定比较而不用整包哈希。 */
export function pickFields(source, fields) {
  const out = {};
  for (const field of fields) {
    if (source?.[field] !== undefined) out[field] = source[field];
  }
  return out;
}
