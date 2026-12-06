import assert from 'node:assert/strict';
import {
  STARMAP_SCHEMA,
  LINK_TYPES,
  validateStarmapGraph,
  loadAnalysisStarmap,
  summarizeStarmapTopology,
  activateStarmap,
  evaluateStarmapCollaboration,
  collideStars,
} from '../src/starmap-engine.mjs';
import { loadCatalogService } from '../src/roadmap-catalog.mjs';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

console.log('=== 金融星图 v2.0 内核与相关性协作引擎测试 ===');

const bundle = loadAnalysisStarmap({ noCache: true });
const catalog = loadCatalogService();

test('1. analysis-starmap.json 四级本体规模、8 类边齐全、零错误且锚定命题全存在', () => {
  const { starmap, meta } = bundle;
  assert.equal(meta.schema, STARMAP_SCHEMA);
  assert.equal(meta.counts.primaryGalaxies, 5);
  assert.equal(meta.counts.subDomainGalaxies, 6);
  assert.equal(meta.counts.subEvolutionGalaxies, 1);
  assert.ok(meta.counts.constellations >= 15);
  assert.ok(meta.counts.stars >= 28);
  assert.ok(meta.counts.links >= 30);

  for (const t of LINK_TYPES) {
    assert.ok((meta.counts.linkTypeCounts[t] || 0) >= 1, `缺少边类型 ${t}`);
  }

  for (const star of starmap.stars) {
    for (const pid of star.linkedPropositions || []) {
      assert.ok(catalog.propositionsById.has(pid), `星点 ${star.id} 引用了不存在的命题 ${pid}`);
    }
  }
});

test('2. validateStarmapGraph 精准拦截断链、非法边类型与 depends_on 循环依赖', () => {
  const broken = structuredClone(bundle.starmap);
  broken.links.push({ id: 'L-BAD-1', from: 'STAR-NONE', to: 'STAR-MG1-ASOF', type: 'supports', weight: 0.5 });
  broken.links.push({ id: 'L-BAD-2', from: 'STAR-MG1-ASOF', to: 'STAR-MG1-DISCLOSURE', type: 'magic_link', weight: 0.5 });
  // 构造 depends_on 环：STAR-MG1-DISCLOSURE -> STAR-MG1-ASOF（已有反向 depends_on）
  broken.links.push({ id: 'L-BAD-CYCLE', from: 'STAR-MG1-DISCLOSURE', to: 'STAR-MG1-ASOF', type: 'depends_on', weight: 0.9 });

  const check = validateStarmapGraph(broken);
  assert.equal(check.valid, false);
  assert.ok(check.errors.some((e) => e.includes('起点不存在')));
  assert.ok(check.errors.some((e) => e.includes('类型非法')));
  assert.ok(check.errors.some((e) => e.includes('循环依赖')));
});

test('3. 四大金融场景动态点亮：主星系常亮 + 专业分星系按需挂载 + 三层拓扑序', () => {
  const eq = activateStarmap({ route: 'equity', symbol: '002738', intent: '深度研报与项目公告分析' });
  const eqGal = eq.activatedGalaxies.map((g) => g.id);
  for (const mg of ['MG1', 'MG2', 'MG3', 'MG4', 'MG5']) assert.ok(eqGal.includes(mg));
  assert.ok(eqGal.includes('SG4'), '单股研报应自动挂载 SG4 事件公告分星系');
  assert.ok(!eqGal.includes('SG1'), '纯基本面研报不应误亮 SG1 量化分星系');
  assert.ok(eq.executionOrderByTier[1].length > 0);
  assert.ok(eq.executionOrderByTier[2].length > 0);
  assert.ok(eq.executionOrderByTier[3].length > 0);

  const pf = activateStarmap({ route: 'portfolio', signals: ['macro_rate_shock'], intent: '利率冲击组合压力测试' });
  const pfGal = pf.activatedGalaxies.map((g) => g.id);
  assert.ok(pfGal.includes('SG3'), '组合场景必须点亮 SG3');

  const qc = activateStarmap({ route: 'quant', signals: ['causal_claim'], intent: '量化策略回测与因果归因审计' });
  const qcGal = qc.activatedGalaxies.map((g) => g.id);
  assert.ok(qcGal.includes('SG1') && qcGal.includes('SG2'), '量化+因果信号必须同时点亮 SG1 与 SG2');
});

test('4. 相关性边协作：前视阻断 / 现金流对撞 / 缺席穿透红队 / 缺输入标不可判定', () => {
  const act = activateStarmap({
    route: 'earnings',
    signals: ['asof_leakage', 'cashflow_divergence', 'missing_disclosure'],
  });
  const trace = evaluateStarmapCollaboration({
    activation: act,
    asOf: '2026-10-30T16:00:00+08:00',
    signals: ['asof_leakage', 'cashflow_divergence', 'missing_disclosure'],
    starResults: {
      'STAR-MG1-ASOF': { status: 'blocked', anomaly: true, summary: '发现晚于 asOf 的未来披露引用' },
      'STAR-MG2-EARNINGS': { status: 'verified', anomaly: true, direction: 'bear', summary: '经营现金流与归母净利润大幅背离' },
      'STAR-MG3-DCF': { status: 'verified', direction: 'bull', summary: '按乐观增长率测算估值上行' },
      'STAR-MG1-MISSING': { status: 'verified', anomaly: true, missingInputs: true, summary: '本期突然隐去前五大客户占比披露' },
      'STAR-MG5-BEAR': { status: 'verified', summary: '红队初始就位' },
    },
  });

  assert.equal(trace.schema, 'starmap-trace/v2');
  assert.equal(trace.starStates['STAR-MG3-DCF'].status, 'blocked', 'asOf 前视泄漏必须沿 constrains 阻断 DCF 估值');
  assert.ok(trace.conflicts.some((c) => c.linkId === 'L-FIN-02'), '现金流背离必须触发 L-FIN-02 冲突账本');
  assert.ok(trace.falsifications.some((f) => f.linkId === 'L-FIN-03'), '缺席披露必须沿 L-FIN-03 穿透红队证伪');
  assert.ok(trace.indeterminables.length > 0, '未提供输入的主星系星点不得静默忽略，必须进入不可判定清单');
  assert.ok(trace.recycleCandidates.length > 0, '高冲突与不可判定应产出命题宇宙回灌候选项');
});

test('5. collideStars 直接边/二跳路径分析与 summarizeStarmapTopology 零绝对路径泄漏', () => {
  const direct = collideStars('STAR-MG2-EARNINGS', 'STAR-MG3-DCF');
  assert.equal(direct.crossGalaxy, true);
  assert.ok(direct.directLinks.some((l) => l.id === 'L-FIN-02'));

  const hop2 = collideStars('STAR-MG1-ASOF', 'STAR-MG3-SENS');
  assert.ok(hop2.twoHopPaths.some((p) => p.bridgeStarId === 'STAR-MG3-DCF'));

  const topo = summarizeStarmapTopology();
  const serialized = JSON.stringify(topo);
  assert.equal(/(?:[A-Za-z]:\\|C:\/Users|E:\/工作区)/.test(serialized), false, '拓扑摘要绝不可泄露本机绝对路径');
  assert.ok(topo.toolTiers.enhancedReadOnly.evidenceVerify.includes('ev_verify'));
  assert.ok(topo.toolTiers.enhancedReadOnly.macroNews.includes('econ_news_brief'));
  assert.ok(topo.toolTiers.enhancedReadOnly.marketLive.includes('fin_quote'));
});

console.log(`\n✅ starmap-v2.test.mjs：${passed}/${passed} 通过`);
