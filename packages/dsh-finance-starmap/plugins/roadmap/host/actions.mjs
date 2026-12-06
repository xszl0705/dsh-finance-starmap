/**
 * 金融星图宿主写动作校验器（finance-roadmap.mutate）。
 *
 * 安全约束：
 *  - 严格白名单字段，拒绝客户端伪造 who / when / ownerId 或提交文件路径；
 *  - 校验目录三元组（client 与 host 失配返回 CATALOG_VERSION_MISMATCH）；
 *  - 校验 requestId（UUID/非空标识）、expectedRevision（非负整数）、why（trim 后 1–500 字符）；
 *  - 校验权限（writeQueue / writeStatus）。
 */
import { compareCatalogKeys, makeError } from '../../../src/roadmap-catalog.mjs';

const TOP_LEVEL_KEYS = new Set(['requestId', 'catalog', 'expectedRevision', 'why', 'command']);
const FORBIDDEN_IDENTITY_KEYS = new Set(['who', 'when', 'ownerId', 'owner', 'path', 'filePath']);

const COMMAND_KEYS = Object.freeze({
  'queue.add': new Set(['kind', 'propositionId']),
  'queue.remove': new Set(['kind', 'propositionId']),
  'queue.reorder': new Set(['kind', 'propositionIds']),
  'proposition.transition': new Set(['kind', 'propositionId', 'to', 'ref']),
});

const REF_KEYS = new Set(['kind', 'label']);

function assertPlainObject(val, field) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    throw makeError('INVALID_ARGUMENT', `${field} 必须是 JSON 对象`, { field, reason: 'not_object' }, 400);
  }
}

export function executeRoadmapAction({ body, identity, permissions, catalogService, store }) {
  assertPlainObject(body, 'body');

  for (const key of Object.keys(body)) {
    if (FORBIDDEN_IDENTITY_KEYS.has(key)) {
      throw makeError('WRITE_OUT_OF_SCOPE', `禁止客户端提交宿主字段：${key}`, {
        operation: String(body?.command?.kind || 'mutate'),
        reason: `forbidden_field_${key}`,
      }, 422);
    }
    if (!TOP_LEVEL_KEYS.has(key)) {
      throw makeError('INVALID_ARGUMENT', `未声明字段：${key}`, { field: key, reason: 'unknown_field' }, 400);
    }
  }

  // 三元组校验
  const mismatch = compareCatalogKeys(catalogService.catalogKey, body.catalog, 'client');
  if (mismatch) throw mismatch;

  // requestId
  const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
  if (!requestId || requestId.length > 128 || !/^[A-Za-z0-9._:-]+$/u.test(requestId)) {
    throw makeError('INVALID_ARGUMENT', 'requestId 必须是合法的非空标识（如 UUID）', {
      field: 'requestId',
      reason: 'invalid_request_id',
    }, 400);
  }

  // expectedRevision
  if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0) {
    throw makeError('INVALID_ARGUMENT', 'expectedRevision 必须是非负整数', {
      field: 'expectedRevision',
      reason: 'invalid_revision',
    }, 400);
  }

  // why
  const why = typeof body.why === 'string' ? body.why.trim() : '';
  if (!why || why.length > 500) {
    throw makeError('INVALID_ARGUMENT', 'why 必填，trim 后长度须为 1–500 字符', {
      field: 'why',
      reason: 'invalid_why_length',
    }, 400);
  }

  // command
  assertPlainObject(body.command, 'command');
  const kind = body.command.kind;
  if (typeof kind !== 'string' || !Object.hasOwn(COMMAND_KEYS, kind)) {
    throw makeError('WRITE_OUT_OF_SCOPE', `未授权或不支持的写命令：${String(kind)}`, {
      operation: String(kind || 'unknown'),
      reason: 'unsupported_command',
    }, 422);
  }
  const allowedCmdKeys = COMMAND_KEYS[kind];
  for (const key of Object.keys(body.command)) {
    if (FORBIDDEN_IDENTITY_KEYS.has(key)) {
      throw makeError('WRITE_OUT_OF_SCOPE', `命令中禁止字段：${key}`, {
        operation: kind,
        reason: `forbidden_field_${key}`,
      }, 422);
    }
    if (!allowedCmdKeys.has(key)) {
      throw makeError('WRITE_OUT_OF_SCOPE', `命令 ${kind} 包含越界字段：${key}`, {
        operation: kind,
        reason: `unknown_command_field_${key}`,
      }, 422);
    }
  }

  // 权限检查
  if (kind.startsWith('queue.')) {
    if (!permissions?.writeQueue) {
      throw makeError('FORBIDDEN', '当前身份无队列写入权限', { capability: 'writeQueue' }, 403);
    }
  } else if (kind === 'proposition.transition') {
    if (!permissions?.writeStatus) {
      throw makeError('FORBIDDEN', '当前身份无命题状态编辑权限', { capability: 'writeStatus' }, 403);
    }
    if (body.command.ref !== undefined && body.command.ref !== null) {
      assertPlainObject(body.command.ref, 'command.ref');
      for (const rk of Object.keys(body.command.ref)) {
        if (!REF_KEYS.has(rk)) {
          throw makeError('WRITE_OUT_OF_SCOPE', `ref 包含非法字段：${rk}`, {
            operation: kind,
            reason: `unknown_ref_field_${rk}`,
          }, 422);
        }
      }
    }
  }

  // 参数类型预检
  if (kind === 'queue.add' || kind === 'queue.remove' || kind === 'proposition.transition') {
    if (typeof body.command.propositionId !== 'string' || !body.command.propositionId.trim()) {
      throw makeError('INVALID_ARGUMENT', 'propositionId 必须为非空字符串', {
        field: 'command.propositionId',
        reason: 'invalid_proposition_id',
      }, 400);
    }
  }
  if (kind === 'queue.reorder') {
    if (!Array.isArray(body.command.propositionIds)) {
      throw makeError('INVALID_ARGUMENT', 'propositionIds 必须是字符串数组', {
        field: 'command.propositionIds',
        reason: 'invalid_proposition_ids',
      }, 400);
    }
  }

  return store.commitMutation({
    who: identity.who,
    ownerId: identity.ownerId,
    requestId,
    expectedRevision: body.expectedRevision,
    why,
    command: body.command,
  });
}
