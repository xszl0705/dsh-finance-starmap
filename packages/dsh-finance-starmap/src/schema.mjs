// 输入契约校验。schemaVersion / snapshotId / route / asOf 是硬门槛：
// 缺一项或格式不对直接抛错，不做「猜一个默认值」。
import { fail, CODES } from './errors.mjs';
import { parseInstant, assertPlainDate } from './time.mjs';

export const SCHEMA_VERSION = '1.0.0';
export const SNAPSHOT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/;
export const EVIDENCE_ID_RE = /^EV-[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
const KINDS = new Set(['filing', 'price', 'macro']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireString(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    fail(CODES.SCHEMA_INVALID, `${field} 必须是非空字符串`, { field, value });
  }
  return value.trim();
}

function requireFinite(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(CODES.SCHEMA_INVALID, `${field} 必须是有限数值`, { field, value });
  }
  return value;
}

function validatePeriod(period, field) {
  if (period === undefined) return undefined;
  if (!isPlainObject(period)) fail(CODES.SCHEMA_INVALID, `${field} 必须是对象`, { field });
  const out = {};
  if (period.start !== undefined) out.start = assertPlainDate(period.start, `${field}.start`);
  if (period.end === undefined) fail(CODES.SCHEMA_INVALID, `${field}.end 必填`, { field });
  out.end = assertPlainDate(period.end, `${field}.end`);
  if (out.start && out.start > out.end) {
    fail(CODES.SCHEMA_INVALID, `${field} 起始日晚于结束日`, { field, period });
  }
  if (period.label !== undefined) out.label = requireString(period.label, `${field}.label`);
  return out;
}

function validateSource(source, field) {
  if (!isPlainObject(source)) fail(CODES.SCHEMA_INVALID, `${field} 必须是对象`, { field });
  const locator = source.locator;
  if (!isPlainObject(locator) || Object.keys(locator).length === 0) {
    fail(CODES.SCHEMA_INVALID, `${field}.locator 必须给出页码/表格等定位`, { field });
  }
  return {
    publisher: requireString(source.publisher, `${field}.publisher`),
    docId: requireString(source.docId, `${field}.docId`),
    locator: { ...locator },
  };
}

function validateEvidenceRow(row, index) {
  const field = `evidence[${index}]`;
  if (!isPlainObject(row)) fail(CODES.SCHEMA_INVALID, `${field} 必须是对象`, { field });
  const evidenceId = requireString(row.evidenceId, `${field}.evidenceId`);
  if (!EVIDENCE_ID_RE.test(evidenceId)) {
    fail(CODES.SCHEMA_INVALID, `${field}.evidenceId 不符合 EV-* 稳定 ID 规则: ${evidenceId}`, {
      field,
      evidenceId,
    });
  }
  const kind = requireString(row.kind, `${field}.kind`);
  if (!KINDS.has(kind)) {
    fail(CODES.SCHEMA_INVALID, `${field}.kind 必须是 filing/price/macro: ${kind}`, { field, kind });
  }
  const revision = row.revision ?? 1;
  if (!Number.isInteger(revision) || revision < 1) {
    fail(CODES.SCHEMA_INVALID, `${field}.revision 必须是 >=1 的整数`, { field, revision });
  }
  const out = {
    evidenceId,
    kind,
    entityId: requireString(row.entityId, `${field}.entityId`),
    metric: requireString(row.metric, `${field}.metric`),
    value: requireFinite(row.value, `${field}.value`),
    unit: requireString(row.unit, `${field}.unit`),
    currency: requireString(row.currency, `${field}.currency`),
    revision,
    // 披露/可用于决策的时刻：必填且必须带 offset
    disclosedAt: row.disclosedAt,
    source: validateSource(row.source, `${field}.source`),
  };
  parseInstant(out.disclosedAt, `${field}.disclosedAt`);
  if (row.observedAt !== undefined) {
    parseInstant(row.observedAt, `${field}.observedAt`);
    out.observedAt = row.observedAt;
  }
  if (row.fetchedAt !== undefined) {
    parseInstant(row.fetchedAt, `${field}.fetchedAt`);
    out.fetchedAt = row.fetchedAt;
  }
  if (row.period !== undefined) out.period = validatePeriod(row.period, `${field}.period`);
  if (row.seriesId !== undefined) out.seriesId = requireString(row.seriesId, `${field}.seriesId`);
  if (row.note !== undefined) out.note = String(row.note);
  return out;
}

/**
 * 校验并规范化快照。任何结构性错误都抛 ModeError（不是「模块阻断」：
 * 契约不成立时连研究范围都无法确定）。
 * @returns {{snapshot: object, researchAt: {ms:number, text:string}}}
 */
export function validateSnapshot(input, { routes } = {}) {
  if (!isPlainObject(input)) fail(CODES.SCHEMA_INVALID, '输入必须是 JSON 对象');
  if (input.schemaVersion !== SCHEMA_VERSION) {
    fail(CODES.SCHEMA_UNSUPPORTED, `不支持的 schemaVersion: ${String(input.schemaVersion)}`, {
      expected: SCHEMA_VERSION,
      actual: input.schemaVersion,
    });
  }
  const snapshotId = requireString(input.snapshotId, 'snapshotId');
  if (!SNAPSHOT_ID_RE.test(snapshotId)) {
    fail(CODES.SNAPSHOT_ID_INVALID, `snapshotId 不合法: ${snapshotId}`, { snapshotId });
  }
  if (typeof input.synthetic !== 'boolean') {
    fail(CODES.SCHEMA_INVALID, 'synthetic 必须是布尔值（合成数据必须显式声明）', {
      synthetic: input.synthetic,
    });
  }
  const asOf = requireString(input.asOf, 'asOf');
  const researchAt = parseInstant(asOf, 'asOf');

  const route = requireString(input.route, 'route');
  if (routes && !Object.hasOwn(routes, route)) {
    fail(CODES.ROUTE_UNKNOWN, `未知路由: ${route}`, { route, routes: Object.keys(routes) });
  }

  if (!Array.isArray(input.entities) || input.entities.length === 0) {
    fail(CODES.SCHEMA_INVALID, 'entities 必须是非空数组');
  }
  const seenEntity = new Set();
  const entities = input.entities.map((entity, index) => {
    const field = `entities[${index}]`;
    if (!isPlainObject(entity)) fail(CODES.SCHEMA_INVALID, `${field} 必须是对象`, { field });
    const entityId = requireString(entity.entityId, `${field}.entityId`);
    if (seenEntity.has(entityId)) {
      fail(CODES.SCHEMA_INVALID, `${field}.entityId 重复: ${entityId}`, { entityId });
    }
    seenEntity.add(entityId);
    return {
      entityId,
      name: requireString(entity.name, `${field}.name`),
      listing: entity.listing ? { ...entity.listing } : undefined,
      region: entity.region ? String(entity.region) : undefined,
    };
  });

  if (!Array.isArray(input.evidence)) fail(CODES.SCHEMA_INVALID, 'evidence 必须是数组');
  const seenEvidence = new Set();
  const evidence = input.evidence.map((row, index) => {
    const out = validateEvidenceRow(row, index);
    if (seenEvidence.has(out.evidenceId)) {
      fail(CODES.DUPLICATE_EVIDENCE_ID, `evidenceId 重复: ${out.evidenceId}`, {
        evidenceId: out.evidenceId,
      });
    }
    seenEvidence.add(out.evidenceId);
    return out;
  });

  if (!isPlainObject(input.modules ?? {})) fail(CODES.SCHEMA_INVALID, 'modules 必须是对象');

  const snapshot = {
    schemaVersion: SCHEMA_VERSION,
    snapshotId,
    synthetic: input.synthetic,
    asOf,
    route,
    entities,
    evidence,
    modules: input.modules ?? {},
  };
  if (input.scope !== undefined) snapshot.scope = { ...input.scope };
  return { snapshot, researchAt };
}

export function evidenceIdsOf(snapshot) {
  return new Set(snapshot.evidence.map((row) => row.evidenceId));
}
