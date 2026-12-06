/**
 * 金融星图宿主持久化存储层（单次原子提交：状态投影 + 队列 + 审计事件 + 幂等记录 + revision）。
 *
 * 存储路径默认落在 <DSH_HOME>/storages/finance-starmap/state.v1.json（随 profile 隔离）。
 * 写入流程：
 *  1. 校验 catalog 三元组（与已存分区 Meta 失配时冻结读写并报 CATALOG_VERSION_MISMATCH）；
 *  2. 校验 (who, requestId) 幂等记录：规范化请求 SHA-256 相同则原样重放（replayed: true），不同则报 REQUEST_ID_CONFLICT；
 *  3. CAS 校验 expectedRevision（不符报 REVISION_CONFLICT）；
 *  4. 校验命令边界（队列操作 / 五态合法边 / ref 约束），驳回项零写入；
 *  5. 整文件原子写 tmp + fsync + rename，单次落盘同时持久化投影、审计、幂等与新 revision。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compareCatalogKeys, makeError, normalizeId, STATUSES } from '../../../src/roadmap-catalog.mjs';

export const ALLOWED_TRANSITIONS = Object.freeze({
  unclaimed: Object.freeze(['developing']),
  developing: Object.freeze(['unclaimed', 'carded', 'rejected']),
  carded: Object.freeze(['feedback', 'rejected']),
  feedback: Object.freeze(['rejected']),
  rejected: Object.freeze(['developing']),
});

export function defaultStateFilePath() {
  const explicit = process.env.DSH_FINANCE_STARMAP_STATE;
  if (explicit && explicit.trim()) return path.resolve(explicit.trim());
  const dshHome = process.env.DSH_HOME && process.env.DSH_HOME.trim()
    ? path.resolve(process.env.DSH_HOME.trim())
    : path.join(os.homedir(), '.dsh');
  return path.join(dshHome, 'storages', 'finance-starmap', 'state.v1.json');
}

function canonicalStringify(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function emptyState(catalogKey) {
  return {
    schemaVersion: 1,
    catalog: { ...catalogKey },
    revision: 0,
    propositionStates: {},
    queues: {},
    auditEvents: [],
    idempotency: {},
  };
}

function validateLoadedState(data) {
  if (!data || typeof data !== 'object') return false;
  if (data.schemaVersion !== 1) return false;
  if (!data.catalog || typeof data.catalog !== 'object') return false;
  if (!Number.isSafeInteger(data.revision) || data.revision < 0) return false;
  if (!data.propositionStates || typeof data.propositionStates !== 'object') return false;
  if (!data.queues || typeof data.queues !== 'object') return false;
  if (!Array.isArray(data.auditEvents)) return false;
  if (!data.idempotency || typeof data.idempotency !== 'object') return false;
  return true;
}

function writeAtomicJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const payload = JSON.stringify(data, null, 2) + '\n';
  const fd = fs.openSync(tmpPath, 'w', 0o600);
  try {
    fs.writeFileSync(fd, payload, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, filePath);
}

/**
 * 创建事务型状态存储实例。
 * @param {object} options
 * @param {object} options.catalogService - loadCatalogService() 实例
 * @param {string} [options.filePath] - 状态文件绝对路径
 * @param {() => string} [options.now] - 返回 ISO 8601 UTC 字符串
 * @param {() => string} [options.idGen] - 事件 ID 生成器
 * @param {{ beforeCommit?: Function, afterCommit?: Function }} [options.hooks] - 测试故障注入钩子
 */
export function createRoadmapStore(options) {
  const {
    catalogService,
    filePath = defaultStateFilePath(),
    now = () => new Date().toISOString(),
    idGen = () => `evt_${crypto.randomUUID()}`,
    hooks = {},
  } = options;

  if (!catalogService) throw new TypeError('createRoadmapStore 需要 catalogService');

  function readStateOrInit() {
    if (!fs.existsSync(filePath)) {
      return emptyState(catalogService.catalogKey);
    }
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (err) {
      throw makeError('ROADMAP_UNAVAILABLE', `状态分区损坏或不可读：${err.message}`, {
        component: 'storage',
        retryable: false,
      }, 503);
    }
    if (!validateLoadedState(parsed)) {
      throw makeError('ROADMAP_UNAVAILABLE', '状态分区 schema 校验失败', {
        component: 'storage',
        retryable: false,
      }, 503);
    }
    const mismatch = compareCatalogKeys(catalogService.catalogKey, parsed.catalog, 'storage');
    if (mismatch) throw mismatch;
    return parsed;
  }

  function snapshot(ownerId = 'local-owner') {
    const state = readStateOrInit();
    const queueItems = Array.isArray(state.queues[ownerId]) ? state.queues[ownerId] : [];
    return {
      catalog: catalogService.catalogKey,
      revision: state.revision,
      propositionStates: state.propositionStates,
      queue: queueItems,
      auditCount: state.auditEvents.length,
    };
  }

  function listAudit(limit = 50) {
    const state = readStateOrInit();
    const n = Math.max(1, Math.min(200, Number(limit) || 50));
    return state.auditEvents.slice(-n).reverse();
  }

  function validateRef(to, ref) {
    if (to === 'carded') {
      if (!ref || typeof ref !== 'object' || ref.kind !== 'card') {
        throw makeError('WRITE_OUT_OF_SCOPE', '推进到「已成卡」必须提供 kind="card" 的卡片标识', {
          operation: 'proposition.transition',
          reason: 'card_ref_required',
        }, 422);
      }
      const label = typeof ref.label === 'string' ? ref.label.trim() : '';
      if (!label || label.length > 120 || /[\r\n\x00-\x1f\x7f]/u.test(label)) {
        throw makeError('WRITE_OUT_OF_SCOPE', '卡片标识必须为 1–120 字符的单行文本', {
          operation: 'proposition.transition',
          reason: 'invalid_ref_label',
        }, 422);
      }
      return { kind: 'card', label };
    }
    if (to === 'feedback' || to === 'rejected') {
      if (!ref || typeof ref !== 'object' || ref.kind !== 'result') {
        throw makeError('WRITE_OUT_OF_SCOPE', `推进到「${to === 'feedback' ? '已回灌' : '已推翻'}」必须提供 kind="result" 的结果标识`, {
          operation: 'proposition.transition',
          reason: 'result_ref_required',
        }, 422);
      }
      const label = typeof ref.label === 'string' ? ref.label.trim() : '';
      if (!label || label.length > 120 || /[\r\n\x00-\x1f\x7f]/u.test(label)) {
        throw makeError('WRITE_OUT_OF_SCOPE', '结果标识必须为 1–120 字符的单行文本', {
          operation: 'proposition.transition',
          reason: 'invalid_ref_label',
        }, 422);
      }
      return { kind: 'result', label };
    }
    if (ref !== undefined && ref !== null) {
      throw makeError('WRITE_OUT_OF_SCOPE', `转往 ${to} 不接受 ref 字段`, {
        operation: 'proposition.transition',
        reason: 'unexpected_ref',
      }, 422);
    }
    return null;
  }

  function commitMutation({ who, ownerId, requestId, expectedRevision, why, command }) {
    const state = readStateOrInit();
    const idemKey = `${who}::${requestId}`;
    const requestHash = sha256(canonicalStringify({ expectedRevision, why, command }));

    // 1. 幂等重放检测
    if (Object.hasOwn(state.idempotency, idemKey)) {
      const rec = state.idempotency[idemKey];
      if (rec.requestHash !== requestHash) {
        throw makeError('REQUEST_ID_CONFLICT', `同一 requestId（${requestId}）被用于不同请求载荷`, {
          requestId,
        }, 409);
      }
      const existingEvent = state.auditEvents.find((e) => e.eventId === rec.eventId);
      if (!existingEvent) {
        throw makeError('ROADMAP_UNAVAILABLE', '幂等记录指向的审计事件缺失', {
          component: 'storage',
          retryable: false,
        }, 503);
      }
      return {
        catalog: catalogService.catalogKey,
        revision: existingEvent.revision,
        data: {
          eventId: existingEvent.eventId,
          replayed: true,
          change: existingEvent.change,
        },
      };
    }

    // 2. CAS 乐观锁
    if (expectedRevision !== state.revision) {
      throw makeError('REVISION_CONFLICT', `分区版本已变更（期望 ${expectedRevision}，实际 ${state.revision}）`, {
        expectedRevision,
        actualRevision: state.revision,
      }, 409);
    }

    // 3. 在内存深拷贝上执行变更并校验
    const next = structuredClone(state);
    const when = now();
    let change;

    if (command.kind === 'queue.add') {
      const pid = normalizeId(command.propositionId);
      if (!catalogService.propositionsById.has(pid)) {
        throw makeError('UNKNOWN_ID', `命题编号未登记：${command.propositionId}`, { kind: 'proposition', id: pid }, 404);
      }
      const before = structuredClone(next.queues[ownerId] || []);
      if (before.some((item) => item.propositionId === pid)) {
        throw makeError('WRITE_OUT_OF_SCOPE', `命题 ${pid} 已在当前研究队列中`, {
          operation: 'queue.add',
          reason: 'already_in_queue',
        }, 422);
      }
      if (before.length >= catalogService.propositions.length) {
        throw makeError('WRITE_OUT_OF_SCOPE', '队列长度已达目录上限', {
          operation: 'queue.add',
          reason: 'queue_limit_reached',
        }, 422);
      }
      const after = [...before, { propositionId: pid, addedAt: when }];
      next.queues[ownerId] = after;
      change = { kind: 'queue', before, after };
    } else if (command.kind === 'queue.remove') {
      const pid = normalizeId(command.propositionId);
      if (!catalogService.propositionsById.has(pid)) {
        throw makeError('UNKNOWN_ID', `命题编号未登记：${command.propositionId}`, { kind: 'proposition', id: pid }, 404);
      }
      const before = structuredClone(next.queues[ownerId] || []);
      const idx = before.findIndex((item) => item.propositionId === pid);
      if (idx === -1) {
        throw makeError('WRITE_OUT_OF_SCOPE', `命题 ${pid} 不在当前研究队列中`, {
          operation: 'queue.remove',
          reason: 'not_in_queue',
        }, 422);
      }
      const after = before.filter((item) => item.propositionId !== pid);
      next.queues[ownerId] = after;
      change = { kind: 'queue', before, after };
    } else if (command.kind === 'queue.reorder') {
      const before = structuredClone(next.queues[ownerId] || []);
      const incoming = (command.propositionIds || []).map((id) => normalizeId(String(id)));
      const uniqueIncoming = new Set(incoming);
      if (incoming.length !== before.length || uniqueIncoming.size !== before.length) {
        throw makeError('WRITE_OUT_OF_SCOPE', 'queue.reorder 必须提交当前队列成员的完整且无重复排列', {
          operation: 'queue.reorder',
          reason: 'permutation_mismatch',
        }, 422);
      }
      const byId = new Map(before.map((item) => [item.propositionId, item]));
      for (const pid of incoming) {
        if (!byId.has(pid)) {
          throw makeError('WRITE_OUT_OF_SCOPE', `queue.reorder 含非当前队列成员：${pid}`, {
            operation: 'queue.reorder',
            reason: 'foreign_member',
          }, 422);
        }
      }
      const sameOrder = incoming.every((pid, i) => pid === before[i].propositionId);
      if (sameOrder) {
        throw makeError('WRITE_OUT_OF_SCOPE', '队列顺序未发生变化', {
          operation: 'queue.reorder',
          reason: 'noop_reorder',
        }, 422);
      }
      const after = incoming.map((pid) => byId.get(pid));
      next.queues[ownerId] = after;
      change = { kind: 'queue', before, after };
    } else if (command.kind === 'proposition.transition') {
      const pid = normalizeId(command.propositionId);
      const prop = catalogService.propositionsById.get(pid);
      if (!prop) {
        throw makeError('UNKNOWN_ID', `命题编号未登记：${command.propositionId}`, { kind: 'proposition', id: pid }, 404);
      }
      const to = String(command.to || '').trim().toLowerCase();
      if (!STATUSES.includes(to)) {
        throw makeError('WRITE_OUT_OF_SCOPE', `非法目标状态：${command.to}`, {
          operation: 'proposition.transition',
          reason: 'invalid_target_status',
        }, 422);
      }
      const before = structuredClone(catalogService.effectiveState(prop, next.propositionStates));
      const allowed = ALLOWED_TRANSITIONS[before.status] || [];
      if (!allowed.includes(to)) {
        throw makeError('WRITE_OUT_OF_SCOPE', `不允许从「${before.status}」直接流转到「${to}」`, {
          operation: 'proposition.transition',
          reason: 'illegal_state_edge',
          from: before.status,
          to,
          allowed,
        }, 422);
      }
      const cleanRef = validateRef(to, command.ref);
      const after = {
        status: to,
        ref: cleanRef,
        lastChange: { who, when, why },
      };
      const eventId = idGen();
      next.propositionStates[pid] = { propositionId: pid, state: after, lastEventId: eventId };
      change = { kind: 'status', propositionId: pid, before, after };
      next._pendingEventId = eventId;
    } else {
      throw makeError('WRITE_OUT_OF_SCOPE', `未支持的写入操作：${String(command?.kind)}`, {
        operation: String(command?.kind || 'unknown'),
        reason: 'unsupported_operation',
      }, 422);
    }

    const eventId = next._pendingEventId || idGen();
    delete next._pendingEventId;
    const newRevision = state.revision + 1;
    next.revision = newRevision;
    const auditEvent = {
      eventId,
      requestId,
      revision: newRevision,
      catalog: { ...catalogService.catalogKey },
      who,
      when,
      why,
      operation: command.kind,
      change,
    };
    next.auditEvents.push(auditEvent);
    next.idempotency[idemKey] = { requestHash, eventId };

    // 4. 单次原子落盘（可注入故障验证零部分写）
    if (typeof hooks.beforeCommit === 'function') {
      hooks.beforeCommit({ next, filePath });
    }
    try {
      writeAtomicJson(filePath, next);
    } catch (err) {
      throw makeError('ROADMAP_UNAVAILABLE', `状态持久化失败：${err.message}`, {
        component: 'storage',
        retryable: true,
      }, 503);
    }
    if (typeof hooks.afterCommit === 'function') {
      hooks.afterCommit({ event: auditEvent, filePath });
    }

    return {
      catalog: catalogService.catalogKey,
      revision: newRevision,
      data: {
        eventId,
        replayed: false,
        change,
      },
    };
  }

  return Object.freeze({
    filePath,
    snapshot,
    listAudit,
    commitMutation,
  });
}
