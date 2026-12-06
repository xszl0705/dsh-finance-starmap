/**
 * 金融星图面板宿主入口（Cordis 插件）。
 *
 * 将命题宇宙只读查询与带审计的写动作挂接在 DSH 原生 connection.fetch 认证栅栏之后。
 * 无原生连接栅栏时拒绝挂载裸路由，保障权限边界且不阻塞模式内 11 个金融工具正常运行。
 */
import { getDefaultCatalogService } from '../../../src/roadmap-catalog.mjs';
import { createRoadmapStore, defaultStateFilePath } from './storage.mjs';
import { createRoadmapApi } from './routes.mjs';

export const name = 'finance-starmap-panel';
export const inject = ['connection'];

export async function apply(ctx, config = {}) {
  const connection = ctx?.get?.('connection') ?? ctx?.connection;
  if (!connection || !connection.fetch || typeof connection.fetch.register !== 'function') {
    ctx?.logger?.warn?.('[finance-starmap-panel] 宿主未提供 connection.fetch 栅栏，跳过星图面板路由注册');
    return () => {};
  }

  const stateFilePath = typeof config?.stateFilePath === 'string' && config.stateFilePath.trim()
    ? config.stateFilePath.trim()
    : defaultStateFilePath();

  let storeCache = null;
  let storeCatalogKey = null;

  const getStore = (catalog) => {
    const keyStr = JSON.stringify(catalog.catalogKey);
    if (!storeCache || storeCatalogKey !== keyStr) {
      storeCache = createRoadmapStore({ catalogService: catalog, filePath: stateFilePath });
      storeCatalogKey = keyStr;
    }
    return storeCache;
  };

  const api = createRoadmapApi({
    getCatalog: () => getDefaultCatalogService(),
    getStore,
  });

  const disposers = [];
  for (const route of api.routeDefs()) {
    disposers.push(connection.fetch.register(route));
  }

  const dispose = () => {
    for (const off of disposers.splice(0)) {
      try { off?.(); } catch { /* 随 fiber 卸载 */ }
    }
  };
  if (typeof ctx.effect === 'function') {
    try { ctx.effect(() => dispose, 'finance-starmap-panel: routes'); } catch { /* noop */ }
  }
  ctx?.logger?.info?.(`[finance-starmap-panel] 星图面板 API 已挂载（${Object.keys(api.paths).length} 条受保护路由）`);
  return dispose;
}
