/**
 * 金融星图宿主 HTTP 路由工厂（纯函数，挂接 ctx.connection.fetch.register，无 DSH 宿主亦可直接单测）。
 *
 * 精确路径设计（适配 DSH connection.fetch.register 精确路径匹配）：
 *  - GET  /api/finance-starmap/v1/bootstrap
 *  - GET  /api/finance-starmap/v1/propositions
 *  - GET  /api/finance-starmap/v1/proposition?id=...
 *  - GET  /api/finance-starmap/v1/gate?id=...
 *  - GET  /api/finance-starmap/v1/experiment?id=...
 *  - GET  /api/finance-starmap/v1/queue
 *  - GET  /api/finance-starmap/v1/summary?id=...&id=...
 *  - GET  /api/finance-starmap/v1/audit?limit=...
 *  - POST /api/finance-starmap/v1/mutate
 *
 * 星图 v2.0 分析星图（Wave 3 增量，全部只读 GET/HEAD，响应体零本机绝对路径）：
 *  - GET  /api/finance-starmap/v1/analysis/topology
 *  - GET  /api/finance-starmap/v1/analysis/activate?route=&intent=&symbol=&signals=&depth=
 *  - GET  /api/finance-starmap/v1/analysis/collide?from=STAR-A&to=STAR-B
 */
import { compareCatalogKeys, makeError } from '../../../src/roadmap-catalog.mjs';
import { activateStarmap, collideStars, summarizeStarmapTopology } from '../../../src/starmap-engine.mjs';
import { executeRoadmapAction } from './actions.mjs';

export const API_BASE = '/api/finance-starmap/v1';

export const API_PATHS = Object.freeze({
  bootstrap: `${API_BASE}/bootstrap`,
  propositions: `${API_BASE}/propositions`,
  proposition: `${API_BASE}/proposition`,
  gate: `${API_BASE}/gate`,
  experiment: `${API_BASE}/experiment`,
  queue: `${API_BASE}/queue`,
  summary: `${API_BASE}/summary`,
  audit: `${API_BASE}/audit`,
  mutate: `${API_BASE}/mutate`,
  analysisTopology: `${API_BASE}/analysis/topology`,
  analysisActivate: `${API_BASE}/analysis/activate`,
  analysisCollide: `${API_BASE}/analysis/collide`,
});

/** 分析星图三态路由（只读）集合，供 handle 与 routeDefs 共用。 */
const ANALYSIS_PATHS = Object.freeze([
  API_PATHS.analysisTopology,
  API_PATHS.analysisActivate,
  API_PATHS.analysisCollide,
]);

const ANALYSIS_DEPTHS = Object.freeze(['quick', 'standard', 'deep']);

function jsonResponse(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...extraHeaders,
    },
  });
}

function errorResponse(err) {
  const status = Number.isInteger(err?.httpStatus) ? err.httpStatus : 500;
  const code = typeof err?.code === 'string' ? err.code : 'ROADMAP_UNAVAILABLE';
  const message = typeof err?.message === 'string' ? err.message : '星图服务异常';
  const details = err?.details && typeof err.details === 'object' ? err.details : {};
  return jsonResponse(status, { ok: false, error: { code, message, details } });
}

function extractPeerIdentity(peer) {
  const rawId = peer?.id || peer?.userId || peer?.subject || peer?.clientId || peer?.role || 'desktop-owner';
  const role = peer?.role || 'owner';
  const isOwner = role === 'owner' || role === 'local' || !peer?.role;
  return {
    who: String(rawId),
    ownerId: String(rawId),
    permissions: {
      writeQueue: Boolean(isOwner),
      writeStatus: Boolean(isOwner),
    },
  };
}

/** 校验客户端附带的目录三元组请求头（bootstrap 外可选传入；若传入任意一项则须完整匹配）。 */
function assertClientTripleHeaders(request, catalogKey) {
  const v = request.headers.get('x-roadmap-version');
  const s = request.headers.get('x-roadmap-source-sha256');
  const c = request.headers.get('x-roadmap-catalog-sha256');
  if (v === null && s === null && c === null) return;
  const mismatch = compareCatalogKeys(catalogKey, {
    version: v,
    sourceSha256: s,
    catalogSha256: c,
  }, 'client');
  if (mismatch) throw mismatch;
}

/** 抹掉错误文本里的本机绝对路径（Windows 盘符 / UNC / POSIX 多级目录），只保留文件名与错误码。 */
function sanitizeMessage(raw) {
  return String(raw ?? '')
    .replace(/[A-Za-z]:\\[^\s'"`,;]*/g, '[path]')
    .replace(/\\\\[^\s'"`,;]+/g, '[path]')
    .replace(/\/(?:[\w.$-]+\/){2,}[\w.$-]+/g, '[path]');
}

function sanitizeDetails(details) {
  if (!details || typeof details !== 'object') return {};
  const out = {};
  for (const [key, value] of Object.entries(details)) {
    out[key] = typeof value === 'string' ? sanitizeMessage(value) : value;
  }
  return out;
}

/** 分析星图错误 → HTTP 状态映射：缺参数/自我对撞 400、未知星点 404、其余 500；文本一律脱敏。 */
function analysisErrorResponse(err) {
  const code = typeof err?.code === 'string' ? err.code : 'STARMAP_UNAVAILABLE';
  const status = Number.isInteger(err?.httpStatus)
    ? err.httpStatus
    : (code === 'UNKNOWN_STAR_ID' || code === 'UNKNOWN_ID'
      ? 404
      : (code === 'INVALID_ARGUMENT' || code === 'INVALID_COLLISION' ? 400 : 500));
  return jsonResponse(status, {
    ok: false,
    error: {
      code,
      message: sanitizeMessage(err?.message || '星图分析服务异常'),
      details: sanitizeDetails(err?.details),
    },
  });
}

/** 解析 `signals=a,b,c` → 去重去空数组；同时容忍重复 query（signals=a&signals=b）。 */
function parseSignals(url) {
  const raw = [...url.searchParams.getAll('signals')].join(',');
  return [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
}

function parseDepth(url) {
  const raw = (url.searchParams.get('depth') || '').trim().toLowerCase();
  return ANALYSIS_DEPTHS.includes(raw) ? raw : 'standard';
}

/** 处理三条只读分析路由；返回 { status, body } 或抛错交给 analysisErrorResponse。 */
function buildAnalysisPayload(pathname, url) {
  if (pathname === API_PATHS.analysisTopology) {
    return summarizeStarmapTopology();
  }

  if (pathname === API_PATHS.analysisActivate) {
    const intent = url.searchParams.get('intent') || '';
    const route = url.searchParams.get('route') || null;
    const symbol = url.searchParams.get('symbol') || null;
    return activateStarmap({
      intent,
      route,
      symbol,
      signals: parseSignals(url),
      depth: parseDepth(url),
    });
  }

  // analysisCollide
  const from = (url.searchParams.get('from') || '').trim();
  const to = (url.searchParams.get('to') || '').trim();
  if (!from || !to) {
    throw makeError('INVALID_ARGUMENT', 'collide 需要同时提供 from 与 to 两个星点 ID', {
      field: !from ? 'from' : 'to',
      reason: 'required',
    }, 400);
  }
  return collideStars(from, to);
}

export function createRoadmapApi({ getCatalog, getStore, resolveIdentity = extractPeerIdentity }) {  async function handle(request, peer) {
    let url;
    try {
      url = new URL(request.url, 'http://dsh.internal');
    } catch {
      return errorResponse(makeError('INVALID_ARGUMENT', '非法请求地址', { field: 'url', reason: 'malformed' }, 400));
    }

    const pathname = url.pathname;
    const method = (request.method || 'GET').toUpperCase();

    try {
      // 星图 v2.0 分析路由：只读、独立于命题宇宙目录服务（不触碰 store，零写副作用）
      if (ANALYSIS_PATHS.includes(pathname)) {
        if (method !== 'GET' && method !== 'HEAD') {
          return jsonResponse(405, {
            ok: false,
            error: { code: 'INVALID_ARGUMENT', message: '分析星图接口仅支持 GET/HEAD', details: { field: 'method', reason: 'method_not_allowed' } },
          }, { allow: 'GET, HEAD' });
        }
        let payload;
        try {
          payload = buildAnalysisPayload(pathname, url);
        } catch (err) {
          return analysisErrorResponse(err);
        }
        if (method === 'HEAD') {
          return new Response(null, { status: 200, headers: { 'cache-control': 'no-store' } });
        }
        return jsonResponse(200, { ok: true, data: payload });
      }

      const catalog = getCatalog();
      const store = getStore(catalog);
      const idObj = resolveIdentity(peer, request);

      if (pathname === API_PATHS.mutate) {
        if (method !== 'POST') {
          return jsonResponse(405, {
            ok: false,
            error: { code: 'INVALID_ARGUMENT', message: 'mutate 接口仅支持 POST', details: { field: 'method', reason: 'method_not_allowed' } },
          }, { allow: 'POST' });
        }
        let body;
        try {
          body = await request.json();
        } catch {
          throw makeError('INVALID_ARGUMENT', '请求体必须是合法 JSON', { field: 'body', reason: 'invalid_json' }, 400);
        }
        const res = executeRoadmapAction({
          body,
          identity: idObj,
          permissions: idObj.permissions,
          catalogService: catalog,
          store,
        });
        return jsonResponse(200, { ok: true, ...res });
      }

      if (method !== 'GET' && method !== 'HEAD') {
        return jsonResponse(405, {
          ok: false,
          error: { code: 'INVALID_ARGUMENT', message: '只读接口仅支持 GET/HEAD', details: { field: 'method', reason: 'method_not_allowed' } },
        }, { allow: 'GET, HEAD' });
      }

      if (pathname === API_PATHS.bootstrap) {
        const snap = store.snapshot(idObj.ownerId);
        const body = {
          ok: true,
          catalog: catalog.catalogKey,
          revision: snap.revision,
          data: {
            mode: {
              id: 'finance-research-academic',
              name: '金融星图模式',
              version: '0.5.0',
            },
            counts: catalog.counts,
            statusCounts: catalog.statusCounts(snap.propositionStates),
            galaxies: catalog.galaxies,
            tracks: catalog.tracks,
            axes: catalog.axes,
            gates: catalog.gates.map((g) => ({
              id: g.id,
              question: g.question,
              decision: g.decision ?? null,
              branchCount: (g.branches || []).length,
            })),
            experiments: catalog.experiments.map((e) => ({
              id: e.id,
              title: e.title,
              proposition: e.proposition,
              verdict: e.verdict,
              track: e.track,
              branchCount: (e.branches || []).length,
            })),
            permissions: idObj.permissions,
          },
        };
        return method === 'HEAD' ? new Response(null, { status: 200, headers: { 'cache-control': 'no-store' } }) : jsonResponse(200, body);
      }

      // 其余只读接口校验三元组头（若提供）
      assertClientTripleHeaders(request, catalog.catalogKey);

      if (pathname === API_PATHS.propositions) {
        const snap = store.snapshot(idObj.ownerId);
        const data = catalog.queryPropositions({
          q: url.searchParams.get('q') ?? undefined,
          kind: url.searchParams.get('kind') ?? undefined,
          galaxy: url.searchParams.get('galaxy') ?? undefined,
          status: url.searchParams.get('status') ?? undefined,
          track: url.searchParams.get('track') ?? undefined,
          stage: url.searchParams.get('stage') ?? undefined,
          page: url.searchParams.get('page') ?? undefined,
          pageSize: url.searchParams.get('pageSize') ?? undefined,
        }, snap.propositionStates);
        return jsonResponse(200, { ok: true, catalog: catalog.catalogKey, revision: snap.revision, data });
      }

      if (pathname === API_PATHS.proposition) {
        const id = url.searchParams.get('id');
        if (!id) throw makeError('INVALID_ARGUMENT', '缺少 id 参数', { field: 'id', reason: 'required' }, 400);
        const snap = store.snapshot(idObj.ownerId);
        const queueSet = new Set(snap.queue.map((q) => q.propositionId));
        const data = catalog.getPropositionDetail(id, snap.propositionStates, queueSet);
        return jsonResponse(200, { ok: true, catalog: catalog.catalogKey, revision: snap.revision, data });
      }

      if (pathname === API_PATHS.gate) {
        const id = url.searchParams.get('id');
        if (!id) throw makeError('INVALID_ARGUMENT', '缺少 id 参数', { field: 'id', reason: 'required' }, 400);
        const snap = store.snapshot(idObj.ownerId);
        const data = catalog.getGateDetail(id);
        return jsonResponse(200, { ok: true, catalog: catalog.catalogKey, revision: snap.revision, data });
      }

      if (pathname === API_PATHS.experiment) {
        const id = url.searchParams.get('id');
        if (!id) throw makeError('INVALID_ARGUMENT', '缺少 id 参数', { field: 'id', reason: 'required' }, 400);
        const snap = store.snapshot(idObj.ownerId);
        const data = catalog.getExperimentDetail(id);
        return jsonResponse(200, { ok: true, catalog: catalog.catalogKey, revision: snap.revision, data });
      }

      if (pathname === API_PATHS.queue) {
        const snap = store.snapshot(idObj.ownerId);
        const items = snap.queue
          .map((entry) => {
            const prop = catalog.propositionsById.get(entry.propositionId);
            if (!prop) return null;
            return {
              propositionId: entry.propositionId,
              addedAt: entry.addedAt,
              proposition: catalog.toSummary(prop, snap.propositionStates),
            };
          })
          .filter(Boolean);
        return jsonResponse(200, { ok: true, catalog: catalog.catalogKey, revision: snap.revision, data: { items } });
      }

      if (pathname === API_PATHS.summary) {
        const ids = url.searchParams.getAll('id');
        const snap = store.snapshot(idObj.ownerId);
        const data = catalog.buildSummary(ids, snap.propositionStates, snap.revision);
        return jsonResponse(200, { ok: true, catalog: catalog.catalogKey, revision: snap.revision, data });
      }

      if (pathname === API_PATHS.audit) {
        const limit = url.searchParams.get('limit') ?? '30';
        const snap = store.snapshot(idObj.ownerId);
        const events = store.listAudit(Number(limit));
        return jsonResponse(200, { ok: true, catalog: catalog.catalogKey, revision: snap.revision, data: { events } });
      }

      return errorResponse(makeError('UNKNOWN_ID', '未注册的星图路由', { kind: 'route', id: pathname }, 404));
    } catch (err) {
      return errorResponse(err);
    }
  }

  return Object.freeze({
    paths: API_PATHS,
    handle,
    routeDefs() {
      const readRoutes = [
        API_PATHS.bootstrap,
        API_PATHS.propositions,
        API_PATHS.proposition,
        API_PATHS.gate,
        API_PATHS.experiment,
        API_PATHS.queue,
        API_PATHS.summary,
        API_PATHS.audit,
        API_PATHS.analysisTopology,
        API_PATHS.analysisActivate,
        API_PATHS.analysisCollide,
      ].map((routePath) => ({
        path: routePath,
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: (request, peer) => handle(request, peer),
      }));

      const mutateRoute = {
        path: API_PATHS.mutate,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: (request, peer) => handle(request, peer),
      };

      return [...readRoutes, mutateRoute];
    },
  });
}
