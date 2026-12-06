// 只读能力闸门。提示词不是权限：这里用宿主可见的 mode.json 声明做硬闸门，
// 默认只允许 fixture（本地、无网络），未知/禁用调用一律抛错而不是降级。
import { fail, CODES } from './errors.mjs';

// 每个动作允许的参数名。其余名字（含继承来的、原型污染的）一律硬失败。
const ACTION_PARAMS = Object.freeze({
  read_filings: ['adapter', 'entityId', 'metric', 'periodEnd'],
  read_prices: ['adapter', 'entityId', 'from', 'to'],
  read_macro: ['adapter', 'seriesId'],
  read_portfolio_snapshot: ['adapter'],
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * 收集一个对象上「所有可达」的属性名：own（含不可枚举）+ 原型链上的，
 * 直到 Object.prototype 之前。这样 Object.create({inject:1}) 传入的参数
 * 也会被抓到，而不是被 for...in 之外的途径漏过去。
 */
export function collectParamKeys(params) {
  const keys = new Set();
  let cursor = params;
  while (cursor && cursor !== Object.prototype && cursor !== Function.prototype) {
    for (const key of Object.getOwnPropertyNames(cursor)) keys.add(key);
    cursor = Object.getPrototypeOf(cursor);
  }
  return [...keys];
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function clone(value) {
  return deepFreeze(structuredClone(value));
}

export class CapabilityGate {
  /**
   * @param {object} mode 已解析的 mode.json
   * @param {{snapshot: object}} options snapshot 是唯一数据来源（离线合成）
   */
  constructor(mode, { snapshot } = {}) {
    if (!mode || typeof mode !== 'object') {
      fail(CODES.SCHEMA_INVALID, 'mode 配置缺失');
    }
    this.mode = mode;
    this.snapshot = snapshot ?? null;
    this.calls = [];

    const adapters = mode.adapters && typeof mode.adapters === 'object' ? mode.adapters : {};
    const fixture = adapters[mode.defaultAdapter ?? 'fixture'];
    if (!fixture || fixture.enabled !== true) {
      // 默认适配器没开就整体不可用：不允许悄悄退回别的适配器。
      fail(CODES.FIXTURE_DISABLED, `默认适配器未启用: ${mode.defaultAdapter ?? 'fixture'}`, {
        defaultAdapter: mode.defaultAdapter,
      });
    }
    if (fixture.transport !== 'local') {
      fail(CODES.NETWORK_FORBIDDEN, '默认适配器必须为 local 传输（离线）', {
        transport: fixture.transport,
      });
    }
  }

  /** 生效的只读能力清单（供文档/测试核对，不参与放行判断）。 */
  describe() {
    const adapters = this.mode.adapters ?? {};
    return Object.freeze({
      defaultAdapter: this.mode.defaultAdapter,
      allowedDataActions: Object.freeze([...(this.mode.allowedDataActions ?? [])]),
      adapters: Object.freeze(
        Object.keys(adapters).map((name) =>
          Object.freeze({
            name,
            enabled: adapters[name].enabled === true,
            transport: adapters[name].transport,
          }),
        ),
      ),
      networkAllowed: false,
      trading: this.mode.permissions?.trading === true,
      brokerAccounts: this.mode.permissions?.brokerAccounts === true,
      externalWrites: this.mode.permissions?.externalWrites === true,
    });
  }

  /**
   * 唯一的取数入口。成功返回冻结副本；任何越界都抛 ModeError。
   */
  call(action, params = {}) {
    if (typeof action !== 'string' || action.trim() === '') {
      fail(CODES.CAPABILITY_UNKNOWN, '未知能力：动作名必须是字符串', { action });
    }
    if (params === null || typeof params !== 'object' || Array.isArray(params)) {
      fail(CODES.CAPABILITY_UNKNOWN_PARAM, '能力参数必须是普通对象', { action });
    }

    const allowedActions = this.mode.allowedDataActions ?? [];
    if (!allowedActions.includes(action)) {
      fail(CODES.CAPABILITY_UNKNOWN, `未知或被禁用的能力: ${action}`, {
        action,
        allowed: [...allowedActions],
      });
    }

    const allowedParams = ACTION_PARAMS[action];
    if (!allowedParams) {
      fail(CODES.CAPABILITY_UNKNOWN, `能力未声明参数契约: ${action}`, { action });
    }

    const keys = collectParamKeys(params);
    const unknown = keys.filter((k) => FORBIDDEN_KEYS.has(k) || !allowedParams.includes(k));
    if (unknown.length > 0) {
      // 潜在未知参数 / 继承属性旁路：一律硬失败，不做「忽略未知字段」。
      fail(CODES.CAPABILITY_UNKNOWN_PARAM, `能力 ${action} 收到未声明的参数: ${unknown.join(', ')}`, {
        action,
        unknown,
        allowed: [...allowedParams],
      });
    }

    const adapterName = Object.hasOwn(params, 'adapter') ? params.adapter : this.mode.defaultAdapter;
    const adapters = this.mode.adapters ?? {};
    if (typeof adapterName !== 'string' || !Object.hasOwn(adapters, adapterName)) {
      fail(CODES.CAPABILITY_UNKNOWN, `未知适配器: ${String(adapterName)}`, { adapter: adapterName });
    }
    const adapter = adapters[adapterName];
    if (adapter.enabled !== true) {
      fail(CODES.ADAPTER_DISABLED, `适配器未启用: ${adapterName}`, { adapter: adapterName, action });
    }
    if (adapter.transport !== 'local') {
      fail(CODES.NETWORK_FORBIDDEN, `适配器传输不是本地离线: ${adapterName}`, {
        adapter: adapterName,
        transport: adapter.transport,
      });
    }
    if (!this.snapshot) {
      fail(CODES.MISSING_EVIDENCE, 'fixture 适配器没有挂载快照', { action });
    }

    const result = this.#readFixture(action, params);
    this.calls.push(Object.freeze({ action, adapter: adapterName, rows: result.length }));
    return clone(result);
  }

  #readFixture(action, params) {
    const evidence = this.snapshot.evidence ?? [];
    const kindOf = {
      read_filings: 'filing',
      read_prices: 'price',
      read_macro: 'macro',
    }[action];

    if (action === 'read_portfolio_snapshot') {
      const portfolio = this.snapshot.modules?.portfolio;
      if (!portfolio) fail(CODES.MISSING_EVIDENCE, '快照缺少组合数据', { action });
      return [portfolio];
    }

    let rows = evidence.filter((row) => row.kind === kindOf);
    if (params.entityId) rows = rows.filter((row) => row.entityId === params.entityId);
    if (params.metric) rows = rows.filter((row) => row.metric === params.metric);
    if (params.periodEnd) rows = rows.filter((row) => row.period?.end === params.periodEnd);
    if (params.seriesId) rows = rows.filter((row) => row.seriesId === params.seriesId);
    if (params.from) rows = rows.filter((row) => (row.period?.end ?? '') >= params.from);
    if (params.to) rows = rows.filter((row) => (row.period?.end ?? '') <= params.to);
    return rows;
  }
}
