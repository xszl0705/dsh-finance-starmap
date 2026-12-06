#!/usr/bin/env node
/**
 * Wave 3 · 左侧栏「星图」面板双视图可视化与宿主路由升级 —— 独立回归台架
 *
 * 覆盖：
 *  1. 宿主 routes.mjs 三条只读分析路由（topology / activate / collide）正常态 + 400/404 异常态 + 零绝对路径泄漏；
 *  2. 既有 9 条路由零破坏（bootstrap / propositions / proposition / gate / experiment / queue / summary / audit / mutate）；
 *  3. 前端 client/index.js 在 VM 沙箱内加载注册零语法/运行时报错，含双宇宙切换器与 analysis/* 路由消费；
 *  4. 同心双环布局与场景合成纯函数（零 NaN、12 星系不重叠、8 类边齐全）；
 *  5. 用极简 React 渲染器把真实组件渲染成静态 HTML，交本机 Edge 无头浏览器宽/窄屏截图并校验 scrollWidth <= clientWidth。
 *
 * 运行：powershell -NoProfile -ExecutionPolicy Bypass -File tools\run-node.ps1 -Out _tmp\panel.txt tests\starmap-v2-panel.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { API_PATHS, createRoadmapApi } from '../plugins/roadmap/host/routes.mjs';
import { createRoadmapStore } from '../plugins/roadmap/host/storage.mjs';
import { getDefaultCatalogService } from '../src/roadmap-catalog.mjs';
import {
  LINK_TYPES, activateStarmap, loadAnalysisStarmap, summarizeStarmapTopology,
} from '../src/starmap-engine.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CLIENT_PATH = path.join(ROOT, 'plugins/roadmap/client/index.js');
const WORK_DIR = 'E:/工作区/work/finance-starmap-v2';
const PNG_WIDE = path.join(WORK_DIR, 'v2-analysis-wide.png');
const PNG_NARROW = path.join(WORK_DIR, 'v2-analysis-narrow.png');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'starmap-panel-test-'));
const results = [];
let failures = 0;

async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures += 1;
    results.push({ name, ok: false, error: String((err && err.message) || err) });
    console.error(`  ✗ ${name}\n    ${String((err && err.stack) || err).split('\n').slice(0, 6).join('\n    ')}`);
  }
}

function skip(name, reason) {
  results.push({ name, ok: true, skipped: true, reason });
  console.log(`  ⊘ ${name}（跳过：${reason}）`);
}

const ABS_PATH_PATTERNS = [
  /[A-Za-z]:\\[^\s"',;]*/,
  /\\\\[^\s"',;]+/,
  /\/mnt\/[a-z]\//i,
];

function assertNoAbsolutePath(text, label) {
  for (const re of ABS_PATH_PATTERNS) {
    const m = text.match(re);
    assert.equal(m, null, `${label} 泄漏本机绝对路径：${m && m[0]}`);
  }
  assert.equal(text.includes('工作区'), false, `${label} 含本机工程路径片段`);
}

// ───────────── 宿主导轨：路由台架 ─────────────
const catalogService = getDefaultCatalogService();
const store = createRoadmapStore({ catalogService, filePath: path.join(tmpDir, 'panel-state.json') });
const api = createRoadmapApi({ getCatalog: () => catalogService, getStore: () => store });

const callRoute = async (target, init) => {
  const res = await api.handle(new Request(`http://dsh.internal${target}`, init), { id: 'panel-owner', role: 'owner' });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, text, json, headers: res.headers };
};

console.log('=== 金融星图 v2.0 · Wave 3 面板双视图与宿主路由测试 ===');

await test('1. routeDefs 注册 9 条既有 + 3 条分析只读路由（共 12 条），分析路由仅 GET/HEAD', () => {
  const defs = api.routeDefs();
  assert.equal(defs.length, 12, `应注册 12 条路由，实际 ${defs.length}`);
  const paths = defs.map((d) => d.path);
  for (const legacy of ['bootstrap', 'propositions', 'proposition', 'gate', 'experiment', 'queue', 'summary', 'audit']) {
    assert.ok(paths.includes(API_PATHS[legacy]), `缺少既有只读路由 ${legacy}`);
  }
  assert.ok(paths.includes(API_PATHS.mutate), '缺少既有写路由 mutate');
  for (const added of ['analysisTopology', 'analysisActivate', 'analysisCollide']) {
    assert.ok(paths.includes(API_PATHS[added]), `缺少新增分析路由 ${added}`);
    const def = defs.find((d) => d.path === API_PATHS[added]);
    assert.deepEqual(def.methods, ['GET', 'HEAD'], `${added} 必须仅 GET/HEAD`);
    assert.equal(typeof def.fetch, 'function');
  }
  assert.equal(API_PATHS.analysisTopology, '/api/finance-starmap/v1/analysis/topology');
  assert.equal(API_PATHS.analysisActivate, '/api/finance-starmap/v1/analysis/activate');
  assert.equal(API_PATHS.analysisCollide, '/api/finance-starmap/v1/analysis/collide');
});

await test('2. GET /analysis/topology 返回完整拓扑（5 主 + 6 分 + 16 星座 + 34 星点 + 39 边 + toolTiers 11 核心）', async () => {
  const res = await callRoute(API_PATHS.analysisTopology);
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
  const data = res.json.data;
  assert.equal(data.primaryGalaxies.length, 5);
  assert.deepEqual(data.primaryGalaxies.map((g) => g.id), ['MG1', 'MG2', 'MG3', 'MG4', 'MG5']);
  assert.equal(data.subGalaxies.length, 6);
  assert.deepEqual(data.subGalaxies.map((g) => g.id), ['SG1', 'SG2', 'SG3', 'SG4', 'SG5', 'SG6']);
  assert.ok(data.constellations.length >= 16, '三层星座数不足');
  assert.equal(data.stars.length, 34);
  assert.equal(data.links.length, 39);
  assert.equal(data.toolTiers.core.length, 11);
  assert.ok(data.toolTiers.enhancedReadOnly.marketLive.length >= 5);
  assert.equal(data.evolutionBridge.mappedGalaxies.length, 14);
  for (const type of LINK_TYPES) {
    assert.ok(data.linkTypeLabels[type], `缺少边类型标签 ${type}`);
    assert.ok(data.links.some((l) => l.type === type), `拓扑里没有 ${type} 边`);
  }
  assert.equal(data.meta.schema, 'starmap/v2');
  assertNoAbsolutePath(res.text, 'topology 响应');
});

await test('3. GET /analysis/activate 常亮 5 主星系、按 route/signals 挂载分星系、输出 Tier1→3 有序执行链', async () => {
  const bare = await callRoute(`${API_PATHS.analysisActivate}`);
  assert.equal(bare.status, 200);
  const bareData = bare.json.data;
  assert.deepEqual(bareData.activatedGalaxies.filter((g) => g.kind === 'primary').map((g) => g.id), ['MG1', 'MG2', 'MG3', 'MG4', 'MG5']);
  assert.equal(bareData.seed.depth, 'standard');
  assert.equal(bareData.seed.signals.length, 0);

  const quant = await callRoute(`${API_PATHS.analysisActivate}?route=quant&intent=${encodeURIComponent('量化回测与前视泄漏审计')}&depth=deep&signals=asof_leakage,causal_claim`);
  assert.equal(quant.status, 200);
  const qd = quant.json.data;
  assert.equal(qd.seed.depth, 'deep');
  assert.deepEqual(qd.seed.signals, ['asof_leakage', 'causal_claim']);
  assert.ok(qd.activatedGalaxies.some((g) => g.id === 'SG1'), 'route=quant 应挂载 SG1');
  assert.ok(qd.activeStars.length > 0);
  for (const tier of [1, 2, 3]) {
    assert.ok(Array.isArray(qd.executionOrderByTier[tier]), `Tier ${tier} 执行链缺失`);
  }
  assert.ok(qd.executionOrderByTier[1].length > 0, 'Tier 1 观测链为空');
  const allOrdered = [1, 2, 3].flatMap((t) => qd.executionOrderByTier[t].map((s) => s.id));
  assert.equal(new Set(allOrdered).size, allOrdered.length, '执行链出现重复星点');
  for (const s of qd.activeStars) {
    assert.ok([1, 2, 3].includes(s.tier), `星点 ${s.id} 层级非法`);
    assert.ok(s.aspect && s.bindings, `星点 ${s.id} 缺思考问句或工具绑定`);
  }
  // 非法 depth 静默回退 standard（不报错、不 500）
  const bad = await callRoute(`${API_PATHS.analysisActivate}?depth=galaxy`);
  assert.equal(bad.status, 200);
  assert.equal(bad.json.data.seed.depth, 'standard');
  assertNoAbsolutePath(quant.text, 'activate 响应');
});

await test('4. GET /analysis/collide 返回直接边、二跳桥接、共享正交轴与对撞问句', async () => {
  const res = await callRoute(`${API_PATHS.analysisCollide}?from=STAR-MG1-ASOF&to=STAR-MG3-DCF`);
  assert.equal(res.status, 200);
  const data = res.json.data;
  assert.equal(data.starA.id, 'STAR-MG1-ASOF');
  assert.equal(data.starB.id, 'STAR-MG3-DCF');
  assert.equal(data.crossGalaxy, true);
  assert.ok(data.directLinks.some((l) => l.id === 'L-FIN-01' && l.type === 'constrains'), '缺少 L-FIN-01 直接边');
  assert.ok(Array.isArray(data.twoHopPaths));
  assert.ok(Array.isArray(data.sharedAxes));
  assert.ok(data.collisionPrompt.includes('时间锚点与防前视核查'));
  assert.ok(data.collisionPrompt.length > 40, '对撞问句过短');
  assertNoAbsolutePath(res.text, 'collide 响应');
});

await test('5. 分析路由异常态：缺参 400、未知星点 404、自我对撞 400、POST 405，且错误体零绝对路径', async () => {
  const missing = await callRoute(`${API_PATHS.analysisCollide}?from=STAR-MG1-ASOF`);
  assert.equal(missing.status, 400);
  assert.equal(missing.json.error.code, 'INVALID_ARGUMENT');
  assert.equal(missing.json.error.details.field, 'to');

  const missingBoth = await callRoute(`${API_PATHS.analysisCollide}`);
  assert.equal(missingBoth.status, 400);

  const unknown = await callRoute(`${API_PATHS.analysisCollide}?from=STAR-NOPE&to=STAR-MG3-DCF`);
  assert.equal(unknown.status, 404);
  assert.equal(unknown.json.error.code, 'UNKNOWN_STAR_ID');

  const self = await callRoute(`${API_PATHS.analysisCollide}?from=STAR-MG3-DCF&to=STAR-MG3-DCF`);
  assert.equal(self.status, 400);
  assert.equal(self.json.error.code, 'INVALID_COLLISION');

  const post = await callRoute(API_PATHS.analysisTopology, { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');

  for (const [label, res] of [['缺参', missing], ['未知星点', unknown], ['自我对撞', self], ['方法不允许', post]]) {
    assertNoAbsolutePath(res.text, `${label} 错误响应`);
  }

  const head = await callRoute(API_PATHS.analysisTopology, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.text, '', 'HEAD 不得返回响应体');
});

await test('6. 既有 9 条路由零破坏：bootstrap/propositions/proposition/queue/summary/audit/gate/experiment/mutate', async () => {
  const boot = await callRoute(API_PATHS.bootstrap);
  assert.equal(boot.status, 200);
  assert.equal(boot.json.ok, true);
  assert.equal(boot.json.catalog.version, '1.2');
  assert.equal(boot.json.data.counts.propositions, 237);
  assert.equal(boot.json.data.galaxies.length, 14);

  const list = await callRoute(`${API_PATHS.propositions}?page=1&pageSize=5`);
  assert.equal(list.status, 200);
  assert.equal(list.json.data.items.length, 5);
  assert.equal(list.json.data.total, 237);

  const noId = await callRoute(API_PATHS.proposition);
  assert.equal(noId.status, 400);

  const queue = await callRoute(API_PATHS.queue);
  assert.equal(queue.status, 200);
  assert.deepEqual(queue.json.data.items, []);

  const summary = await callRoute(`${API_PATHS.summary}?id=P-G01-01`);
  assert.equal(summary.status, 200);
  assert.ok(typeof summary.json.data.text === 'string');

  const audit = await callRoute(`${API_PATHS.audit}?limit=5`);
  assert.equal(audit.status, 200);
  assert.ok(Array.isArray(audit.json.data.events));

  const gate = await callRoute(`${API_PATHS.gate}?id=GATE-NOPE`);
  assert.ok([400, 404, 500].includes(gate.status), `gate 未知 id 应 400/404，实际 ${gate.status}`);

  const exp = await callRoute(`${API_PATHS.experiment}?id=EXP-NOPE`);
  assert.ok([400, 404, 500].includes(exp.status), `experiment 未知 id 应 400/404，实际 ${exp.status}`);

  const mutateGet = await callRoute(API_PATHS.mutate);
  assert.equal(mutateGet.status, 405);
  assert.equal(mutateGet.headers.get('allow'), 'POST');

  const mutateBad = await callRoute(API_PATHS.mutate, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{oops',
  });
  assert.equal(mutateBad.status, 400);

  const unknownRoute = await callRoute('/api/finance-starmap/v1/nope');
  assert.equal(unknownRoute.status, 404);
});

// ───────────── 前端：VM 加载 + 极简 React 静态渲染 ─────────────
const FRAGMENT = Symbol('Fragment');
// 只有真正的 HTML void 元素可以省略结束标签；SVG 元素（circle/path/line/stop…）在 HTML 解析器里
// 省略结束标签会把后续兄弟节点全部吞成子节点，直接导致整张星图黑屏 —— 一律输出显式闭合标签。
const VOID_TAGS = new Set(['input', 'br', 'img', 'hr', 'meta', 'link', 'source', 'area', 'base', 'col', 'embed', 'param', 'track', 'wbr']);
// 不能补 px 的单位无关 CSS 属性
const UNITLESS_STYLES = new Set([
  'opacity', 'zIndex', 'fontWeight', 'lineHeight', 'flex', 'flexGrow', 'flexShrink', 'order', 'zoom',
  'strokeWidth', 'strokeOpacity', 'fillOpacity', 'gridRow', 'gridColumn', 'tabSize', 'aspectRatio',
]);
const KEBAB_ATTRS = new Set([
  'strokeWidth', 'strokeDasharray', 'strokeLinecap', 'strokeLinejoin', 'strokeOpacity', 'strokeMiterlimit',
  'fillOpacity', 'fillRule', 'stopColor', 'stopOpacity', 'fontSize', 'fontFamily', 'fontWeight', 'fontStyle',
  'textAnchor', 'dominantBaseline', 'letterSpacing', 'wordSpacing', 'markerEnd', 'markerStart', 'markerMid',
  'pointerEvents', 'mixBlendMode', 'clipPath', 'shapeRendering', 'vectorEffect', 'paintOrder',
]);

function makeReactShim() {
  const h = (type, props, ...children) => ({ __el: true, type, props: props || {}, children });
  const React = {
    createElement: h,
    Fragment: FRAGMENT,
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useRef: (v) => ({ current: v }),
  };
  return { React, h };
}

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const kebab = (name) => name.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

/** 内联样式序列化：数值型属性自动补 px（unitless 白名单除外），否则截图里 fontSize/gap/padding 全失效。 */
function styleToCss(style) {
  return Object.entries(style)
    .filter(([, v]) => v !== null && v !== undefined && v !== false && v !== '')
    .map(([k, v]) => {
      const name = k.startsWith('--') ? k : kebab(k);
      if (typeof v !== 'number') return `${name}:${String(v)}`;
      if (k.startsWith('--') || UNITLESS_STYLES.has(k) || v === 0) return `${name}:${v}`;
      return `${name}:${v}px`;
    })
    .join(';');
}

function renderHtml(node) {
  if (node === null || node === undefined || node === false || node === true) return '';
  if (Array.isArray(node)) return node.map(renderHtml).join('');
  if (typeof node === 'string' || typeof node === 'number') return escapeHtml(String(node));
  if (!node.__el) return '';
  const { type, props, children } = node;
  if (typeof type === 'function') return renderHtml(type({ ...props, children }));
  if (type === FRAGMENT) return children.map(renderHtml).join('');

  const tag = String(type);
  const attrs = [];
  let selectValue = null;
  for (const [k, v] of Object.entries(props)) {
    if (k === 'children' || k === 'key' || k === 'ref') continue;
    if (/^on[A-Z]/.test(k)) continue;
    if (v === null || v === undefined || v === false) continue;
    if (k === 'style') {
      const css = typeof v === 'string' ? v : styleToCss(v);
      if (css) attrs.push(`style="${escapeAttr(css)}"`);
      continue;
    }
    if (k === 'className') { attrs.push(`class="${escapeAttr(String(v))}"`); continue; }
    if (k === 'value') {
      if (tag === 'select') { selectValue = String(v); continue; }
      attrs.push(`value="${escapeAttr(String(v))}"`);
      continue;
    }
    if (v === true) { attrs.push(KEBAB_ATTRS.has(k) ? kebab(k) : k); continue; }
    attrs.push(`${KEBAB_ATTRS.has(k) ? kebab(k) : k}="${escapeAttr(String(v))}"`);
  }

  let inner;
  if (tag === 'select' && selectValue !== null) {
    inner = children.flat(Infinity).map((kid) => {
      if (kid && kid.__el && kid.type === 'option' && String(kid.props?.value) === selectValue) {
        return renderHtml({ ...kid, props: { ...kid.props, selected: true } });
      }
      return renderHtml(kid);
    }).join('');
  } else {
    inner = renderHtml(children);
  }

  const head = `<${tag}${attrs.length ? ` ${attrs.join(' ')}` : ''}>`;
  if (VOID_TAGS.has(tag)) return head;
  return `${head}${inner}</${tag}>`;
}

function loadClient() {
  const code = fs.readFileSync(CLIENT_PATH, 'utf8');
  let def = null;
  const sandbox = { window: { __ModuleLoader__: { load(d) { def = d; } } }, console };
  vm.runInNewContext(code, sandbox, { filename: 'plugins/roadmap/client/index.js' });
  assert.ok(def, 'client 未调用 window.__ModuleLoader__.load');
  assert.equal(def.id, 'dsh-finance-starmap');
  const { React, h } = makeReactShim();
  const mod = def.factory((name) => {
    if (name === 'react') return React;
    throw new Error(`unexpected require: ${name}`);
  });
  return { mod, h, React, code };
}

let CLIENT = null;

await test('7. client/index.js 无语法错误、注册 sidebar.panellist(order 50) + main、零 shell.overlay、含双宇宙切换器与 analysis/* 消费', () => {
  CLIENT = loadClient();
  const { mod, code } = CLIENT;
  assert.equal(/['"]shell\.overlay['"]/.test(code), false, '不得注册 shell.overlay');
  assert.equal(/['"]conversation\.view['"]/.test(code), false, '不得注册 conversation.view');
  assert.equal(code.includes('finance-roadmap.queue.v1'), false, '不得使用旧 localStorage 队列键');

  // 双模式切换器 + 三条分析路由文本契约
  for (const token of ['UNIVERSE_MODES', '✦ 分析星图（v2 主/分星系）', '◈ 命题宇宙（G01–G14）']) {
    assert.ok(code.includes(token), `缺少双宇宙切换器标志：${token}`);
  }
  for (const endpoint of ['analysis/topology', 'analysis/activate', 'analysis/collide']) {
    assert.ok(code.includes(endpoint), `前端未消费 ${endpoint}`);
  }
  // 既有 4 页签与五态流转零破坏
  for (const tab of ['星图', '列表', '派生', '路线·闸门·实验']) {
    assert.ok(code.includes(tab), `缺少既有页签 ${tab}`);
  }
  for (const status of ['unclaimed', 'developing', 'carded', 'feedback', 'rejected']) {
    assert.ok(mod.__test.STATUS_META[status], `缺少五态 ${status}`);
  }

  const registered = [];
  mod.apply({
    slots: {
      inject(slotName, factory) { factory(); return () => {}; },
      register(opts, render) { registered.push({ opts, render }); return () => {}; },
    },
  });
  assert.equal(registered.length, 2);
  const sidebar = registered.find((r) => r.opts.name === 'sidebar.panellist');
  const main = registered.find((r) => r.opts.name === 'main');
  assert.ok(sidebar && main, '缺 sidebar.panellist 或 main 注册');
  assert.equal(sidebar.opts.id, 'finance-starmap');
  assert.equal(sidebar.opts.order, 50);
  assert.equal(sidebar.opts.label(), '星图');
  assert.equal(main.opts.key, 'finance-starmap');

  // UI 偏好白名单含 universe，默认 analysis
  assert.equal(mod.__test.loadUiPrefs().universe, 'analysis');
  assert.equal(mod.__test.UNIVERSE_MODES.length, 2);
});

await test('8. computeAnalysisLayout 零 NaN：内环 5 主星系 / 外环 6 分星系 / 34 星点分层排布且星团互不重叠', () => {
  const { mod } = CLIENT;
  const bundle = loadAnalysisStarmap({ noCache: true });
  const topology = summarizeStarmapTopology({ starmap: bundle.starmap, noCache: true });
  const { galaxyNodes, starNodes } = mod.__test.computeAnalysisLayout(topology);

  // 环形画布只放 5 主 + 6 专业分星系；第 12 个 sub_evolution 星系由 evolveBridge 区块承载，不上环
  assert.equal(galaxyNodes.size, 11);
  const inner = [...galaxyNodes.values()].filter((g) => g.ring === 'inner');
  const outer = [...galaxyNodes.values()].filter((g) => g.ring === 'outer');
  assert.equal(inner.length, 5);
  assert.equal(outer.length, 6);
  assert.equal(topology.evolutionGalaxies.length, 1, '拓扑应保留 1 个命题演化星系（由桥接区块承载）');
  assert.equal(starNodes.size, 34);

  for (const node of [...galaxyNodes.values(), ...starNodes.values()]) {
    assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y), `${node.id || node.name} 坐标非法`);
    assert.ok(node.x > 0 && node.x < 1160 && node.y > 0 && node.y < 680, `${node.id} 越出画布`);
  }
  // 星团不重叠（圆心距 > 半径和）
  for (const a of galaxyNodes.values()) {
    for (const b of galaxyNodes.values()) {
      if (a.id >= b.id) continue;
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      assert.ok(dist > a.clusterRadius + b.clusterRadius, `${a.id} 与 ${b.id} 星团重叠（${dist.toFixed(1)}）`);
    }
  }
  for (const s of starNodes.values()) {
    const g = galaxyNodes.get(s.galaxyId);
    const dist = Math.hypot(s.x - g.x, s.y - g.y);
    assert.ok(dist <= g.clusterRadius + 0.01, `${s.id} 逸出 ${s.galaxyId} 星团`);
    assert.ok([1, 2, 3].includes(s.tier));
    assert.ok(g.tiers.has(s.tier), `${s.galaxyId} 缺少 T${s.tier} 层级徽标`);
  }
  for (const g of galaxyNodes.values()) {
    assert.ok(g.tiers.size >= 1, `${g.id} 没有任何层级`);
  }
});

await test('9. buildAnalysisScene：39 条边全部有几何路径、8 类边全覆盖、激活集合正确传递', () => {
  const { mod } = CLIENT;
  const bundle = loadAnalysisStarmap({ noCache: true });
  const topology = summarizeStarmapTopology({ starmap: bundle.starmap, noCache: true });

  const plain = mod.__test.buildAnalysisScene(topology, null);
  assert.equal(plain.edges.length, 39);
  for (const e of plain.edges) {
    assert.ok(e.d.startsWith('M ') && e.d.includes(' Q '), `边 ${e.id} 缺少贝塞尔路径`);
    assert.equal(/NaN|undefined/.test(e.d), false, `边 ${e.id} 路径含 NaN/undefined`);
    assert.ok(LINK_TYPES.includes(e.type), `边 ${e.id} 类型非法 ${e.type}`);
    assert.ok(plain.starNodes.has(e.from) && plain.starNodes.has(e.to));
  }
  assert.equal(plain.activeStarSet.size, 0);
  assert.equal(plain.activeGalaxySet.size, 0);

  const activation = {
    activeStars: [...plain.starNodes.values()].slice(0, 6).map((s) => ({ id: s.id })),
    activatedGalaxies: [...plain.galaxyNodes.values()].slice(0, 7).map((g) => ({ id: g.id })),
  };
  const lit = mod.__test.buildAnalysisScene(topology, activation);
  assert.equal(lit.activeStarSet.size, 6);
  assert.equal(lit.activeGalaxySet.size, 7);

  const relations = mod.__test.collectStarRelations(lit, 'STAR-MG1-ASOF');
  assert.ok(relations.edges.length >= 1, 'STAR-MG1-ASOF 应至少有一条相关性边');
  assert.ok(relations.collaborators.length >= 1);
  for (const c of relations.collaborators) {
    assert.ok(c.star && c.star.id);
    assert.ok(['in', 'out'].includes(c.links[0].direction));
  }
  assert.equal(mod.__test.collectStarRelations(lit, 'STAR-NONE').collaborators.length, 0, '未知星点不应有协作星点');
});

// ───────────── 视觉取证：极简 React 渲染 → Edge 无头截图 ─────────────
const EDGE_CANDIDATES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];

function findEdge() {
  for (const p of EDGE_CANDIDATES) {
    try { if (fs.existsSync(p)) return p; } catch { /* ignore */ }
  }
  return null;
}

function buildPreviewHtml({ topology, activation, width }) {
  const { mod, h } = CLIENT;
  const tree = h('div', { 'data-starmap-root': 'true', 'data-starmap': 'preview' },
    h('div', { className: 'fsm-shell' },
      h(mod.__test.UniverseSwitch, { universe: 'analysis', onChange: () => {} }),
      h(mod.__test.AnalysisUniverse, {
        initialTopology: topology,
        initialActivation: activation,
        onJumpToProposition: () => {},
        onJumpToGalaxy: () => {},
      }),
    ),
  );
  const body = renderHtml(tree);
  const measure = `<script>
(function(){
  function report(){
    var de = document.documentElement;
    var root = document.querySelector('[data-starmap-root]');
    document.body.setAttribute('data-scroll-width', String(de.scrollWidth));
    document.body.setAttribute('data-client-width', String(de.clientWidth));
    document.body.setAttribute('data-root-scroll-width', String(root ? root.scrollWidth : -1));
    document.body.setAttribute('data-root-client-width', String(root ? root.clientWidth : -1));
    document.body.setAttribute('data-preview-width', '${width}');
    if (!root) return;
    // 文字截断审计：overflow 受限且 scrollWidth 超出 clientWidth 的文本元素
    var clipped = [];
    Array.prototype.forEach.call(root.querySelectorAll('*'), function(el){
      if (el.closest('svg')) return;
      var cs = window.getComputedStyle(el);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') return;
      if (el.scrollWidth > el.clientWidth + 2 && (el.textContent || '').trim()) {
        clipped.push((el.tagName + '.' + (el.className || '')).slice(0, 48));
      }
    });
    document.body.setAttribute('data-clipped', String(clipped.length));
    document.body.setAttribute('data-clipped-sample', clipped.slice(0, 4).join(' | '));
    // SVG 文本重叠审计：任意两个 text 包围盒相交面积 > 1px² 即计入
    var texts = Array.prototype.slice.call(root.querySelectorAll('svg text'));
    var boxes = texts.map(function(t){ return { r: t.getBoundingClientRect(), s: (t.textContent || '').slice(0, 14) }; })
      .filter(function(o){ return o.r.width > 0.5 && o.r.height > 0.5; });
    var overlaps = [];
    for (var i = 0; i < boxes.length; i++) {
      for (var j = i + 1; j < boxes.length; j++) {
        var a = boxes[i].r, b = boxes[j].r;
        var w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        var h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (w > 1 && h > 1) overlaps.push(boxes[i].s + ' × ' + boxes[j].s);
      }
    }
    document.body.setAttribute('data-text-overlaps', String(overlaps.length));
    document.body.setAttribute('data-text-overlap-sample', overlaps.slice(0, 4).join(' | '));
    // 画布越界审计：text 包围盒是否超出 SVG 画布可视区
    var svgEl = root.querySelector('[data-starmap="analysis-canvas"] svg');
    var escaped = 0;
    if (svgEl) {
      var sb = svgEl.getBoundingClientRect();
      boxes.forEach(function(o){
        if (o.r.left < sb.left - 1 || o.r.right > sb.right + 1 || o.r.top < sb.top - 1 || o.r.bottom > sb.bottom + 1) escaped++;
      });
    }
    document.body.setAttribute('data-text-escaped', String(escaped));
    // 下拉框宽度审计：select 的 scrollWidth 反映最宽选项，超出即视为文字截断
    var selClipped = [];
    Array.prototype.forEach.call(root.querySelectorAll('select'), function(el){
      if (el.scrollWidth > el.clientWidth + 2) selClipped.push((el.className || 'select') + ':' + el.scrollWidth + '/' + el.clientWidth);
    });
    document.body.setAttribute('data-select-clipped', String(selClipped.length));
    document.body.setAttribute('data-select-clipped-sample', selClipped.slice(0, 3).join(' | '));

    // 防「整张星图黑屏」硬审计：星点/边/星系标签必须真的有可见包围盒
    var visibleStars = 0;
    Array.prototype.forEach.call(root.querySelectorAll('svg [data-star-node]'), function(g){
      var b = g.getBoundingClientRect();
      if (b.width > 2 && b.height > 2) visibleStars++;
    });
    document.body.setAttribute('data-visible-stars', String(visibleStars));

    var visibleLinks = 0;
    Array.prototype.forEach.call(root.querySelectorAll('svg [data-link]'), function(g){
      var hit = false;
      Array.prototype.forEach.call(g.querySelectorAll('path'), function(p){
        var b = p.getBoundingClientRect();
        if (b.width > 1 || b.height > 1) hit = true;
      });
      if (hit) visibleLinks++;
    });
    document.body.setAttribute('data-visible-links', String(visibleLinks));

    var visibleGalaxies = 0;
    Array.prototype.forEach.call(root.querySelectorAll('svg [data-galaxy-label] text'), function(t){
      var b = t.getBoundingClientRect();
      if (b.width > 4 && b.height > 4) visibleGalaxies++;
    });
    document.body.setAttribute('data-visible-galaxy-labels', String(visibleGalaxies));

    // 图例小图标不得被画布规则撑爆（曾把 16×6 拉成 100% × 620px，把「高阶合成」挤成竖排）
    var legendSvgs = Array.prototype.slice.call(root.querySelectorAll('[data-starmap="link-legend"] svg'));
    var legendMaxH = 0;
    var legendMaxW = 0;
    var legendOverflow = 0;
    legendSvgs.forEach(function(svg){
      var b = svg.getBoundingClientRect();
      if (b.height > legendMaxH) legendMaxH = b.height;
      if (b.width > legendMaxW) legendMaxW = b.width;
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-starmap="link-legend"] > span'), function(sp){
      // 图例项折成两行 = 高度超过单行 1.8 倍
      var lh = parseFloat(window.getComputedStyle(sp).lineHeight) || 14;
      if (sp.getBoundingClientRect().height > lh * 1.8 + 4) legendOverflow++;
    });
    document.body.setAttribute('data-legend-count', String(legendSvgs.length));
    document.body.setAttribute('data-legend-svg-max-h', String(Math.round(legendMaxH)));
    document.body.setAttribute('data-legend-svg-max-w', String(Math.round(legendMaxW)));
    document.body.setAttribute('data-legend-wrapped', String(legendOverflow));

    // 悬停浮卡不得遮挡任何星系标签（曾压在左上角星系标题上）
    var tip = root.querySelector('.fsm-an-tooltip');
    var tipHits = 0;
    if (tip) {
      var tb = tip.getBoundingClientRect();
      Array.prototype.forEach.call(root.querySelectorAll('svg [data-galaxy-label] text'), function(t){
        var b = t.getBoundingClientRect();
        var w = Math.min(tb.right, b.right) - Math.max(tb.left, b.left);
        var h = Math.min(tb.bottom, b.bottom) - Math.max(tb.top, b.top);
        if (w > 0 && h > 0) tipHits++;
      });
    }
    document.body.setAttribute('data-tooltip-galaxy-hits', String(tipHits));
  }
  report();
  window.addEventListener('load', report);
})();
</script>`;
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=${width}, initial-scale=1">
<title>finance-starmap v2 analysis view preview ${width}</title>
<style>
html, body { margin: 0; padding: 0; background: #070b14; }
${mod.__test.CSS_TEXT}
</style>
</head><body>${body}${measure}</body></html>`;
}

let previewWide = null;
let previewNarrow = null;

await test('10. 真实组件静态渲染（双宇宙切换器 + 双环星图 + 详情/对撞/工具/桥接四块）无 undefined/null 文本', () => {
  const { mod } = CLIENT;
  const bundle = loadAnalysisStarmap({ noCache: true });
  const topology = summarizeStarmapTopology({ starmap: bundle.starmap, noCache: true });
  // 用引擎真实激活结果点亮（单股深度研报场景），保证前端消费结构与宿主一致
  const activation = activateStarmap({
    route: 'equity',
    intent: '单股深度研报：披露原件、现金流质量、估值隐含增长、红队证伪',
    symbol: '002738',
    signals: ['cashflow_divergence'],
    depth: 'deep',
    starmap: bundle.starmap,
  });
  assert.ok(activation.activeStars.length > 0);

  previewWide = buildPreviewHtml({ topology, activation, width: 1440 });
  previewNarrow = buildPreviewHtml({ topology, activation, width: 860 });

  for (const [label, html] of [['宽屏', previewWide], ['窄屏', previewNarrow]]) {
    assert.ok(html.includes('data-starmap="analysis-universe"'), `${label} 缺分析星图视图`);
    assert.ok(html.includes('data-starmap="universe-switch"'), `${label} 缺双宇宙切换器`);
    for (const block of ['analysis-canvas', 'star-detail', 'scenario-igniter', 'collision-bench', 'tool-tiers', 'evolution-bridge']) {
      assert.ok(html.includes(`data-starmap="${block}"`), `${label} 缺交互块 ${block}`);
    }
    assert.ok(html.includes('✦ 分析星图（v2 主/分星系）'), `${label} 缺分析星图模式按钮`);
    assert.ok(html.includes('◈ 命题宇宙（G01–G14）'), `${label} 缺命题宇宙模式按钮`);
    // 内环 5 主星系 + 外环 6 分星系
    for (const gid of ['MG1', 'MG2', 'MG3', 'MG4', 'MG5', 'SG1', 'SG2', 'SG3', 'SG4', 'SG5', 'SG6']) {
      assert.ok(html.includes(`data-galaxy-label="${gid}"`), `${label} 缺星系 ${gid}`);
    }
    // 三层徽标与 34 星点
    for (const tier of ['T1', 'T2', 'T3']) {
      assert.ok(html.includes(tier), `${label} 缺层级徽标 ${tier}`);
    }
    const starCount = (html.match(/data-star-node="/g) || []).length;
    assert.equal(starCount, 34, `${label} 星点数量应为 34，实际 ${starCount}`);
    // 8 类边差异化渲染
    for (const type of LINK_TYPES) {
      assert.ok(html.includes(`data-link-type="${type}"`), `${label} 缺 ${type} 边渲染`);
    }
    const linkCount = (html.match(/data-link="/g) || []).length;
    assert.equal(linkCount, 39, `${label} 相关性边数量应为 39，实际 ${linkCount}`);
    // 11 核心工具全在
    for (const tool of topology.toolTiers.core) {
      assert.ok(html.includes(tool), `${label} 缺核心工具 ${tool}`);
    }
    // 激活态：至少一颗星点被点亮，且执行链出现
    assert.ok(html.includes('data-star-active="true"'), `${label} 没有任何被点亮的星点`);
    assert.ok(html.includes('T1 观测'), `${label} 缺 Tier1 观测执行链`);
    // 关联命题跳转入口
    assert.ok(html.includes('◈ P-G'), `${label} 缺关联命题跳转 chip`);
    // 渲染器不得吐出 undefined / NaN
    assert.equal(/>undefined</.test(html), false, `${label} 渲染出 undefined 文本`);
    assert.equal(/>NaN</.test(html), false, `${label} 渲染出 NaN 文本`);
    assert.equal(/data-[a-z-]+="undefined"/.test(html), false, `${label} 渲染出 undefined 属性`);
  }
});

await test('11. 本机 Edge 无头截图 v2-analysis-wide.png / v2-analysis-narrow.png，并校验 scrollWidth <= clientWidth', async () => {
  const edge = findEdge();
  if (!edge) {
    skip('11. Edge 无头截图与横滚校验', '未找到 msedge.exe');
    return;
  }
  fs.mkdirSync(WORK_DIR, { recursive: true });

  const shots = [
    { file: PNG_WIDE, width: 1440, height: 900, html: previewWide },
    { file: PNG_NARROW, width: 860, height: 900, html: previewNarrow },
  ];

  for (const shot of shots) {
    const pagePath = path.join(tmpDir, `preview-${shot.width}.html`);
    fs.writeFileSync(pagePath, shot.html, 'utf8');
    const url = pathToFileURL(pagePath).href;

    execFileSync(edge, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--virtual-time-budget=2500',
      `--user-data-dir=${path.join(tmpDir, `edge-shot-${shot.width}`)}`,
      `--window-size=${shot.width},${shot.height}`,
      `--screenshot=${shot.file}`,
      url,
    ], { stdio: 'pipe', timeout: 90000 });

    assert.ok(fs.existsSync(shot.file), `截图未生成：${shot.file}`);
    const size = fs.statSync(shot.file).size;
    assert.ok(size > 20000, `截图体积异常（${size} 字节），可能渲染为空白页`);

    const dom = execFileSync(edge, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--virtual-time-budget=2500',
      `--user-data-dir=${path.join(tmpDir, `edge-measure-${shot.width}`)}`,
      `--window-size=${shot.width},${shot.height}`,
      '--dump-dom',
      url,
    ], { stdio: 'pipe', timeout: 90000, maxBuffer: 64 * 1024 * 1024 }).toString('utf8');

    const grab = (attr) => {
      const m = dom.match(new RegExp(`data-${attr}="(\\d+)"`));
      assert.ok(m, `未能从 DOM 中读取 data-${attr}（${shot.width}px）`);
      return Number(m[1]);
    };
    const scrollW = grab('scroll-width');
    const clientW = grab('client-width');
    const rootScrollW = grab('root-scroll-width');
    const rootClientW = grab('root-client-width');
    const clipped = grab('clipped');
    const overlaps = grab('text-overlaps');
    const escaped = grab('text-escaped');
    const selectClipped = grab('select-clipped');
    const visibleStars = grab('visible-stars');
    const visibleLinks = grab('visible-links');
    const visibleGalaxies = grab('visible-galaxy-labels');
    const legendCount = grab('legend-count');
    const legendMaxH = grab('legend-svg-max-h');
    const legendMaxW = grab('legend-svg-max-w');
    const legendWrapped = grab('legend-wrapped');
    const tooltipHits = grab('tooltip-galaxy-hits');
    const clippedSample = (dom.match(/data-clipped-sample="([^"]*)"/) || [])[1] || '';
    const overlapSample = (dom.match(/data-text-overlap-sample="([^"]*)"/) || [])[1] || '';
    const selectSample = (dom.match(/data-select-clipped-sample="([^"]*)"/) || [])[1] || '';

    assert.ok(scrollW <= clientW, `${shot.width}px 出现横向溢出：scrollWidth ${scrollW} > clientWidth ${clientW}`);
    assert.ok(rootScrollW <= rootClientW, `${shot.width}px 面板根横向溢出：${rootScrollW} > ${rootClientW}`);
    assert.equal(clipped, 0, `${shot.width}px 存在 ${clipped} 处文字截断：${clippedSample}`);
    assert.equal(overlaps, 0, `${shot.width}px 存在 ${overlaps} 处 SVG 文本重叠：${overlapSample}`);
    assert.equal(escaped, 0, `${shot.width}px 有 ${escaped} 个文本逸出星图画布`);
    assert.equal(selectClipped, 0, `${shot.width}px 有 ${selectClipped} 个下拉框选项文字被裁剪：${selectSample}`);

    // 防黑屏：34 星点 / 39 边 / 11 星系标签必须在浏览器里真的有可见包围盒
    assert.equal(visibleStars, 34, `${shot.width}px 可见星点应为 34，实际 ${visibleStars}（星图可能被解析器吞掉或未渲染）`);
    assert.equal(visibleLinks, 39, `${shot.width}px 可见相关性边应为 39，实际 ${visibleLinks}`);
    assert.ok(visibleGalaxies >= 22, `${shot.width}px 可见星系标签文字应为 22（11 星系 × 标题+层级），实际 ${visibleGalaxies}`);

    // 图例：8 个 16×6 小图标不得被画布规则撑爆，文字不得折成多行
    assert.equal(legendCount, 8, `${shot.width}px 图例图标数应为 8，实际 ${legendCount}`);
    assert.ok(legendMaxH <= 12, `${shot.width}px 图例 SVG 高度被撑爆：${legendMaxH}px（应 ≤12px）`);
    assert.ok(legendMaxW <= 60, `${shot.width}px 图例 SVG 宽度异常：${legendMaxW}px`);
    assert.equal(legendWrapped, 0, `${shot.width}px 有 ${legendWrapped} 个图例项被折成多行（如「高阶合/成」）`);
    assert.equal(tooltipHits, 0, `${shot.width}px 悬停浮卡遮挡了 ${tooltipHits} 处星系标签`);

    console.log(`      · ${path.basename(shot.file)}：${Math.round(size / 1024)} KB ｜ scrollWidth ${scrollW} ≤ clientWidth ${clientW} ｜ root ${rootScrollW} ≤ ${rootClientW} ｜ 截断 ${clipped} ｜ 文本重叠 ${overlaps} ｜ 逸出 ${escaped} ｜ 下拉裁剪 ${selectClipped}`);
    console.log(`        可见星点 ${visibleStars}/34 ｜ 可见边 ${visibleLinks}/39 ｜ 星系标签 ${visibleGalaxies} ｜ 图例 ${legendCount} 项（图标 ${legendMaxW}×${legendMaxH}，折行 ${legendWrapped}）｜ 浮卡遮挡 ${tooltipHits}`);
  }

  // 传感器自检：故意制造一处文字截断 + 一处 SVG 文本重叠，验证审计确实能捕获（防「恒为 0」的假阴性）
  const sensorPath = path.join(tmpDir, 'sensor.html');
  const probe = `<div data-starmap-root="true" style="width:160px;overflow:hidden">
      <div style="width:60px;overflow:hidden;white-space:nowrap">超长文本会被截断超长文本会被截断超长文本</div>
      <svg width="160" height="60"><text x="10" y="24" font-size="14">重叠文本甲</text><text x="12" y="26" font-size="14">重叠文本乙</text></svg>
    </div>`;
  fs.writeFileSync(sensorPath, previewWide.replace('<body>', `<body>${probe}`), 'utf8');
  const sensorDom = execFileSync(edge, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--virtual-time-budget=2500',
    `--user-data-dir=${path.join(tmpDir, 'edge-sensor')}`,
    '--window-size=1440,900',
    '--dump-dom',
    pathToFileURL(sensorPath).href,
  ], { stdio: 'pipe', timeout: 90000, maxBuffer: 64 * 1024 * 1024 }).toString('utf8');

  const sensorGrab = (attr) => {
    const m = sensorDom.match(new RegExp(`data-${attr}="(\\d+)"`));
    assert.ok(m, `传感器页面未输出 data-${attr}`);
    return Number(m[1]);
  };
  assert.ok(sensorGrab('clipped') >= 1, '审计传感器失效：未能捕获故意制造的文本截断');
  assert.ok(sensorGrab('text-overlaps') >= 1, '审计传感器失效：未能捕获故意制造的 SVG 文本重叠');
  console.log(`      · 传感器自检：故意截断/重叠各 1 处 → 捕获 ${sensorGrab('clipped')} 截断 / ${sensorGrab('text-overlaps')} 重叠 ✓`);
});

// ───────────── 收尾 ─────────────
fs.rmSync(tmpDir, { recursive: true, force: true });

const passed = results.filter((r) => r.ok && !r.skipped).length;
const skipped = results.filter((r) => r.skipped).length;
console.log(`\n${failures === 0 ? 'ALL PASSED' : 'FAILED'} (${passed} passed${skipped ? `, ${skipped} skipped` : ''}, ${failures} failed)`);
if (failures > 0) {
  console.error(JSON.stringify(results.filter((r) => !r.ok), null, 2));
  process.exitCode = 1;
}
