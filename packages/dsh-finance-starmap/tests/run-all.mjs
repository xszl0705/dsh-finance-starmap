import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { analyzePublicCompany as company } from '../src/public-company.mjs';
import { exploreRoadmap as roadmap } from '../src/native-roadmap.mjs';
import {
  macroResearch as macro,
  quantResearch as quant,
  portfolioResearch as portfolio,
  valuationResearch as valuation,
  auditResearch as audit,
  renderResearchReport as report,
} from '../src/native-research.mjs';
import { apply as applyPreset, runFinanceDemo, runFinanceStock, ENHANCED_READONLY_TOOLS } from '../preset.mjs';
import { runResearch } from '../src/index.mjs';
import { renderReport } from '../src/report.mjs';
import { loadCatalogService, DEFAULT_CATALOG_PATH } from '../src/roadmap-catalog.mjs';
import { createRoadmapStore } from '../plugins/roadmap/host/storage.mjs';
import { createRoadmapApi, API_PATHS } from '../plugins/roadmap/host/routes.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-finance-starmap-test-'));

let passed = 0;
function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`  ✓ ${name}`);
    });
}

try {
  console.log('=== 1. 11 个金融研究工具基线回归 ===');
  await test('中矿资源公开披露与报告一致', () => {
    const dossier = company({ symbol: '中矿资源' });
    assert.equal(dossier.synthetic, false);
    assert.equal(dossier.facts.length, 17);
    assert.equal(dossier.facts.find(({ id }) => id === 'ytd-revenue').value, 6015744761.64);
    assert.equal(dossier.metrics.operatingCashLessLongLivedAssetPurchases, -1683184319.59);
    assert.equal(dossier.facts.find(({ id }) => id === 'end-monetary-funds').value, 4521618427.08);
    assert.equal(dossier.metrics.cashEquivalentsToShortBorrowingsAndMaturities.toFixed(2), '1.24');
    assert.match(dossier.markdown, /2026-10-30\/1225642003\.PDF#page=11/);
    assert.equal(report({ symbol: '002738' }).markdown, dossier.markdown);
    assert.equal(company({ symbol: '002738.SZ', asOf: '2026-10-30T16:00:00Z' }).status, 'disclosure-supported');
    assert.equal(company({ symbol: '002738.SZ', asOf: '2026-09-22T12:00:00+08:00' }).status, 'blocked');
    assert.equal(company({ symbol: '000001' }).status, 'not-covered');
    assert.throws(() => company({ symbol: '中矿资源', path: 'test' }), /未知参数/u);
  });

  await test('宏观 / 量化 / 组合 / 估值 / 复核 / 合成个股 / Demo 回归', () => {
    assert.equal(macro({ action: 'compare' }).versions.map(({ revision }) => revision).join(), '1,2');
    assert.equal(macro({ asOf: '2026-08-08T15:00:00+08:00' }).versions.length, 0);
    assert.equal(quant({ action: 'audit' }).confirmatory, false);
    assert.throws(() => quant({ costBps: -1 }));
    assert.equal(portfolio({ scenario: 'S1' }).impacts[0].value, -0.127);
    assert.throws(() => portfolio({ scenario: 'S2', shock: -0.1 }));
    assert.equal(valuation({ wacc: 0.02, g: 0.025 }).claimCount, 0);
    assert.equal(valuation({ wacc: 0.09, g: 0.025 }).sensitivity.grid.length, 3);
    assert.equal(audit({}).ok, true);
    assert.deepEqual(audit({ action: 'challenge' }).findings.map(({ code }) => code), ['CLAIM_VALUE', 'CITATION_PERIOD', 'CITATION_AFTER_ASOF']);
    assert.equal(runFinanceDemo({ case: 'equity-description' }).status, 'verified-demo');
    assert.equal(runFinanceStock({ action: 'help' }).action, 'help');
  });

  await test('finance_roadmap 五操作、三元组与预设 11 工具白名单', () => {
    const ov = roadmap({ action: 'overview' });
    assert.equal(ov.stats.original, 200);
    assert.equal(ov.stats.derived, 37);
    assert.equal(ov.stats.experiments, 38);
    assert.equal(ov.stats.gates, 12);
    assert.equal(ov.catalog.version, '1.2');
    assert.equal(roadmap({ action: 'search', query: 'Ｐ－Ｘ－１８' }).matches[0].id, 'P-X-18');
    assert.ok(roadmap({ action: 'get', id: 'p-x-18' }).experiments.includes('E24'));
    assert.equal(roadmap({ action: 'gate', id: 'Q05' }).gate.branches.length, 3);
    assert.equal(roadmap({ action: 'experiment', id: 'e23-h' }).experiment.proposition, 'P-X-10.8');
    assert.throws(() => roadmap({ action: 'search', query: '命题', limit: 12 }));

    const host = {
      entries: [{ name: 'bash' }, { name: 'skill' }, { name: 'place_order' }],
      register(tool) { this.entries.push(tool); },
      definitions() { return this.entries; },
      restrict({ deny }) { assert.deepEqual(deny, ['bash', 'place_order']); },
      guard(check) {
        assert.ok(check({ name: 'unknown' }));
        assert.ok(check({ name: 'skill', arguments: { name: 'office' } }));
        assert.equal(check({ name: 'skill', arguments: { name: 'finance-verify' } }), undefined);
        assert.equal(check({ name: 'finance_company' }), undefined);
      },
    };
    applyPreset({ tools: host });
    const financeTools = host.entries.filter((i) => i.name.startsWith('finance_')).map((i) => i.name).sort();
    assert.deepEqual(financeTools, [
      'finance_audit', 'finance_company', 'finance_demo', 'finance_library',
      'finance_macro', 'finance_portfolio', 'finance_quant', 'finance_report',
      'finance_roadmap', 'finance_stock', 'finance_valuation',
    ]);
  });

  console.log('=== 2. 目录三元组校验与篡改阻断 ===');
  const catalog = loadCatalogService();
  await test('同 sourceSha256 改正文触发 catalogSha256 失配', () => {
    const tamperedPath = path.join(tmpDir, 'tampered-catalog.json');
    const originalRaw = fs.readFileSync(DEFAULT_CATALOG_PATH, 'utf8');
    fs.writeFileSync(tamperedPath, originalRaw + ' ', 'utf8');
    assert.throws(
      () => loadCatalogService({ catalogPath: tamperedPath }),
      (err) => err.code === 'CATALOG_VERSION_MISMATCH' && err.details.differences[0].field === 'catalogSha256',
    );
  });

  console.log('=== 3. 事务存储、五态流转、并发与故障注入 ===');
  const statePath = path.join(tmpDir, 'state.v1.json');
  const store = createRoadmapStore({ catalogService: catalog, filePath: statePath });
  const api = createRoadmapApi({
    getCatalog: () => catalog,
    getStore: () => store,
    resolveIdentity: (peer) => ({
      who: peer?.id || 'owner-a',
      ownerId: peer?.id || 'owner-a',
      permissions: { writeQueue: peer?.role !== 'readonly', writeStatus: peer?.role !== 'readonly' },
    }),
  });

  const call = async (method, urlPath, { body, headers = {}, peer = { id: 'owner-a', role: 'owner' } } = {}) => {
    const req = new Request(`http://127.0.0.1${urlPath}`, {
      method,
      headers: body ? { 'content-type': 'application/json', ...headers } : headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const res = await api.handle(req, peer);
    return { status: res.status, json: await res.json() };
  };

  await test('bootstrap / propositions / full-width query / gate / experiment', async () => {
    const b = await call('GET', API_PATHS.bootstrap);
    assert.equal(b.status, 200);
    assert.equal(b.json.ok, true);
    assert.equal(b.json.data.counts.propositions, 237);
    assert.equal(b.json.data.counts.original, 200);
    assert.equal(b.json.data.counts.derived, 37);
    assert.equal(b.json.data.counts.experiments, 38);
    assert.equal(b.json.data.counts.gates, 12);

    const q = await call('GET', `${API_PATHS.propositions}?q=${encodeURIComponent('Ｐ－Ｘ－１８')}`);
    assert.equal(q.status, 200);
    assert.equal(q.json.data.items[0].id, 'P-X-18');

    const badTriple = await call('GET', `${API_PATHS.propositions}?q=P-X-18`, {
      headers: { 'x-roadmap-version': '0.0', 'x-roadmap-source-sha256': catalog.catalogKey.sourceSha256, 'x-roadmap-catalog-sha256': catalog.catalogKey.catalogSha256 },
    });
    assert.equal(badTriple.status, 409);
    assert.equal(badTriple.json.error.code, 'CATALOG_VERSION_MISMATCH');

    const unknown = await call('GET', `${API_PATHS.proposition}?id=P-NONE-99`);
    assert.equal(unknown.status, 404);
    assert.equal(unknown.json.error.code, 'UNKNOWN_ID');
  });

  await test('个人队列 CRUD、重排、跨身份隔离与摘要导出', async () => {
    let r = await call('POST', API_PATHS.mutate, {
      body: { requestId: 'req-q1', catalog: catalog.catalogKey, expectedRevision: 0, why: '加入 P-X-18', command: { kind: 'queue.add', propositionId: 'P-X-18' } },
    });
    assert.equal(r.status, 200);
    assert.equal(r.json.revision, 1);

    r = await call('POST', API_PATHS.mutate, {
      body: { requestId: 'req-q2', catalog: catalog.catalogKey, expectedRevision: 1, why: '加入 P-G01-01', command: { kind: 'queue.add', propositionId: 'P-G01-01' } },
    });
    assert.equal(r.json.revision, 2);

    r = await call('POST', API_PATHS.mutate, {
      body: { requestId: 'req-q3', catalog: catalog.catalogKey, expectedRevision: 2, why: 'P-G01-01 上移', command: { kind: 'queue.reorder', propositionIds: ['P-G01-01', 'P-X-18'] } },
    });
    assert.equal(r.json.revision, 3);

    r = await call('POST', API_PATHS.mutate, {
      body: { requestId: 'req-q4', catalog: catalog.catalogKey, expectedRevision: 3, why: '移除 P-X-18', command: { kind: 'queue.remove', propositionId: 'P-X-18' } },
    });
    assert.equal(r.json.revision, 4);

    const qa = await call('GET', API_PATHS.queue, { peer: { id: 'owner-a', role: 'owner' } });
    assert.deepEqual(qa.json.data.items.map((i) => i.propositionId), ['P-G01-01']);

    const qb = await call('GET', API_PATHS.queue, { peer: { id: 'owner-b', role: 'owner' } });
    assert.deepEqual(qb.json.data.items, []);

    const sum = await call('GET', `${API_PATHS.summary}?id=P-G01-01&id=P-X-18`);
    assert.equal(sum.status, 200);
    assert.match(sum.json.data.text, /P-G01-01/);
    assert.match(sum.json.data.text, /catalogSha256/);
  });

  await test('五态流转、越界写拒绝、CAS 冲突、幂等重放与工具实时同源', async () => {
    const revBefore = store.snapshot('owner-a').revision;
    // 非法边：unclaimed -> carded
    const badEdge = await call('POST', API_PATHS.mutate, {
      body: { requestId: 'req-bad1', catalog: catalog.catalogKey, expectedRevision: revBefore, why: '跳过展开', command: { kind: 'proposition.transition', propositionId: 'P-G01-01', to: 'carded', ref: { kind: 'card', label: 'C-999' } } },
    });
    assert.equal(badEdge.status, 422);
    assert.equal(badEdge.json.error.code, 'WRITE_OUT_OF_SCOPE');

    // 伪造 who 字段拒绝
    const forged = await call('POST', API_PATHS.mutate, {
      body: { who: 'fake', requestId: 'req-bad2', catalog: catalog.catalogKey, expectedRevision: revBefore, why: '伪造身份', command: { kind: 'proposition.transition', propositionId: 'P-G01-01', to: 'developing' } },
    });
    assert.equal(forged.status, 422);
    assert.equal(forged.json.error.code, 'WRITE_OUT_OF_SCOPE');

    // 只读主体拒绝
    const ro = await call('POST', API_PATHS.mutate, {
      peer: { id: 'viewer', role: 'readonly' },
      body: { requestId: 'req-bad3', catalog: catalog.catalogKey, expectedRevision: revBefore, why: '只读尝试', command: { kind: 'proposition.transition', propositionId: 'P-G01-01', to: 'developing' } },
    });
    assert.equal(ro.status, 403);
    assert.equal(ro.json.error.code, 'FORBIDDEN');

    // 确认被驳回操作零写入
    assert.equal(store.snapshot('owner-a').revision, revBefore);

    // 合法五态全路径：unclaimed -> developing -> carded -> feedback -> rejected -> developing
    const steps = [
      { req: 'st-1', to: 'developing', why: '领取并开始展开' },
      { req: 'st-2', to: 'carded', why: '完成任务卡', ref: { kind: 'card', label: 'C-031' } },
      { req: 'st-3', to: 'feedback', why: '回灌轴结论', ref: { kind: 'result', label: 'E39-回灌' } },
      { req: 'st-4', to: 'rejected', why: '反例推翻原判断', ref: { kind: 'result', label: '反例-R1' } },
      { req: 'st-5', to: 'developing', why: '修订假设重新展开' },
    ];
    let rev = revBefore;
    for (const s of steps) {
      const res = await call('POST', API_PATHS.mutate, {
        body: {
          requestId: s.req,
          catalog: catalog.catalogKey,
          expectedRevision: rev,
          why: s.why,
          command: { kind: 'proposition.transition', propositionId: 'P-G01-01', to: s.to, ...(s.ref ? { ref: s.ref } : {}) },
        },
      });
      assert.equal(res.status, 200);
      assert.equal(res.json.data.replayed, false);
      rev = res.json.revision;
    }

    // 工具实时看到最新有效状态
    const toolView = roadmap({ action: 'get', id: 'P-G01-01' }, { stateFilePath: statePath });
    assert.equal(toolView.state.status, 'developing');
    assert.equal(toolView.state.lastChange.who, 'owner-a');

    // 过期 revision 冲突
    const stale = await call('POST', API_PATHS.mutate, {
      body: { requestId: 'req-stale', catalog: catalog.catalogKey, expectedRevision: 0, why: '过期提交', command: { kind: 'queue.add', propositionId: 'P-G01-02' } },
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.json.error.code, 'REVISION_CONFLICT');

    // 幂等重放
    const auditBefore = store.snapshot('owner-a').auditCount;
    const replay = await call('POST', API_PATHS.mutate, {
      body: { requestId: 'st-5', catalog: catalog.catalogKey, expectedRevision: rev - 1, why: '修订假设重新展开', command: { kind: 'proposition.transition', propositionId: 'P-G01-01', to: 'developing' } },
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.json.data.replayed, true);
    assert.equal(store.snapshot('owner-a').auditCount, auditBefore);
  });

  await test('故障注入：提交前故障零写入；提交后丢回包同键重放不重复写审计', () => {
    const faultPath = path.join(tmpDir, 'fault-state.v1.json');
    const preFaultStore = createRoadmapStore({
      catalogService: catalog,
      filePath: faultPath,
      hooks: { beforeCommit() { throw new Error('simulated crash before commit'); } },
    });
    assert.throws(() => preFaultStore.commitMutation({
      who: 'u1', ownerId: 'u1', requestId: 'f-1', expectedRevision: 0, why: 'test',
      command: { kind: 'queue.add', propositionId: 'P-X-18' },
    }), /simulated crash/);
    assert.equal(fs.existsSync(faultPath), false);

    let dropOnce = true;
    const postFaultStore = createRoadmapStore({
      catalogService: catalog,
      filePath: faultPath,
      hooks: {
        afterCommit() {
          if (dropOnce) { dropOnce = false; throw new Error('simulated lost reply'); }
        },
      },
    });
    assert.throws(() => postFaultStore.commitMutation({
      who: 'u1', ownerId: 'u1', requestId: 'f-2', expectedRevision: 0, why: 'lost reply test',
      command: { kind: 'queue.add', propositionId: 'P-X-18' },
    }), /simulated lost reply/);
    const retried = postFaultStore.commitMutation({
      who: 'u1', ownerId: 'u1', requestId: 'f-2', expectedRevision: 0, why: 'lost reply test',
      command: { kind: 'queue.add', propositionId: 'P-X-18' },
    });
    assert.equal(retried.data.replayed, true);
    assert.equal(postFaultStore.snapshot('u1').auditCount, 1);
  });

  console.log('=== 4. 前端星图面板模块契约校验 ===');
  await test('client 模块加载、注册左侧栏 sidebar.panellist + main（零 conversation.view / shell.overlay）、三元组与坐标校验', () => {
    const clientCode = fs.readFileSync(path.join(ROOT, 'plugins/roadmap/client/index.js'), 'utf8');
    assert.equal(/['"]shell\.overlay['"]/.test(clientCode), false, '不得注册 shell.overlay');
    assert.equal(/['"]conversation\.view['"]/.test(clientCode), false, '不得注册 conversation.view');
    assert.equal(clientCode.includes('finance-roadmap.queue.v1'), false, '不得使用旧 localStorage 队列键');

    let loadedDef = null;
    const sandbox = {
      window: {
        __ModuleLoader__: {
          load(def) { loadedDef = def; },
        },
      },
    };
    vm.runInNewContext(clientCode, sandbox);
    assert.equal(loadedDef.id, 'dsh-finance-starmap');

    const fakeReact = {
      createElement: (...args) => ({ $$args: args }),
      Fragment: Symbol('Fragment'),
      useState: (v) => [v, () => {}],
      useEffect: () => {},
      useMemo: (fn) => fn(),
      useCallback: (fn) => fn,
      useRef: (v) => ({ current: v }),
    };
    const mod = loadedDef.factory((name) => {
      if (name === 'react') return fakeReact;
      throw new Error(`unexpected require: ${name}`);
    });

    assert.deepEqual({ ...mod.__test.EXPECTED_CATALOG }, { ...catalog.catalogKey });
    assert.equal(mod.__test.verifyTriple(catalog.catalogKey).length, 0);
    assert.equal(mod.__test.verifyTriple({ ...catalog.catalogKey, catalogSha256: 'bad' }).length, 1);

    const registered = [];
    mod.apply({
      slots: {
        inject(slotName, factory) { factory(); return () => {}; },
        register(opts, render) { registered.push({ opts, render }); return () => {}; },
      },
    });
    assert.equal(registered.length, 2);
    const sidebarEntry = registered.find((r) => r.opts.name === 'sidebar.panellist');
    const mainEntry = registered.find((r) => r.opts.name === 'main');
    assert.ok(sidebarEntry, '缺 sidebar.panellist 注册');
    assert.ok(mainEntry, '缺 main 注册');
    assert.equal(sidebarEntry.opts.id, 'finance-starmap');
    assert.equal(sidebarEntry.opts.order, 50);
    assert.equal(sidebarEntry.opts.label(), '星图');
    assert.equal(mainEntry.opts.key, 'finance-starmap');
    const iconEl = sidebarEntry.render({ size: 18 });
    assert.equal(iconEl.$$args[0], mod.__test.SidebarIcon);

    // 验证 237 命题星图坐标计算无 NaN
    const items = catalog.propositions.map((p) => catalog.toSummary(p, {}));
    const { gLayout, coords } = mod.__test.computeStarPositions(catalog.galaxies, items);
    assert.equal(gLayout.size, 14);
    assert.equal(coords.size, 237);
    for (const [id, pt] of coords.entries()) {
      assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y), `${id} 坐标非法`);
    }
  });

  console.log('=== 5. Wave 2：星图驱动编排 / 报告增量章节 / 增强只读白名单 ===');
  const starmapSnapshot = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures', 'snapshot.json'), 'utf8'));

  await test('到 0.7.0 mode.json 保持 schemaVersion 1 且声明 starmap-v2 编排与 18 个增强只读工具', () => {
    const mode = JSON.parse(fs.readFileSync(path.join(ROOT, 'mode.json'), 'utf8'));
    assert.equal(mode.schemaVersion, 1);
    assert.equal(mode.version, '0.7.0');
    assert.equal(mode.orchestration, 'starmap-v2');
    assert.equal(ENHANCED_READONLY_TOOLS.length, 18);
    assert.deepEqual([...mode.enhancedReadOnlyTools].sort(), [...ENHANCED_READONLY_TOOLS].sort());
  });

  await test('finance_roadmap v2：topology / tools 返回 5 主星系 + 6 分星系 + 16 星座 + 34 星点 + 39 边与工具矩阵', () => {
    const topo = roadmap({ action: 'topology' });
    assert.equal(topo.topology.primaryGalaxies.length, 5);
    assert.equal(topo.topology.subGalaxies.length, 6);
    assert.equal(topo.topology.constellations.length, 16);
    assert.equal(topo.toolTiers.core.length, 11);
    const enhanced = Object.values(topo.toolTiers.enhancedReadOnly).flat();
    assert.equal(enhanced.length, 18);
    assert.deepEqual([...enhanced].sort(), [...ENHANCED_READONLY_TOOLS].sort());

    const tools = roadmap({ action: 'tools' });
    assert.equal(tools.coreTools.length, 11);
    assert.deepEqual([...Object.values(tools.enhancedReadOnlyTools).flat()].sort(), [...ENHANCED_READONLY_TOOLS].sort());
    assert.equal(tools.matrix.length, 29);
    assert.ok(tools.matrix.every((row) => typeof row.galaxies === 'string' && row.galaxies.length > 0));
    assert.match(tools.markdown, /bash、place_order/);
  });

  await test('finance_roadmap v2：activate 按路由点亮星系并给三层执行顺序', () => {
    const act = roadmap({ action: 'activate', route: 'portfolio', query: '组合压力与现金流背离', symbol: 'XSYN:000001', signals: 'cashflow_divergence' });
    const ids = act.activation.activatedGalaxies.map((g) => g.id);
    for (const primary of ['MG1', 'MG2', 'MG3', 'MG4', 'MG5']) assert.ok(ids.includes(primary), `缺主星系 ${primary}`);
    assert.ok(ids.includes('SG3'), 'portfolio 路由应挂载 SG3');
    const order = act.activation.executionOrderByTier;
    assert.equal(order[1].length + order[2].length + order[3].length, act.activation.activeStars.length);
    assert.ok(act.recommendedTools.length > 0);
    assert.ok(act.recommendedTools.every((tool) => tool.startsWith('finance_')));
    assert.throws(() => roadmap({ action: 'activate', limit: 3 }), /query、limit 仅用于 search/);
  });

  await test('finance_roadmap v2：collide 支持逗号/竖线/targetId 三种写法并拦住未知星点', () => {
    const comma = roadmap({ action: 'collide', id: 'STAR-MG1-ASOF,STAR-MG3-DCF' });
    assert.equal(comma.collision.starA.id, 'STAR-MG1-ASOF');
    assert.ok(comma.collision.directLinks.some((link) => link.id === 'L-FIN-01'));
    assert.match(comma.collision.collisionPrompt, /未被言明的前提/);

    const pipe = roadmap({ action: 'collide', id: 'STAR-MG2-EARNINGS|STAR-MG3-DCF' });
    assert.equal(pipe.collision.starB.id, 'STAR-MG3-DCF');

    const viaTarget = roadmap({ action: 'collide', id: 'star-mg1-asof', targetId: 'STAR-MG3-DCF' });
    assert.equal(viaTarget.collision.starA.id, 'STAR-MG1-ASOF');

    assert.equal(roadmap({ action: 'collide', id: 'STAR-NOPE,STAR-MG1-ASOF' }).status, 'not-found');
    assert.throws(() => roadmap({ action: 'collide', id: 'STAR-MG1-ASOF,STAR-MG1-ASOF' }), /自我对撞/);
    assert.throws(() => roadmap({ action: 'collide', id: 'STAR-MG1-ASOF' }), /需要两颗星点/);
  });

  await test('runResearch 增量挂 starmapTrace，旧字段与无 trace 报告逐字不变', () => {
    const input = structuredClone(starmapSnapshot);
    input.route = 'portfolio';
    const res = runResearch(input);
    assert.equal(res.starmapTrace.schema, 'starmap-trace/v2');
    assert.ok(res.starmapTrace.activatedGalaxies.includes('MG1'));
    assert.ok(res.starmapTrace.activatedGalaxies.includes('SG3'));
    assert.equal(res.starmapTrace.coverage.primaryTotal, 19);
    assert.ok(res.starmapTrace.coverage.primaryCovered > 0);
    assert.ok(Array.isArray(res.starmapTrace.indeterminables));
    assert.ok(Array.isArray(res.starmapTrace.conflicts));
    assert.ok(Array.isArray(res.starmapTrace.falsifications));
    assert.equal(typeof res.starmapTrace.starStates['STAR-SG3-STRESS'], 'object');
    // 旧契约字段仍在
    assert.equal(res.route, 'portfolio');
    assert.ok(Array.isArray(res.modules) && res.modules.length > 0);
    assert.equal(typeof res.report, 'string');
    assert.equal(res.mode.version, '0.7.0');
    // 报告新增三节
    assert.match(res.report, /## 星图覆盖与留白/);
    assert.match(res.report, /## 星际冲突与证伪挑战/);
    assert.match(res.report, /## 不可判定与补证清单/);
    assert.match(res.report, /主星系覆盖率：\d+\/19/);
    // 未传 trace 时旧输出不含星图章节
    const legacy = renderReport({ result: { ...res, starmapTrace: undefined }, verification: res.verification });
    assert.ok(!legacy.text.includes('星图覆盖'));
    assert.ok(!legacy.text.includes('不可判定与补证清单'));
  });

  await test('preset 放行 18 个增强只读工具，同时严拒 bash / place_order', () => {
    let denied = null;
    const allowedSamples = ['fin_quote', 'ev_verify', 'econ_news_status', 'memory_search', 'qwen4_status'];
    const host = {
      entries: ['bash', 'place_order', 'fin_quote', 'ev_verify', 'econ_news_status', 'memory_search', 'qwen4_status', 'skill'].map((name) => ({ name })),
      register(tool) { this.entries.push(tool); },
      definitions() { return this.entries; },
      restrict({ deny }) { denied = deny; },
      guard(check) {
        for (const name of allowedSamples) assert.equal(check({ name }), undefined, `${name} 应放行`);
        assert.ok(check({ name: 'bash' }), 'bash 应被拒绝');
        assert.ok(check({ name: 'place_order' }), 'place_order 应被拒绝');
        assert.ok(check({ name: 'write_file' }), '写文件工具应被拒绝');
        assert.ok(check({ name: 'skill', arguments: { name: 'office' } }), '包外技能应被拒绝');
        assert.equal(check({ name: 'skill', arguments: { name: 'finance-academic-pipeline' } }), undefined);
      },
    };
    applyPreset({ tools: host });
    assert.deepEqual(denied, ['bash', 'place_order']);
    const registered = host.entries.filter((entry) => entry.name.startsWith('finance_'));
    assert.equal(registered.length, 11, '随包注册的 finance_* 仍为 11 个');
  });

  console.log(`\nALL PASSED (${passed} suites)`);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
