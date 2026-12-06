// dsh-finance-starmap · 金融星图交互面板（DSH 浏览器半侧，无外部构建依赖）
//
// 承载面：左侧栏全局面板 sidebar.panellist（id: finance-starmap / order: 50 / label: 星图）+ 主视图 main（key: finance-starmap），
// 不占用会话顶栏 conversation.view，也不注册 shell.overlay，与 dsh-rp-mode「🎴 卡库」零重叠。
// 数据源：/api/finance-starmap/v1/*（经 DSH 原生 connection.fetch 认证栅栏）；
// 本地 localStorage 仅保存 UI 偏好（视图/密度），绝不写入队列或命题研究状态。
window.__ModuleLoader__.load({
  id: 'dsh-finance-starmap',
  factory: (require) => {
    const module = { exports: {} }
    const React = require('react')
    const h = React.createElement

    const SIDEBAR_SLOT = 'sidebar.panellist'
    const MAIN_SLOT = 'main'
    const PANEL_ID = 'finance-starmap'
    const PANEL_ORDER = 50
    const PANEL_LABEL = '星图'
    const API_BASE = 'api/finance-starmap/v1'
    const UI_PREF_KEY = 'dsh-finance-starmap.ui.v1'

    // 随包冻结的目录三元组（与 knowledge/catalog-meta.json 严格一致）
    const EXPECTED_CATALOG = Object.freeze({
      version: '1.2',
      sourceSha256: '08a2b8ca2263e4d4d35c9a15c32030615b1c8296bef10013303cd7d8f2c035f5',
      catalogSha256: '3a431b5cd8f3e68c68db73494c45771d10fb7c430451b63c496253d100a26c9f',
    })

    const STATUS_ORDER = ['unclaimed', 'developing', 'carded', 'feedback', 'rejected']
    const STATUS_META = {
      unclaimed: { label: '未领取', color: '#7c8ea6', bg: 'rgba(124, 142, 166, 0.16)', glow: 'rgba(124, 142, 166, 0.35)', icon: '○' },
      developing: { label: '展开中', color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.18)', glow: 'rgba(245, 158, 11, 0.55)', icon: '◐' },
      carded: { label: '已成卡', color: '#34d399', bg: 'rgba(52, 211, 153, 0.18)', glow: 'rgba(52, 211, 153, 0.6)', icon: '✦' },
      feedback: { label: '已回灌', color: '#a78bfa', bg: 'rgba(167, 139, 250, 0.2)', glow: 'rgba(167, 139, 250, 0.65)', icon: '◈' },
      rejected: { label: '已推翻', color: '#f87171', bg: 'rgba(248, 113, 113, 0.18)', glow: 'rgba(248, 113, 113, 0.5)', icon: '✕' },
    }

    const ALLOWED_TRANSITIONS = {
      unclaimed: ['developing'],
      developing: ['unclaimed', 'carded', 'rejected'],
      carded: ['feedback', 'rejected'],
      feedback: ['rejected'],
      rejected: ['developing'],
    }

    const TABS = [
      { id: 'map', label: '星图', icon: '✦' },
      { id: 'list', label: '列表', icon: '☰' },
      { id: 'derived', label: '派生', icon: '⑂' },
      { id: 'index', label: '路线·闸门·实验', icon: '◈' },
    ]

    // ───────────── 星图 v2.0「分析星图」双宇宙常量（Wave 3）─────────────
    const UNIVERSE_MODES = [
      { id: 'analysis', label: '✦ 分析星图（v2 主/分星系）', hint: '5 主星系 + 6 专业分星系 · 34 星点 · 39 条 8 类相关性边 · 场景点亮与双星对撞' },
      { id: 'propositions', label: '◈ 命题宇宙（G01–G14）', hint: '14 星系 · 237 命题 · 五态流转 · 研究队列与三元组校验' },
    ]

    const TIER_META = {
      1: { label: 'T1', role: '观测', color: '#38bdf8' },
      2: { label: 'T2', role: '推演', color: '#a78bfa' },
      3: { label: 'T3', role: '裁决', color: '#fb923c' },
    }

    // 8 类有向相关性边的差异化渲染：实线=支撑/传导、虚线=校准/约束、橙红=对撞/证伪、翠绿=合成
    const LINK_VISUALS = {
      depends_on: { label: '前置依赖', color: '#22d3ee', width: 1.3, dash: '', shape: 'solid' },
      supports: { label: '证据支撑', color: '#5eead4', width: 1.15, dash: '', shape: 'solid' },
      propagates: { label: '冲击传导', color: '#f59e0b', width: 1.4, dash: '7 4', shape: 'dashed' },
      calibrates: { label: '参数校准', color: '#a78bfa', width: 1.3, dash: '5 4', shape: 'dashed' },
      constrains: { label: '边界约束', color: '#8fa3bf', width: 1.5, dash: '', shape: 'double' },
      contradicts: { label: '冲突对撞', color: '#fb923c', width: 1.6, dash: '3 3', shape: 'alert' },
      falsifies: { label: '证伪否决', color: '#ef4444', width: 1.75, dash: '2 3', shape: 'alert' },
      synthesizes: { label: '高阶合成', color: '#34d399', width: 1.45, dash: '', shape: 'converge' },
    }

    const ANALYSIS_SIGNALS = [
      { id: 'cashflow_divergence', label: '利润现金流背离' },
      { id: 'missing_disclosure', label: '关键披露缺席' },
      { id: 'macro_rate_shock', label: '利率/流动性冲击' },
      { id: 'causal_claim', label: '强因果宣称' },
      { id: 'asof_leakage', label: '前视泄漏风险' },
    ]

    const ANALYSIS_SCENARIOS = [
      {
        id: 'single-stock', label: '单股深度研报', icon: '✦', route: 'equity', symbol: '002738', depth: 'deep',
        intent: '单股深度研报：披露原件与时间锚点、商业模式与现金流质量、估值隐含增长、红队证伪',
        signals: ['cashflow_divergence'],
      },
      {
        id: 'earnings-mine', label: '财报季排雷', icon: '⚑', route: 'earnings', symbol: '', depth: 'standard',
        intent: '财报季排雷：利润质量、经营现金流、公告异动、关键披露缺席与不可判定边界',
        signals: ['cashflow_divergence', 'missing_disclosure'],
      },
      {
        id: 'macro-stress', label: '宏观组合压力', icon: '◎', route: 'macro', symbol: '', depth: 'standard',
        intent: '宏观变盘与组合压力：利率与流动性冲击、相关性崩塌、三档情景压力',
        signals: ['macro_rate_shock'],
      },
      {
        id: 'quant-audit', label: '量化因果审计', icon: '∑', route: 'quant', symbol: '', depth: 'deep',
        intent: '量化策略与因果审计：逐时点回放、样本外过拟合、前视泄漏、交易成本与滑点',
        signals: ['causal_claim', 'asof_leakage'],
      },
    ]

    const ENHANCED_LAYER_LABELS = {
      marketLive: '真实行情',
      evidenceVerify: '网页证据核验',
      macroNews: '一手宏经新闻',
      longTermMemory: '跨期记忆',
      localSummary: '本机摘要',
    }

    const ANALYSIS_CANVAS = { w: 1160, h: 680, cx: 580, cy: 330 }
    const TIER_RADIUS_RATIO = [0.5, 0.76, 1]

    const STYLE_ID = 'dsh-finance-starmap-styles'
    const CSS_TEXT = `
[data-starmap-root] {
  --fsm-bg: #070b14;
  --fsm-panel: #0d1322;
  --fsm-panel-2: #11192c;
  --fsm-panel-hover: #162038;
  --fsm-border: rgba(148, 163, 184, 0.15);
  --fsm-border-strong: rgba(125, 211, 252, 0.42);
  --fsm-ink: #e8eef8;
  --fsm-sub: #8fa3bf;
  --fsm-muted: #5f728f;
  --fsm-accent: #38bdf8;
  --fsm-accent-bg: rgba(56, 189, 248, 0.14);
  --fsm-gold: #f59e0b;
  --fsm-ok: #34d399;
  --fsm-bad: #f87171;
  background: radial-gradient(1200px 600px at 15% -10%, rgba(56, 189, 248, 0.08), transparent 60%),
              radial-gradient(900px 500px at 90% 5%, rgba(167, 139, 250, 0.07), transparent 55%),
              var(--fsm-bg);
  color: var(--fsm-ink);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 13px;
  line-height: 1.55;
  flex: 1;
  width: 100%;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  padding: 16px 20px 32px;
  overflow-y: auto;
  overflow-x: hidden;
}
[data-starmap-root] *, [data-starmap-root] *::before, [data-starmap-root] *::after {
  box-sizing: border-box;
}
[data-starmap-root] button:focus-visible,
[data-starmap-root] input:focus-visible,
[data-starmap-root] select:focus-visible,
[data-starmap-root] textarea:focus-visible,
[data-starmap-root] [tabindex]:focus-visible {
  outline: 2px solid var(--fsm-accent);
  outline-offset: 2px;
}
.fsm-shell {
  max-width: 1460px;
  margin: 0 auto;
  display: grid;
  gap: 14px;
}
.fsm-card {
  background: linear-gradient(180deg, rgba(17, 25, 44, 0.94), rgba(11, 17, 31, 0.96));
  border: 1px solid var(--fsm-border);
  border-radius: 14px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.28);
}
.fsm-header {
  padding: 14px 18px;
  display: grid;
  gap: 12px;
}
.fsm-header-top {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.fsm-brand {
  display: flex;
  align-items: center;
  gap: 10px;
}
.fsm-brand-title {
  font-size: 18px;
  font-weight: 700;
  letter-spacing: 0.4px;
  background: linear-gradient(90deg, #f8fafc, #7dd3fc 70%, #c4b5fd);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}
.fsm-kpis {
  display: flex;
  gap: 14px;
  flex-wrap: wrap;
  margin-left: auto;
  align-items: center;
}
.fsm-kpi {
  display: grid;
  gap: 1px;
  padding: 4px 10px;
  border-left: 1px solid var(--fsm-border);
}
.fsm-kpi-val {
  font-size: 18px;
  font-weight: 700;
  line-height: 1.15;
  font-variant-numeric: tabular-nums;
}
.fsm-kpi-lbl {
  font-size: 11px;
  color: var(--fsm-sub);
}
.fsm-progress-bar {
  height: 5px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.12);
  overflow: hidden;
  display: flex;
}
.fsm-nav-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.fsm-tabs {
  display: inline-flex;
  gap: 4px;
  padding: 3px;
  border-radius: 10px;
  background: rgba(7, 11, 20, 0.68);
  border: 1px solid var(--fsm-border);
}
.fsm-tab {
  border: 1px solid transparent;
  background: transparent;
  color: var(--fsm-sub);
  padding: 6px 13px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: all 0.16s ease;
}
.fsm-tab:hover { color: var(--fsm-ink); background: rgba(148, 163, 184, 0.08); }
.fsm-tab[aria-selected="true"] {
  color: #e0f2fe;
  background: rgba(56, 189, 248, 0.16);
  border-color: rgba(56, 189, 248, 0.36);
  font-weight: 600;
}
.fsm-btn {
  border: 1px solid var(--fsm-border);
  background: rgba(17, 25, 44, 0.85);
  color: var(--fsm-ink);
  border-radius: 8px;
  padding: 5px 11px;
  font-size: 12px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  transition: border-color 0.15s, background 0.15s;
  font-family: inherit;
  white-space: nowrap;
}
.fsm-btn:hover:not(:disabled) {
  border-color: var(--fsm-border-strong);
  background: var(--fsm-panel-hover);
}
.fsm-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.fsm-btn-primary {
  background: linear-gradient(135deg, #0284c7, #2563eb);
  border-color: rgba(125, 211, 252, 0.45);
  color: #fff;
  font-weight: 600;
}
.fsm-btn-primary:hover:not(:disabled) {
  background: linear-gradient(135deg, #0369a1, #1d4ed8);
}
.fsm-btn-ghost {
  background: transparent;
}
.fsm-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 11.5px;
  line-height: 1.5;
  white-space: nowrap;
  border: 1px solid transparent;
}
.fsm-filter-bar {
  padding: 12px 14px;
  display: grid;
  gap: 10px;
}
.fsm-filter-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
}
.fsm-input, .fsm-select, .fsm-textarea {
  background: rgba(7, 11, 20, 0.78);
  border: 1px solid var(--fsm-border);
  color: var(--fsm-ink);
  border-radius: 8px;
  padding: 6px 10px;
  font-size: 12.5px;
  font-family: inherit;
}
.fsm-input::placeholder, .fsm-textarea::placeholder { color: var(--fsm-muted); }
.fsm-search { flex: 1 1 240px; min-width: 160px; }
.fsm-status-chips {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  align-items: center;
}
.fsm-chip {
  border: 1px solid var(--fsm-border);
  background: rgba(15, 23, 42, 0.65);
  color: var(--fsm-sub);
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 11.5px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-family: inherit;
}
.fsm-chip[data-active="true"] {
  border-color: var(--fsm-border-strong);
  background: var(--fsm-accent-bg);
  color: #e0f2fe;
  font-weight: 600;
}
.fsm-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 360px;
  gap: 14px;
  align-items: start;
}
.fsm-side {
  display: grid;
  gap: 14px;
  position: sticky;
  top: 12px;
}
.fsm-galaxy-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(195px, 1fr));
  gap: 10px;
}
.fsm-galaxy-card {
  background: radial-gradient(circle at 50% 35%, rgba(56, 189, 248, 0.08), rgba(9, 14, 26, 0.92) 72%);
  border: 1px solid var(--fsm-border);
  border-radius: 12px;
  padding: 10px;
  display: grid;
  gap: 6px;
  transition: border-color 0.18s, transform 0.18s, box-shadow 0.18s;
}
.fsm-galaxy-card:hover {
  border-color: rgba(125, 211, 252, 0.36);
  transform: translateY(-1px);
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.32);
}
.fsm-galaxy-card[data-active="true"] {
  border-color: var(--fsm-accent);
  box-shadow: 0 0 0 1px rgba(56, 189, 248, 0.35), 0 10px 24px rgba(14, 165, 233, 0.14);
}
.fsm-galaxy-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.fsm-galaxy-title {
  background: transparent;
  border: none;
  color: var(--fsm-ink);
  font-weight: 600;
  font-size: 12.5px;
  padding: 0;
  cursor: pointer;
  text-align: left;
  font-family: inherit;
}
.fsm-galaxy-title:hover { color: var(--fsm-accent); text-decoration: underline; }
.fsm-star-btn {
  cursor: pointer;
  transition: transform 0.15s ease;
}
.fsm-star-btn:hover { filter: brightness(1.3); }
@keyframes fsmPulse {
  0%, 100% { opacity: 0.95; }
  50% { opacity: 0.45; }
}
.fsm-star-pulse { animation: fsmPulse 2.2s ease-in-out infinite; }
.fsm-canvas-wrap {
  position: relative;
  border-radius: 12px;
  border: 1px solid var(--fsm-border);
  background: radial-gradient(ellipse at 50% 48%, #0e182e 0%, #070b14 78%);
  overflow: hidden;
  user-select: none;
}
.fsm-canvas-toolbar {
  position: absolute;
  top: 10px;
  right: 10px;
  display: flex;
  gap: 6px;
  z-index: 4;
}
.fsm-canvas-legend {
  position: absolute;
  bottom: 10px;
  left: 12px;
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  background: rgba(7, 11, 20, 0.8);
  border: 1px solid var(--fsm-border);
  border-radius: 999px;
  padding: 4px 12px;
  font-size: 11px;
  color: var(--fsm-sub);
  z-index: 4;
}
.fsm-tooltip {
  position: absolute;
  top: 10px;
  left: 12px;
  max-width: 320px;
  background: rgba(11, 18, 34, 0.94);
  border: 1px solid rgba(125, 211, 252, 0.35);
  border-radius: 10px;
  padding: 8px 11px;
  font-size: 12px;
  pointer-events: none;
  z-index: 5;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
}
.fsm-list-row {
  display: grid;
  grid-template-columns: 98px minmax(0, 1fr) auto;
  gap: 10px;
  align-items: center;
  padding: 9px 12px;
  border-bottom: 1px solid var(--fsm-border);
  cursor: pointer;
  transition: background 0.14s;
}
.fsm-list-row:hover { background: rgba(56, 189, 248, 0.06); }
.fsm-list-row[data-selected="true"] {
  background: rgba(56, 189, 248, 0.12);
  border-left: 3px solid var(--fsm-accent);
  padding-left: 9px;
}
.fsm-drawer {
  padding: 14px 16px;
  display: grid;
  gap: 12px;
  max-height: 76vh;
  overflow-y: auto;
}
.fsm-drawer-field {
  display: grid;
  gap: 3px;
}
.fsm-drawer-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--fsm-sub);
  text-transform: uppercase;
  letter-spacing: 0.4px;
}
.fsm-queue {
  padding: 12px 14px;
  display: grid;
  gap: 9px;
}
.fsm-queue-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 8px;
  background: rgba(7, 11, 20, 0.6);
  border: 1px solid var(--fsm-border);
}
.fsm-modal-mask {
  position: fixed;
  inset: 0;
  z-index: 80;
  background: rgba(2, 6, 14, 0.72);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}
.fsm-modal {
  width: min(760px, 95vw);
  max-height: 86vh;
  display: grid;
  gap: 12px;
  padding: 16px 18px;
  overflow-y: auto;
}
.fsm-banner-err {
  border: 1px solid rgba(248, 113, 113, 0.45);
  border-left: 4px solid #f87171;
  background: rgba(248, 113, 113, 0.1);
  border-radius: 12px;
  padding: 12px 16px;
  display: grid;
  gap: 6px;
}
.fsm-index-grid {
  display: grid;
  gap: 14px;
}
.fsm-stage-btn {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--fsm-border);
  background: rgba(7, 11, 20, 0.58);
  color: var(--fsm-ink);
  cursor: pointer;
  font-size: 12px;
  font-family: inherit;
  text-align: left;
}
.fsm-stage-btn:hover { border-color: var(--fsm-border-strong); background: rgba(56, 189, 248, 0.1); }
.fsm-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
}
@media (max-width: 960px) {
  .fsm-workspace {
    grid-template-columns: minmax(0, 1fr);
  }
  .fsm-side {
    position: static;
  }
  .fsm-drawer {
    max-height: none;
  }
}
@media (max-width: 720px) {
  [data-starmap-root] {
    padding: 10px 10px 22px;
  }
  .fsm-header {
    padding: 12px;
  }
  .fsm-kpis {
    margin-left: 0;
    gap: 8px;
  }
  .fsm-kpi {
    padding: 2px 8px;
  }
  .fsm-galaxy-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .fsm-list-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
}
/* ──────── 双宇宙模式切换器（Wave 3）──────── */
.fsm-universe-switch {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 8px 12px;
}
.fsm-universe-tabs {
  display: inline-flex;
  gap: 4px;
  padding: 3px;
  border-radius: 999px;
  background: rgba(7, 11, 20, 0.82);
  border: 1px solid var(--fsm-border);
  flex-wrap: wrap;
}
.fsm-universe-tab {
  border: none;
  background: transparent;
  color: var(--fsm-sub);
  font-family: inherit;
  font-size: 12px;
  line-height: 1.3;
  padding: 5px 12px;
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
}
.fsm-universe-tab:hover { color: var(--fsm-ink); background: rgba(148, 163, 184, 0.1); }
.fsm-universe-tab[data-active="true"] {
  background: linear-gradient(120deg, rgba(56, 189, 248, 0.26), rgba(167, 139, 250, 0.26));
  color: #e0f2fe;
  font-weight: 700;
  box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.4);
}
.fsm-universe-hint {
  font-size: 11.5px;
  color: var(--fsm-sub);
  margin-left: auto;
  min-width: 0;
  overflow-wrap: anywhere;
}
/* ──────── 分析星图视图（Wave 3）──────── */
.fsm-an-wrap {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.fsm-an-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 372px;
  gap: 14px;
  align-items: start;
  min-width: 0;
}
.fsm-an-main {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.fsm-an-side {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.fsm-an-card {
  padding: 11px 13px;
  display: grid;
  gap: 8px;
  min-width: 0;
}
.fsm-an-card-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  font-weight: 700;
  color: #bae6fd;
  letter-spacing: 0.2px;
  flex-wrap: wrap;
}
.fsm-an-canvas {
  position: relative;
  border-radius: 12px;
  border: 1px solid var(--fsm-border);
  background: radial-gradient(ellipse at 50% 48%, #0c1527 0%, #060a12 78%);
  overflow: hidden;
  min-width: 0;
}
/* 只作用于主画布的直接子 SVG：绝不能下探到图例里的 8 个 16×6 小图标 */
.fsm-an-canvas > svg {
  display: block;
  width: 100%;
  height: clamp(420px, 60vh, 620px);
}
/* 图例：底部紧凑横排条（覆盖共享 .fsm-canvas-legend 的绝对定位，别名类避免影响命题宇宙画布） */
.fsm-an-canvas .fsm-canvas-legend {
  position: static;
  z-index: auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  padding: 10px 14px;
  border: 0;
  border-top: 1px solid var(--fsm-border);
  border-radius: 0;
  background: rgba(7, 11, 20, 0.72);
  font-size: 11px;
}
.fsm-an-canvas .fsm-canvas-legend > span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
  flex: 0 0 auto;
}
.fsm-an-canvas .fsm-canvas-legend svg {
  width: 16px;
  height: 6px;
  min-width: 16px;
  flex: 0 0 16px;
}
.fsm-an-tooltip {
  position: absolute;
  right: 12px;
  bottom: 12px;
  max-width: 42%;
  display: grid;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(11, 18, 34, 0.94);
  border: 1px solid rgba(125, 211, 252, 0.42);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.45);
  font-size: 11.5px;
  color: #e2e8f0;
  line-height: 1.5;
  pointer-events: none;
  word-break: break-word;
}
.fsm-an-empty {
  font-size: 11.5px;
  color: var(--fsm-sub);
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.fsm-an-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}
.fsm-an-quote {
  font-size: 12px;
  line-height: 1.65;
  color: var(--fsm-ink);
  background: rgba(56, 189, 248, 0.07);
  border-left: 2px solid rgba(56, 189, 248, 0.5);
  border-radius: 6px;
  padding: 7px 9px;
  overflow-wrap: anywhere;
}
.fsm-an-kv {
  font-size: 11.5px;
  color: var(--fsm-sub);
  overflow-wrap: anywhere;
}
.fsm-an-kv b { color: var(--fsm-ink); font-weight: 600; }
.fsm-an-tier-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10.5px;
  font-weight: 700;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid currentColor;
  line-height: 1.5;
}
.fsm-an-scenario-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(132px, 1fr));
  gap: 8px;
}
.fsm-an-scenario {
  display: grid;
  gap: 2px;
  padding: 7px 9px;
  border-radius: 10px;
  border: 1px solid var(--fsm-border);
  background: rgba(7, 11, 20, 0.6);
  color: var(--fsm-ink);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  min-width: 0;
}
.fsm-an-scenario:hover { border-color: var(--fsm-border-strong); background: rgba(56, 189, 248, 0.1); }
.fsm-an-scenario[data-active="true"] {
  border-color: var(--fsm-accent);
  background: linear-gradient(140deg, rgba(56, 189, 248, 0.2), rgba(167, 139, 250, 0.14));
  box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.3);
}
.fsm-an-scenario small { color: var(--fsm-sub); font-size: 10.5px; }
.fsm-an-chain {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(168px, 1fr));
  gap: 8px;
}
.fsm-an-chain-col {
  border: 1px solid var(--fsm-border);
  border-radius: 10px;
  background: rgba(7, 11, 20, 0.55);
  padding: 7px 9px;
  display: grid;
  gap: 5px;
  min-width: 0;
}
.fsm-an-chain-step {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr);
  gap: 5px;
  align-items: start;
  font-size: 11.5px;
  color: var(--fsm-ink);
  line-height: 1.45;
}
.fsm-an-chain-idx {
  font-size: 10px;
  font-weight: 700;
  color: var(--fsm-sub);
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.fsm-an-select,
.fsm-an-input {
  width: 100%;
  min-width: 0;
  background: rgba(7, 11, 20, 0.76);
  border: 1px solid var(--fsm-border);
  border-radius: 8px;
  color: var(--fsm-ink);
  font-family: inherit;
  font-size: 11.5px;
  padding: 5px 7px;
}
.fsm-an-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
  min-width: 0;
}
.fsm-an-collide-pair {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  align-items: center;
  min-width: 0;
}
.fsm-an-axis {
  font-size: 10.5px;
  color: #c4b5fd;
  border: 1px dashed rgba(167, 139, 250, 0.5);
  border-radius: 6px;
  padding: 1px 6px;
}
.fsm-an-note {
  font-size: 11px;
  color: var(--fsm-muted);
  line-height: 1.55;
  overflow-wrap: anywhere;
}
@keyframes fsmAnHalo {
  0%, 100% { opacity: 0.45; }
  50% { opacity: 0.95; }
}
.fsm-an-halo { animation: fsmAnHalo 3s ease-in-out infinite; }
@media (max-width: 960px) {
  .fsm-an-workspace { grid-template-columns: minmax(0, 1fr); }
  .fsm-an-side { position: static; }
  .fsm-universe-hint { margin-left: 0; }
}
@media (max-width: 720px) {
  .fsm-an-row { grid-template-columns: minmax(0, 1fr); }
}
`

    function injectStyles() {
      if (typeof document === 'undefined') return
      if (document.getElementById(STYLE_ID)) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = CSS_TEXT
      document.head.appendChild(style)
    }

    function loadUiPrefs() {
      try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(UI_PREF_KEY) : null
        if (!raw) return { view: 'map', mapStyle: 'constellation', compact: false, universe: 'analysis' }
        const p = JSON.parse(raw)
        return {
          view: ['map', 'list', 'derived', 'index'].includes(p?.view) ? p.view : 'map',
          mapStyle: ['constellation', 'cards'].includes(p?.mapStyle) ? p.mapStyle : 'constellation',
          compact: Boolean(p?.compact),
          universe: ['analysis', 'propositions'].includes(p?.universe) ? p.universe : 'analysis',
        }
      } catch {
        return { view: 'map', mapStyle: 'constellation', compact: false, universe: 'analysis' }
      }
    }

    function saveUiPrefs(prefs) {
      try {
        if (typeof localStorage === 'undefined') return
        // 白名单：仅允许保存视图、密度与双宇宙模式偏好，严禁写入队列或研究状态
        localStorage.setItem(UI_PREF_KEY, JSON.stringify({
          view: prefs.view,
          mapStyle: prefs.mapStyle,
          compact: Boolean(prefs.compact),
          universe: ['analysis', 'propositions'].includes(prefs.universe) ? prefs.universe : 'analysis',
        }))
      } catch {
        // 忽略无痕/受限环境
      }
    }

    function resolveUrl(endpoint) {
      try {
        return new URL(`${API_BASE}/${endpoint}`, document.baseURI).toString()
      } catch {
        return `/${API_BASE}/${endpoint}`
      }
    }

    function canFetch() {
      return typeof document !== 'undefined' && document.baseURI && !/^file:/i.test(document.baseURI)
    }

    function makeUuid() {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID()
      }
      return 'req-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
    }

    function verifyTriple(actual) {
      const diffs = []
      for (const field of ['version', 'sourceSha256', 'catalogSha256']) {
        if ((actual?.[field] ?? null) !== EXPECTED_CATALOG[field]) {
          diffs.push({ field, expected: EXPECTED_CATALOG[field], actual: actual?.[field] ?? null })
        }
      }
      return diffs
    }

    function tripleHeaders() {
      return {
        'X-Roadmap-Version': EXPECTED_CATALOG.version,
        'X-Roadmap-Source-Sha256': EXPECTED_CATALOG.sourceSha256,
        'X-Roadmap-Catalog-Sha256': EXPECTED_CATALOG.catalogSha256,
      }
    }

    function fmtTime(iso) {
      if (!iso) return ''
      try {
        return new Date(iso).toLocaleString()
      } catch {
        return String(iso)
      }
    }

    /** 尽力将研究指令填入 DSH 对话输入框（与 dsh-rp-mode 相同策略），失败时自动退回剪贴板。 */
    async function insertOrCopyText(text) {
      try {
        if (typeof document !== 'undefined') {
          const candidates = [...document.querySelectorAll('textarea, [contenteditable="true"]')]
            .filter((el) => !el.closest('[data-starmap-root]') && el.offsetParent !== null)
          const box = candidates[candidates.length - 1]
          if (box && box.tagName === 'TEXTAREA') {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
            if (setter) setter.call(box, text)
            else box.value = text
            box.dispatchEvent(new Event('input', { bubbles: true }))
            box.focus()
            return 'inserted'
          }
        }
      } catch {
        // 降级剪贴板
      }
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text)
          return 'copied'
        }
      } catch {
        // 返回 fallback 提示手动复制
      }
      return 'manual'
    }

    /** 确定性星系坐标（14 星系在 1160x680 宇宙画布上的双环星轨布局）。 */
    function computeGalaxyLayout(galaxies) {
      const cx = 580
      const cy = 330
      const positions = new Map()
      const innerCount = Math.min(6, galaxies.length)
      const outerCount = Math.max(0, galaxies.length - innerCount)
      galaxies.forEach((g, idx) => {
        let x, y, r
        if (idx < innerCount) {
          const angle = -Math.PI / 2 + (idx / innerCount) * Math.PI * 2
          x = cx + Math.cos(angle) * 205
          y = cy + Math.sin(angle) * 135
          r = 52
        } else {
          const oi = idx - innerCount
          const angle = -Math.PI / 2 + ((oi + 0.5) / Math.max(1, outerCount)) * Math.PI * 2
          x = cx + Math.cos(angle) * 420
          y = cy + Math.sin(angle) * 240
          r = 50
        }
        positions.set(g.id, { x, y, r, galaxy: g })
      })
      return positions
    }

    /** 计算每个命题在全景星图画布中的确定性坐标。 */
    function computeStarPositions(galaxies, items) {
      const gLayout = computeGalaxyLayout(galaxies)
      const byGalaxy = new Map()
      const derived = []
      for (const item of items) {
        if (item.kind === 'original' && item.galaxy && gLayout.has(item.galaxy)) {
          if (!byGalaxy.has(item.galaxy)) byGalaxy.set(item.galaxy, [])
          byGalaxy.get(item.galaxy).push(item)
        } else {
          derived.push(item)
        }
      }
      const coords = new Map()
      for (const [gid, list] of byGalaxy.entries()) {
        const center = gLayout.get(gid)
        list.sort((a, b) => a.id.localeCompare(b.id))
        const n = list.length
        list.forEach((item, i) => {
          const ring = i % 2 === 0 ? 0.52 : 0.94
          const angle = (i / Math.max(1, n)) * Math.PI * 2 - Math.PI / 3
          const rx = center.r * ring
          const ry = center.r * ring * 0.68
          const tilt = (gid.charCodeAt(2) % 5 - 2) * 0.16
          const dx = Math.cos(angle) * rx
          const dy = Math.sin(angle) * ry
          const x = center.x + dx * Math.cos(tilt) - dy * Math.sin(tilt)
          const y = center.y + dx * Math.sin(tilt) + dy * Math.cos(tilt)
          coords.set(item.id, { x, y, item })
        })
      }
      // 派生命题沿外围星环排列
      derived.sort((a, b) => a.id.localeCompare(b.id))
      const dn = derived.length
      derived.forEach((item, i) => {
        const angle = -Math.PI / 2 + (i / Math.max(1, dn)) * Math.PI * 2
        const x = 580 + Math.cos(angle) * 538
        const y = 330 + Math.sin(angle) * 308
        coords.set(item.id, { x, y, item })
      })
      return { gLayout, coords }
    }

    function StatusPill({ status, small }) {
      const m = STATUS_META[status] || STATUS_META.unclaimed
      return h('span', {
        className: 'fsm-pill',
        style: {
          color: m.color,
          background: m.bg,
          borderColor: `${m.color}44`,
          fontSize: small ? 11 : 11.5,
          padding: small ? '1px 7px' : '2px 9px',
        },
      }, h('span', { 'aria-hidden': 'true' }, m.icon), m.label)
    }

    // ──────────────────────── 1. 顶栏 Header ────────────────────────

    function PanelHeader({
      boot, catalog, revision, statusCounts, activeView, onSelectView,
      onRefresh, refreshing, showTriple, onToggleTriple,
    }) {
      const counts = boot?.counts || { original: 200, derived: 37, propositions: 237, experiments: 38, gates: 12, galaxies: 14 }
      const total = Math.max(1, counts.propositions || 1)
      const tabRefs = React.useRef([])

      const onTabKeyDown = (e, idx) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault()
          const next = (idx + (e.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length
          onSelectView(TABS[next].id)
          tabRefs.current[next]?.focus()
        }
      }

      return h('header', { className: 'fsm-card fsm-header', 'data-starmap': 'header' },
        h('div', { className: 'fsm-header-top' },
          h('div', { className: 'fsm-brand' },
            h('svg', { width: 32, height: 32, viewBox: '0 0 36 36', 'aria-hidden': 'true' },
              h('ellipse', { cx: 18, cy: 18, rx: 14, ry: 6.5, fill: 'none', stroke: '#38bdf8', strokeWidth: 1.3, transform: 'rotate(-24 18 18)', opacity: 0.85 }),
              h('ellipse', { cx: 18, cy: 18, rx: 13, ry: 5.5, fill: 'none', stroke: '#a78bfa', strokeWidth: 1.1, transform: 'rotate(32 18 18)', opacity: 0.7 }),
              h('circle', { cx: 18, cy: 18, r: 3.4, fill: '#34d399' }),
              h('circle', { cx: 28, cy: 12, r: 2.1, fill: '#7dd3fc' }),
              h('circle', { cx: 9, cy: 23, r: 1.8, fill: '#f59e0b' }),
            ),
            h('div', null,
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                h('span', { className: 'fsm-brand-title' }, '金融星图 · 命题宇宙'),
                h('span', { className: 'fsm-pill', style: { color: '#7dd3fc', background: 'rgba(56, 189, 248, 0.14)', borderColor: 'rgba(56, 189, 248, 0.3)' } },
                  '金融星图模式 v0.5'),
              ),
              h('div', { style: { fontSize: 11.5, color: 'var(--fsm-sub)' } },
                '14 星系 · 可证伪金融智能体命题总纲 · 实时五态审计与研究队列'),
            ),
          ),
          h('div', { className: 'fsm-kpis' },
            h('div', { className: 'fsm-kpi' },
              h('span', { className: 'fsm-kpi-val' }, String(counts.original)),
              h('span', { className: 'fsm-kpi-lbl' }, '原始命题'),
            ),
            h('div', { className: 'fsm-kpi' },
              h('span', { className: 'fsm-kpi-val', style: { color: '#34d399' } }, String(statusCounts?.carded ?? 0)),
              h('span', { className: 'fsm-kpi-lbl' }, '已成卡'),
            ),
            h('div', { className: 'fsm-kpi' },
              h('span', { className: 'fsm-kpi-val', style: { color: '#f59e0b' } }, String(statusCounts?.developing ?? 0)),
              h('span', { className: 'fsm-kpi-lbl' }, '展开中'),
            ),
            h('div', { className: 'fsm-kpi' },
              h('span', { className: 'fsm-kpi-val', style: { color: '#7dd3fc' } }, String(counts.experiments)),
              h('span', { className: 'fsm-kpi-lbl' }, '本地实验'),
            ),
            h('div', { className: 'fsm-kpi' },
              h('span', { className: 'fsm-kpi-val' }, String(counts.gates)),
              h('span', { className: 'fsm-kpi-lbl' }, '分岔闸门'),
            ),
          ),
        ),
        // 五态占比细条
        h('div', { className: 'fsm-progress-bar', title: STATUS_ORDER.map((s) => `${STATUS_META[s].label} ${statusCounts?.[s] ?? 0}`).join(' / ') },
          ...STATUS_ORDER.map((s) => {
            const n = statusCounts?.[s] ?? 0
            if (!n) return null
            return h('div', {
              key: s,
              style: { width: `${(n / total) * 100}%`, background: STATUS_META[s].color, transition: 'width 0.3s ease' },
            })
          }),
        ),
        // 视图导航 + 同源指纹徽章
        h('div', { className: 'fsm-nav-row' },
          h('div', { className: 'fsm-tabs', role: 'tablist', 'aria-label': '星图视图切换' },
            ...TABS.map((t, idx) => h('button', {
              key: t.id,
              ref: (el) => { tabRefs.current[idx] = el },
              type: 'button',
              role: 'tab',
              className: 'fsm-tab',
              'aria-selected': activeView === t.id ? 'true' : 'false',
              tabIndex: activeView === t.id ? 0 : -1,
              onClick: () => onSelectView(t.id),
              onKeyDown: (e) => onTabKeyDown(e, idx),
            }, h('span', { 'aria-hidden': 'true' }, t.icon), t.label)),
          ),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
            h('button', {
              type: 'button',
              className: 'fsm-btn',
              'data-starmap': 'catalog-status',
              onClick: onToggleTriple,
            }, `✓ 目录 v${catalog?.version || EXPECTED_CATALOG.version} · rev ${revision} ${showTriple ? '▴' : '▾'}`),
            h('button', {
              type: 'button',
              className: 'fsm-btn',
              disabled: refreshing,
              onClick: onRefresh,
            }, refreshing ? '同步中…' : '↻ 刷新快照'),
          ),
        ),
        showTriple
          ? h('div', {
            'data-starmap': 'triple-detail',
            style: {
              padding: '8px 12px', borderRadius: 10, background: 'rgba(7, 11, 20, 0.72)',
              border: '1px solid var(--fsm-border)', fontSize: 11.5, color: 'var(--fsm-sub)',
              display: 'grid', gap: 4, wordBreak: 'break-all',
            },
          },
          h('div', null, `目录版本：v${catalog?.version} · 当前分区 revision：${revision}`),
          h('div', null, `sourceSha256：${catalog?.sourceSha256}`),
          h('div', null, `catalogSha256：${catalog?.catalogSha256}`),
          h('div', { style: { color: '#34d399' } }, '✓ 客户端预期三元组与宿主实时校验一致，与 finance_roadmap 工具同源。'))
          : null,
      )
    }

    // ──────────────────────── 2. 筛选栏 FilterBar ────────────────────────

    function FilterBar({
      filters, activeView, galaxies, tracks, statusCounts, onChange, onClear, searchRef, totalMatched,
    }) {
      const galaxyDisabled = activeView === 'derived'
      const hasActive = Boolean(filters.q || filters.galaxy || filters.status || filters.track || filters.stage || (activeView === 'list' && filters.kind))

      return h('section', { className: 'fsm-card fsm-filter-bar', 'data-starmap': 'filter-bar' },
        h('div', { className: 'fsm-filter-row' },
          h('input', {
            ref: searchRef,
            type: 'search',
            className: 'fsm-input fsm-search',
            maxLength: 64,
            value: filters.q,
            placeholder: '检索编号 / 命题 / 实验 / 关键词（支持全角 Ｐ－Ｘ－１８，按 / 聚焦）…',
            'aria-label': '搜索命题、实验或关键词',
            onChange: (e) => onChange({ q: e.target.value }),
          }),
          h('select', {
            className: 'fsm-select',
            value: galaxyDisabled ? '' : filters.galaxy,
            disabled: galaxyDisabled,
            'aria-label': '按星系筛选',
            onChange: (e) => onChange({ galaxy: e.target.value, stage: '' }),
          },
          h('option', { value: '' }, galaxyDisabled ? '派生视图不含星系' : '全部 14 星系'),
          ...(galaxies || []).map((g) => h('option', { key: g.id, value: g.id }, `${g.id} ${g.name}`))),
          h('select', {
            className: 'fsm-select',
            value: filters.track,
            'aria-label': '按路线筛选',
            onChange: (e) => onChange({ track: e.target.value, stage: '' }),
          },
          h('option', { value: '' }, '全部 4 条路线'),
          ...(tracks || []).map((t) => h('option', { key: t.id, value: t.id }, `${t.id} ${t.name}`))),
          activeView === 'list'
            ? h('select', {
              className: 'fsm-select',
              value: filters.kind,
              'aria-label': '按命题类型筛选',
              onChange: (e) => onChange({ kind: e.target.value }),
            },
            h('option', { value: '' }, '全部类型（237）'),
            h('option', { value: 'original' }, '原始命题（200）'),
            h('option', { value: 'derived' }, '派生命题（37）'))
            : null,
          h('button', {
            type: 'button',
            className: 'fsm-btn fsm-btn-ghost',
            disabled: !hasActive,
            onClick: onClear,
          }, '清空筛选'),
        ),
        h('div', { className: 'fsm-filter-row', style: { justifyContent: 'space-between' } },
          h('div', { className: 'fsm-status-chips', role: 'group', 'aria-label': '按五态筛选' },
            h('button', {
              type: 'button',
              className: 'fsm-chip',
              'data-active': !filters.status ? 'true' : 'false',
              onClick: () => onChange({ status: '' }),
            }, '全部状态'),
            ...STATUS_ORDER.map((s) => h('button', {
              key: s,
              type: 'button',
              className: 'fsm-chip',
              'data-active': filters.status === s ? 'true' : 'false',
              onClick: () => onChange({ status: filters.status === s ? '' : s }),
            },
            h('span', { style: { color: STATUS_META[s].color } }, STATUS_META[s].icon),
            STATUS_META[s].label,
            h('span', { style: { opacity: 0.7 } }, String(statusCounts?.[s] ?? 0)))),
            filters.stage
              ? h('span', { className: 'fsm-pill', style: { color: '#7dd3fc', background: 'rgba(56,189,248,0.16)', borderColor: 'rgba(56,189,248,0.4)' } },
                `阶段范围：${filters.track} 第 ${filters.stage} 段`,
                h('button', {
                  type: 'button',
                  style: { background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: '0 2px' },
                  'aria-label': '清除阶段范围',
                  onClick: () => onChange({ stage: '' }),
                }, '✕'))
              : null,
          ),
          h('span', { style: { fontSize: 12, color: 'var(--fsm-sub)' }, 'data-starmap': 'result-count' },
            `当前匹配 ${totalMatched} 条命题`),
        ),
      )
    }

    // ──────────────────────── 3A. 交互式全景星座画布 ────────────────────────

    function ConstellationCanvas({
      galaxies, allItems, matchedIds, selectedId, onSelectProp, onFocusGalaxy, focusedGalaxy,
    }) {
      const [zoom, setZoom] = React.useState(1)
      const [pan, setPan] = React.useState({ x: 0, y: 0 })
      const [dragging, setDragging] = React.useState(null)
      const [hoveredId, setHoveredId] = React.useState(null)

      const { gLayout, coords } = React.useMemo(
        () => computeStarPositions(galaxies || [], allItems || []),
        [galaxies, allItems],
      )

      const activeFocusId = hoveredId || selectedId
      const activeNode = activeFocusId ? coords.get(activeFocusId) : null

      // 点击星系时平滑聚焦到该星系区域
      React.useEffect(() => {
        if (!focusedGalaxy) {
          setZoom(1)
          setPan({ x: 0, y: 0 })
          return
        }
        const g = gLayout.get(focusedGalaxy)
        if (!g) return
        setZoom(2.15)
        setPan({ x: 580 - g.x, y: 330 - g.y })
      }, [focusedGalaxy, gLayout])

      const relatedEdges = React.useMemo(() => {
        if (!activeNode) return []
        const list = []
        const src = activeNode
        const seen = new Set()
        // 出边：activeNode.related
        for (const rid of src.item.related || []) {
          const dst = coords.get(rid)
          if (dst && !seen.has(rid)) {
            seen.add(rid)
            list.push({ from: src, to: dst, key: `${src.item.id}->${rid}` })
          }
        }
        // 入边：其他节点指向 activeNode
        for (const [id, node] of coords.entries()) {
          if (id === src.item.id || seen.has(id)) continue
          if ((node.item.related || []).includes(src.item.id)) {
            seen.add(id)
            list.push({ from: node, to: src, key: `${id}->${src.item.id}` })
          }
        }
        return list
      }, [activeNode, coords])

      const onWheel = (e) => {
        e.preventDefault()
        const factor = e.deltaY < 0 ? 1.14 : 0.88
        setZoom((z) => Math.max(0.65, Math.min(3.4, Number((z * factor).toFixed(3)))))
      }

      const onPointerDown = (e) => {
        if (e.target.closest('[data-star-node]') || e.target.closest('[data-galaxy-label]')) return
        setDragging({ x: e.clientX, y: e.clientY, startPan: { ...pan } })
      }
      const onPointerMove = (e) => {
        if (!dragging) return
        const dx = (e.clientX - dragging.x) / zoom
        const dy = (e.clientY - dragging.y) / zoom
        setPan({ x: dragging.startPan.x + dx, y: dragging.startPan.y + dy })
      }
      const onPointerUp = () => setDragging(null)

      const vbW = 1160 / zoom
      const vbH = 680 / zoom
      const vbX = 580 - pan.x - vbW / 2
      const vbY = 330 - pan.y - vbH / 2

      return h('div', {
        className: 'fsm-canvas-wrap',
        'data-starmap': 'constellation-canvas',
        onWheel,
        onPointerDown,
        onPointerMove,
        onPointerUp,
        onPointerLeave: () => { setDragging(null); setHoveredId(null) },
        style: { cursor: dragging ? 'grabbing' : 'grab' },
      },
      h('div', { className: 'fsm-canvas-toolbar' },
        focusedGalaxy
          ? h('button', { type: 'button', className: 'fsm-btn', onClick: () => onFocusGalaxy('') }, '← 返回全景')
          : null,
        h('button', { type: 'button', className: 'fsm-btn', 'aria-label': '放大星图', onClick: () => setZoom((z) => Math.min(3.4, +(z * 1.25).toFixed(2))) }, '＋'),
        h('button', { type: 'button', className: 'fsm-btn', 'aria-label': '缩小星图', onClick: () => setZoom((z) => Math.max(0.65, +(z * 0.8).toFixed(2))) }, '－'),
        h('button', {
          type: 'button',
          className: 'fsm-btn',
          onClick: () => { setZoom(1); setPan({ x: 0, y: 0 }); onFocusGalaxy('') },
        }, '重置视角'),
      ),
      activeNode
        ? h('div', { className: 'fsm-tooltip' },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4, flexWrap: 'wrap' } },
            h('strong', { style: { color: '#7dd3fc' } }, activeNode.item.id),
            h(StatusPill, { status: activeNode.item.status, small: true }),
            activeNode.item.galaxy
              ? h('span', { style: { fontSize: 11, color: 'var(--fsm-sub)' } }, activeNode.item.galaxy)
              : h('span', { style: { fontSize: 11, color: '#c4b5fd' } }, '派生星环'),
          ),
          h('div', { style: { color: 'var(--fsm-ink)', lineHeight: 1.45 } }, activeNode.item.label),
          relatedEdges.length > 0
            ? h('div', { style: { marginTop: 4, fontSize: 11, color: '#7dd3fc' } }, `✦ 已点亮 ${relatedEdges.length} 条星座关联连线`)
            : null,
        )
        : null,
      h('svg', {
        viewBox: `${vbX.toFixed(1)} ${vbY.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}`,
        style: { width: '100%', height: 'clamp(380px, 56vh, 620px)', display: 'block' },
        role: 'img',
        'aria-label': '金融命题宇宙交互式全景星座星图',
      },
      h('defs', null,
        h('radialGradient', { id: 'fsm-nebula' },
          h('stop', { offset: '0%', stopColor: '#38bdf8', stopOpacity: 0.16 }),
          h('stop', { offset: '100%', stopColor: '#38bdf8', stopOpacity: 0 }),
        ),
        h('filter', { id: 'fsm-glow', x: '-60%', y: '-60%', width: '220%', height: '220%' },
          h('feGaussianBlur', { stdDeviation: '2.6', result: 'blur' }),
          h('feMerge', null,
            h('feMergeNode', { in: 'blur' }),
            h('feMergeNode', { in: 'SourceGraphic' }),
          ),
        ),
      ),
      // 宏观宇宙轨道环
      h('ellipse', { cx: 580, cy: 330, rx: 205, ry: 135, fill: 'none', stroke: 'rgba(148,163,184,0.1)', strokeDasharray: '4 6' }),
      h('ellipse', { cx: 580, cy: 330, rx: 420, ry: 240, fill: 'none', stroke: 'rgba(148,163,184,0.1)', strokeDasharray: '4 6' }),
      h('ellipse', { cx: 580, cy: 330, rx: 538, ry: 308, fill: 'none', stroke: 'rgba(167,139,250,0.14)', strokeDasharray: '2 8' }),
      // 星系光晕与轨道
      ...[...gLayout.values()].map(({ x, y, r, galaxy }) => {
        const isFocused = focusedGalaxy === galaxy.id
        return h('g', { key: galaxy.id },
          h('circle', { cx: x, cy: y, r: r * 1.35, fill: 'url(#fsm-nebula)', opacity: isFocused ? 1 : 0.55 }),
          h('ellipse', {
            cx: x, cy: y, rx: r * 0.94, ry: r * 0.64, fill: 'none',
            stroke: isFocused ? 'rgba(56,189,248,0.55)' : 'rgba(148,163,184,0.18)',
            strokeWidth: isFocused ? 1.4 : 0.9,
          }),
          h('ellipse', {
            cx: x, cy: y, rx: r * 0.52, ry: r * 0.36, fill: 'none',
            stroke: 'rgba(148,163,184,0.13)',
            strokeWidth: 0.7,
          }),
          h('text', {
            'data-galaxy-label': galaxy.id,
            x,
            y: y + r * 0.9 + 14,
            textAnchor: 'middle',
            fill: isFocused ? '#7dd3fc' : '#9fb2cc',
            fontSize: isFocused ? 12.5 : 11,
            fontWeight: isFocused ? 700 : 500,
            style: { cursor: 'pointer' },
            onClick: () => onFocusGalaxy(isFocused ? '' : galaxy.id),
          }, `${galaxy.id} ${galaxy.name}`),
        )
      }),
      // 实时星座连线
      ...relatedEdges.map(({ from, to, key }) => {
        const mx = (from.x + to.x) / 2
        const my = (from.y + to.y) / 2 - 26
        return h('path', {
          key,
          d: `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`,
          fill: 'none',
          stroke: 'rgba(125, 211, 252, 0.72)',
          strokeWidth: 1.5,
          strokeDasharray: '4 3',
        })
      }),
      // 全部命题星点
      ...[...coords.values()].map(({ x, y, item }) => {
        const matched = matchedIds.has(item.id)
        const isSelected = selectedId === item.id
        const isHovered = hoveredId === item.id
        const meta = STATUS_META[item.status] || STATUS_META.unclaimed
        const isDerived = item.kind === 'derived'
        const baseR = isSelected ? 6.2 : isHovered ? 5.6 : (item.status === 'carded' || item.status === 'feedback' ? 4.4 : item.status === 'developing' ? 4.1 : 3.2)
        const opacity = matched ? 1 : 0.16

        return h('g', {
          key: item.id,
          'data-star-node': item.id,
          className: 'fsm-star-btn',
          tabIndex: matched ? 0 : -1,
          role: 'button',
          'aria-label': `${item.id} ${item.label}（${meta.label}）`,
          opacity,
          onMouseEnter: () => setHoveredId(item.id),
          onMouseLeave: () => setHoveredId((prev) => (prev === item.id ? null : prev)),
          onFocus: () => setHoveredId(item.id),
          onClick: (e) => onSelectProp(item.id, e.currentTarget),
          onKeyDown: (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onSelectProp(item.id, e.currentTarget)
            }
          },
        },
        isSelected || isHovered
          ? h('circle', { cx: x, cy: y, r: baseR + 4.8, fill: 'none', stroke: '#7dd3fc', strokeWidth: 1.4, opacity: 0.9 })
          : null,
        item.status === 'feedback'
          ? h('circle', { cx: x, cy: y, r: baseR + 2.6, fill: 'none', stroke: meta.color, strokeWidth: 1, opacity: 0.75 })
          : null,
        isDerived
          ? h('polygon', {
            points: `${x},${y - baseR - 1} ${x + baseR + 1},${y} ${x},${y + baseR + 1} ${x - baseR - 1},${y}`,
            fill: meta.color,
            filter: item.status !== 'unclaimed' ? 'url(#fsm-glow)' : undefined,
          })
          : h('circle', {
            cx: x, cy: y, r: baseR,
            fill: meta.color,
            className: item.status === 'developing' ? 'fsm-star-pulse' : undefined,
            filter: item.status !== 'unclaimed' ? 'url(#fsm-glow)' : undefined,
          }),
        )
      }),
      ),
      h('div', { className: 'fsm-canvas-legend' },
        ...STATUS_ORDER.map((s) => h('span', { key: s, style: { display: 'inline-flex', alignItems: 'center', gap: 4 } },
          h('span', { style: { color: STATUS_META[s].color } }, STATUS_META[s].icon),
          STATUS_META[s].label)),
        h('span', { style: { color: '#c4b5fd' } }, '◆ 外环为派生命题 · 拖拽平移 / 滚轮缩放 / 点击星系聚焦'),
      ))
    }

    // ──────────────────────── 3B. 14 星系轨道卡矩阵 ────────────────────────

    function GalaxyCardGrid({ galaxies, originalItems, matchedIds, selectedId, onSelectProp, onOpenGalaxyList }) {
      const byGalaxy = React.useMemo(() => {
        const m = new Map((galaxies || []).map((g) => [g.id, []]))
        for (const item of originalItems || []) {
          if (item.galaxy && m.has(item.galaxy)) m.get(item.galaxy).push(item)
        }
        for (const list of m.values()) list.sort((a, b) => a.id.localeCompare(b.id))
        return m
      }, [galaxies, originalItems])

      return h('div', { className: 'fsm-galaxy-grid', 'data-starmap': 'galaxy-cards' },
        ...(galaxies || []).map((g) => {
          const list = byGalaxy.get(g.id) || []
          const matchedCount = list.filter((item) => matchedIds.has(item.id)).length
          const hasSelected = list.some((item) => item.id === selectedId)
          return h('article', {
            key: g.id,
            className: 'fsm-galaxy-card',
            'data-galaxy': g.id,
            'data-active': hasSelected ? 'true' : 'false',
          },
          h('svg', { viewBox: '0 0 180 96', style: { width: '100%', height: 92, display: 'block' } },
            h('ellipse', { cx: 90, cy: 48, rx: 64, ry: 34, fill: 'none', stroke: 'rgba(148,163,184,0.18)', strokeWidth: 0.9, transform: 'rotate(-14 90 48)' }),
            h('ellipse', { cx: 90, cy: 48, rx: 38, ry: 20, fill: 'none', stroke: 'rgba(148,163,184,0.14)', strokeWidth: 0.8, transform: 'rotate(16 90 48)' }),
            ...list.map((item, i) => {
              const ring = i % 2 === 0 ? 0.56 : 0.95
              const angle = (i / Math.max(1, list.length)) * Math.PI * 2 - 0.5
              const x = 90 + Math.cos(angle) * 62 * ring
              const y = 48 + Math.sin(angle) * 32 * ring
              const isMatched = matchedIds.has(item.id)
              const isSel = item.id === selectedId
              const m = STATUS_META[item.status] || STATUS_META.unclaimed
              return h('g', {
                key: item.id,
                className: 'fsm-star-btn',
                tabIndex: isMatched ? 0 : -1,
                role: 'button',
                'aria-label': `${item.id} ${item.label}（${m.label}）`,
                opacity: isMatched ? 1 : 0.16,
                onClick: (e) => onSelectProp(item.id, e.currentTarget),
                onKeyDown: (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onSelectProp(item.id, e.currentTarget)
                  }
                },
              },
              isSel ? h('circle', { cx: x, cy: y, r: 7.5, fill: 'none', stroke: '#7dd3fc', strokeWidth: 1.5 }) : null,
              h('circle', {
                cx: x, cy: y,
                r: isSel ? 4.6 : (item.status === 'carded' || item.status === 'feedback' ? 4 : 3.1),
                fill: m.color,
              }),
              h('title', null, `${item.id} · ${m.label} · ${item.label}`),
              )
            }),
          ),
          h('div', { className: 'fsm-galaxy-head' },
            h('button', {
              type: 'button',
              className: 'fsm-galaxy-title',
              onClick: () => onOpenGalaxyList(g.id),
            }, `${g.id} ${g.name}`),
            h('span', { style: { fontSize: 11.5, color: matchedCount ? 'var(--fsm-accent)' : 'var(--fsm-muted)', fontVariantNumeric: 'tabular-nums' } },
              `${matchedCount}/${list.length}`),
          ),
          h('div', { style: { fontSize: 11, color: 'var(--fsm-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: g.question },
            g.question),
          )
        }),
      )
    }

    // ──────────────────────── 4. 列表与派生视图 ────────────────────────

    function PropositionTable({
      items, total, page, pageSize, selectedId, queueIds, onSelectProp, onToggleQueue, onPage, onClearFilters, isDerived,
    }) {
      const totalPages = Math.max(1, Math.ceil(total / pageSize))
      if (!items.length) {
        return h('div', { className: 'fsm-card', style: { padding: '32px 20px', textAlign: 'center', display: 'grid', gap: 10, justifyItems: 'center' } },
          h('div', { style: { fontSize: 14, color: 'var(--fsm-sub)' } }, '当前筛选条件下暂无匹配命题'),
          h('button', { type: 'button', className: 'fsm-btn fsm-btn-primary', onClick: onClearFilters }, '清空筛选'),
        )
      }

      return h('div', { className: 'fsm-card', 'data-starmap': isDerived ? 'derived-list' : 'proposition-list', style: { overflow: 'hidden' } },
        ...items.map((item) => {
          const inQ = queueIds.has(item.id)
          return h('div', {
            key: item.id,
            className: 'fsm-list-row',
            'data-selected': selectedId === item.id ? 'true' : 'false',
            tabIndex: 0,
            role: 'button',
            onClick: (e) => onSelectProp(item.id, e.currentTarget),
            onKeyDown: (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onSelectProp(item.id, e.currentTarget)
              }
            },
          },
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 } },
            h('strong', { style: { color: '#7dd3fc', fontSize: 12.5 } }, item.id),
            h('span', { style: { fontSize: 11, color: 'var(--fsm-muted)' } },
              item.kind === 'derived' ? '派生命题' : (item.galaxy || '原始')),
          ),
          h('div', { style: { minWidth: 0, display: 'grid', gap: 4 } },
            h('div', { style: { color: 'var(--fsm-ink)', wordBreak: 'break-word' } }, item.label),
            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
              item.track ? h('span', { className: 'fsm-pill', style: { background: 'rgba(148,163,184,0.12)', color: 'var(--fsm-sub)', fontSize: 11 } }, item.track) : null,
              item.card ? h('span', { className: 'fsm-pill', style: { background: 'rgba(52,211,153,0.12)', color: '#34d399', fontSize: 11 } }, `卡 ${item.card}`) : null,
              item.experimentCount > 0 ? h('span', { className: 'fsm-pill', style: { background: 'rgba(56,189,248,0.12)', color: '#7dd3fc', fontSize: 11 } }, `实验 ×${item.experimentCount}`) : null,
              isDerived && (item.related || []).length > 0
                ? h('span', { style: { fontSize: 11, color: 'var(--fsm-sub)' } }, `关联：${item.related.slice(0, 4).join('、')}`)
                : null,
            ),
          ),
          h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
            h(StatusPill, { status: item.status, small: true }),
            h('button', {
              type: 'button',
              className: 'fsm-btn',
              style: { padding: '3px 8px', fontSize: 11 },
              onClick: (e) => { e.stopPropagation(); onToggleQueue(item.id, inQ) },
            }, inQ ? '✓ 已入队' : '＋ 队列'),
          ))
        }),
        h('div', {
          style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', fontSize: 12, color: 'var(--fsm-sub)', flexWrap: 'wrap', gap: 8 },
        },
        h('span', null, `第 ${page} / ${totalPages} 页 · 共 ${total} 条`),
        h('div', { style: { display: 'flex', gap: 6 } },
          h('button', { type: 'button', className: 'fsm-btn', disabled: page <= 1, onClick: () => onPage(page - 1) }, '上一页'),
          h('button', { type: 'button', className: 'fsm-btn', disabled: page >= totalPages, onClick: () => onPage(page + 1) }, '下一页'),
        )),
      )
    }

    // ──────────────────────── 5. 路线 / 闸门 / 实验 / 研究轴索引 ────────────────────────

    function ResearchIndex({
      boot, onOpenStage, onSelectProp, fetchJson,
    }) {
      const [subTab, setSubTab] = React.useState('tracks')
      const [activeGate, setActiveGate] = React.useState(null)
      const [expQuery, setExpQuery] = React.useState('')
      const [activeExp, setActiveExp] = React.useState(null)
      const [lookupErr, setLookupErr] = React.useState('')

      const openGate = async (id) => {
        setLookupErr('')
        const res = await fetchJson(`gate?id=${encodeURIComponent(id)}`)
        if (res?.ok) setActiveGate(res.data.gate)
        else setLookupErr(res?.error?.message || '闸门读取失败')
      }

      const openExp = async (id) => {
        setLookupErr('')
        const clean = String(id || '').trim()
        if (!clean) return
        const res = await fetchJson(`experiment?id=${encodeURIComponent(clean)}`)
        if (res?.ok) setActiveExp(res.data)
        else setLookupErr(res?.error?.message || `实验 ${clean} 未登记`)
      }

      const filteredExps = React.useMemo(() => {
        const list = boot?.experiments || []
        const q = expQuery.normalize('NFKC').trim().toLowerCase()
        if (!q) return list
        return list.filter((e) => [e.id, e.title, e.proposition, e.verdict, e.track].join(' ').toLowerCase().includes(q))
      }, [boot, expQuery])

      return h('div', { className: 'fsm-index-grid', 'data-starmap': 'research-index' },
        h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          ...[
            { id: 'tracks', label: `4 条推进路线` },
            { id: 'gates', label: `12 道分岔闸门` },
            { id: 'experiments', label: `${boot?.counts?.experiments ?? 38} 项实验档案` },
            { id: 'axes', label: `${boot?.counts?.axes ?? 14} 条研究轴` },
          ].map((item) => h('button', {
            key: item.id,
            type: 'button',
            className: 'fsm-chip',
            'data-active': subTab === item.id ? 'true' : 'false',
            onClick: () => { setSubTab(item.id); setLookupErr('') },
          }, item.label)),
        ),
        lookupErr ? h('div', { className: 'fsm-banner-err', style: { padding: '8px 12px' } }, lookupErr) : null,

        subTab === 'tracks'
          ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 } },
            ...(boot?.tracks || []).map((t) => h('section', { key: t.id, className: 'fsm-card', style: { padding: 14, display: 'grid', gap: 8 } },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
                h('strong', { style: { color: '#7dd3fc', fontSize: 14 } }, `${t.id} · ${t.name}`),
                h('span', { className: 'fsm-pill', style: { background: 'rgba(148,163,184,0.12)', color: 'var(--fsm-sub)' } }, t.horizon),
              ),
              h('div', { style: { fontSize: 12, color: 'var(--fsm-ink)' } }, t.question),
              h('div', { style: { fontSize: 11.5, color: 'var(--fsm-sub)' } }, `里程碑：${t.milestones}`),
              h('div', { style: { display: 'grid', gap: 5 } },
                ...(t.stages || []).map((st, idx) => h('button', {
                  key: idx,
                  type: 'button',
                  className: 'fsm-stage-btn',
                  onClick: () => onOpenStage(t.id, idx + 1),
                },
                h('span', null, `阶段 ${idx + 1} · ${st.galaxy}（${st.start}–${st.end}）`),
                h('span', { style: { color: 'var(--fsm-accent)', fontSize: 11 } }, `查看范围 →`),
                )),
              ),
            )),
          )
          : null,

        subTab === 'gates'
          ? h('div', { style: { display: 'grid', gap: 12 } },
            h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 8 } },
              ...(boot?.gates || []).map((g) => h('button', {
                key: g.id,
                type: 'button',
                className: 'fsm-card',
                style: {
                  padding: '10px 12px', textAlign: 'left', cursor: 'pointer', color: 'var(--fsm-ink)',
                  borderColor: activeGate?.id === g.id ? 'var(--fsm-accent)' : 'var(--fsm-border)',
                  display: 'grid', gap: 4, fontFamily: 'inherit',
                },
                onClick: () => openGate(g.id),
              },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                h('strong', { style: { color: '#7dd3fc' } }, g.id),
                h('span', { className: 'fsm-pill', style: { background: g.decision ? 'rgba(245,158,11,0.16)' : 'rgba(148,163,184,0.12)', color: g.decision ? '#f59e0b' : 'var(--fsm-sub)', fontSize: 11 } },
                  g.decision?.status || '待比较'),
              ),
              h('div', { style: { fontSize: 12, color: 'var(--fsm-sub)', lineHeight: 1.45 } }, g.question),
              )),
            ),
            activeGate
              ? h('section', { className: 'fsm-card', style: { padding: 14, display: 'grid', gap: 10 }, 'data-starmap': 'gate-detail' },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
                  h('strong', { style: { fontSize: 14, color: '#7dd3fc' } }, `${activeGate.id} · ${activeGate.question}`),
                  h('span', { style: { fontSize: 11.5, color: 'var(--fsm-sub)' } }, `原文第 ${activeGate.sourceLine} 行`),
                ),
                activeGate.decision
                  ? h('div', { style: { padding: '7px 10px', borderRadius: 8, background: 'rgba(245,158,11,0.12)', color: '#fbbf24', fontSize: 12 } },
                    `${activeGate.decision.status}：${activeGate.decision.note}`)
                  : null,
                h('div', { style: { display: 'grid', gap: 8 } },
                  ...(activeGate.branches || []).map((b) => h('div', {
                    key: b.id,
                    style: { padding: '8px 10px', borderRadius: 8, background: 'rgba(7,11,20,0.6)', border: '1px solid var(--fsm-border)', display: 'grid', gap: 4 },
                  },
                  h('div', { style: { fontWeight: 600, color: 'var(--fsm-ink)' } }, `${b.id} · ${b.label}`),
                  h('div', { style: { fontSize: 12, color: 'var(--fsm-sub)' } }, b.scope),
                  h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                    ...(b.links || []).map((lk, i) => lk.type === 'proposition'
                      ? h('button', { key: i, type: 'button', className: 'fsm-btn', style: { padding: '2px 8px', fontSize: 11 }, onClick: () => onSelectProp(lk.id) }, lk.label || lk.id)
                      : h('span', { key: i, className: 'fsm-pill', style: { background: 'rgba(148,163,184,0.12)', color: 'var(--fsm-sub)' } }, lk.label || lk.id)),
                  ))),
                ),
              )
              : null,
          )
          : null,

        subTab === 'experiments'
          ? h('div', { style: { display: 'grid', gap: 10 } },
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
              h('input', {
                type: 'search',
                className: 'fsm-input fsm-search',
                value: expQuery,
                placeholder: '按主实验或子实验编号查询（如 E24、E23-H）…',
                onChange: (e) => setExpQuery(e.target.value),
                onKeyDown: (e) => { if (e.key === 'Enter' && expQuery.trim()) openExp(expQuery.trim()) },
              }),
              h('button', { type: 'button', className: 'fsm-btn fsm-btn-primary', onClick: () => openExp(expQuery) }, '按编号精确查'),
            ),
            activeExp
              ? h('section', { className: 'fsm-card', style: { padding: 14, display: 'grid', gap: 8 }, 'data-starmap': 'experiment-detail' },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 } },
                  h('strong', { style: { color: '#34d399', fontSize: 14 } },
                    activeExp.branch ? `${activeExp.branch.id}（隶属 ${activeExp.experiment.id}）` : `${activeExp.experiment.id} · ${activeExp.experiment.title}`),
                  h('button', { type: 'button', className: 'fsm-btn', onClick: () => onSelectProp(activeExp.branch ? activeExp.branch.proposition : activeExp.experiment.proposition) },
                    `查看命题 ${activeExp.branch ? activeExp.branch.proposition : activeExp.experiment.proposition}`),
                ),
                activeExp.branch
                  ? h('div', { style: { display: 'grid', gap: 5, fontSize: 12.5 } },
                    h('div', null, `判断：${activeExp.branch.judgment}`),
                    h('div', { style: { color: 'var(--fsm-sub)' } }, `判据：${activeExp.branch.outcome}`),
                    h('div', { style: { color: '#7dd3fc' } }, `覆盖：${activeExp.branch.coverage}`),
                  )
                  : h('div', { style: { display: 'grid', gap: 5, fontSize: 12.5 } },
                    h('div', { style: { color: '#7dd3fc' } }, `结论：${activeExp.experiment.verdict}`),
                    h('div', null, `观察：${activeExp.experiment.interpretation}`),
                    h('div', { style: { color: 'var(--fsm-sub)' } }, `适用范围：${activeExp.experiment.scope}`),
                    (activeExp.experiment.branches || []).length > 0
                      ? h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 } },
                        ...activeExp.experiment.branches.map((b) => h('button', {
                          key: b.id, type: 'button', className: 'fsm-btn', style: { padding: '2px 8px', fontSize: 11 },
                          onClick: () => openExp(b.id),
                        }, `${b.id} · ${b.proposition}`)))
                      : null,
                  ),
              )
              : null,
            h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 8 } },
              ...filteredExps.map((e) => h('button', {
                key: e.id,
                type: 'button',
                className: 'fsm-card',
                style: {
                  padding: '9px 11px', textAlign: 'left', cursor: 'pointer', color: 'var(--fsm-ink)',
                  display: 'grid', gap: 3, fontFamily: 'inherit',
                },
                onClick: () => openExp(e.id),
              },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                h('strong', { style: { color: '#34d399' } }, `${e.id} · ${e.proposition}`),
                h('span', { style: { fontSize: 11, color: 'var(--fsm-sub)' } }, e.track),
              ),
              h('div', { style: { fontSize: 12 } }, e.title),
              h('div', { style: { fontSize: 11, color: 'var(--fsm-sub)' } }, e.verdict),
              )),
            ),
          )
          : null,

        subTab === 'axes'
          ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 } },
            ...(boot?.axes || []).map((ax) => h('section', {
              key: ax.id,
              className: 'fsm-card',
              style: {
                padding: 12, display: 'grid', gap: 5,
                borderColor: ax.id === 'N' ? 'rgba(167, 139, 250, 0.55)' : 'var(--fsm-border)',
              },
            },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
              h('strong', { style: { color: ax.id === 'N' ? '#c4b5fd' : '#7dd3fc' } }, `轴 ${ax.id} · ${ax.name}`),
              ax.addedIn ? h('span', { className: 'fsm-pill', style: { background: 'rgba(167,139,250,0.18)', color: '#c4b5fd', fontSize: 10.5 } }, ax.addedIn) : null,
            ),
            h('div', { style: { fontSize: 12, color: 'var(--fsm-sub)' } }, ax.detail || ax.domain || ''),
            )),
          )
          : null,
      )
    }

    // ──────────────────────── 6. 命题详情抽屉（含五态流转表单） ────────────────────────

    function PropositionDrawer({
      detail, loading, permissions, onClose, onSelectProp, onToggleQueue, onExportSingle,
      onTransition, headingRef, submitting, formDraft, setFormDraft, formError,
    }) {
      React.useEffect(() => {
        const onKey = (e) => {
          if (e.key === 'Escape' && detail) onClose()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [detail, onClose])

      if (loading && !detail) {
        return h('aside', { className: 'fsm-card fsm-drawer', 'data-starmap': 'proposition-drawer' },
          h('div', { style: { color: 'var(--fsm-sub)' } }, '正在读取命题详情…'))
      }
      if (!detail) {
        return h('aside', { className: 'fsm-card fsm-drawer', 'data-starmap': 'proposition-drawer' },
          h('div', { style: { fontSize: 14, fontWeight: 600, color: '#7dd3fc' } }, '✦ 命题检视抽屉'),
          h('div', { style: { color: 'var(--fsm-sub)', fontSize: 12.5 } },
            '在左侧星图画布、星系卡或列表中点击任意命题星点，即可查看待检验判断、最小实验、关联星座连线，并进行五态推进或加入研究队列。'))
      }

      const p = detail.proposition
      const st = detail.state
      const legalTargets = ALLOWED_TRANSITIONS[st.status] || []
      const targetTo = legalTargets.includes(formDraft.to) ? formDraft.to : (legalTargets[0] || '')
      const needsRefKind = targetTo === 'carded' ? 'card' : (targetTo === 'feedback' || targetTo === 'rejected' ? 'result' : null)

      const submit = (e) => {
        e.preventDefault()
        if (!targetTo) return
        const ref = needsRefKind ? { kind: needsRefKind, label: formDraft.refLabel.trim() } : undefined
        onTransition({ propositionId: p.id, to: targetTo, why: formDraft.why, ref })
      }

      return h('aside', {
        className: 'fsm-card fsm-drawer',
        role: 'region',
        'aria-label': `命题详情 ${p.id}`,
        'data-starmap': 'proposition-drawer',
      },
      h('div', { style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 } },
        h('div', { style: { display: 'grid', gap: 4 } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
            h('h3', {
              ref: headingRef,
              tabIndex: -1,
              style: { margin: 0, fontSize: 15, color: '#7dd3fc' },
            }, p.id),
            h(StatusPill, { status: st.status }),
            h('span', { className: 'fsm-pill', style: { background: 'rgba(148,163,184,0.14)', color: 'var(--fsm-sub)', fontSize: 11 } },
              p.kind === 'original' ? '原始命题' : '派生命题'),
          ),
          p.title ? h('div', { style: { fontSize: 14, fontWeight: 600, color: 'var(--fsm-ink)' } }, p.title) : null,
        ),
        h('button', { type: 'button', className: 'fsm-btn fsm-btn-ghost', 'aria-label': '关闭详情抽屉', onClick: onClose }, '✕'),
      ),
      // 快捷动作
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        h('button', {
          type: 'button',
          className: detail.inQueue ? 'fsm-btn' : 'fsm-btn fsm-btn-primary',
          disabled: !permissions?.writeQueue || submitting,
          onClick: () => onToggleQueue(p.id, detail.inQueue),
        }, detail.inQueue ? '✓ 已在队列（移出）' : '＋ 加入研究队列'),
        h('button', {
          type: 'button',
          className: 'fsm-btn',
          onClick: () => onExportSingle(p.id),
        }, '📋 导出 DSH 摘要'),
      ),
      // 基础字段
      h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--fsm-sub)' } },
        h('span', null, `星系：${p.galaxy || '派生'}`),
        h('span', null, `路线：${p.track || '未登记'}`),
        h('span', null, `目录卡号：${p.card || '未登记'}`),
        st.ref ? h('span', { style: { color: '#34d399' } }, `状态引用：${st.ref.kind}=${st.ref.label}`) : null,
        p.sourceLine ? h('span', null, `原文第 ${p.sourceLine} 行`) : null,
      ),
      h('div', { className: 'fsm-drawer-field' },
        h('div', { className: 'fsm-drawer-label' }, '待检验判断'),
        h('div', null, p.judgment),
      ),
      p.impact ? h('div', { className: 'fsm-drawer-field' },
        h('div', { className: 'fsm-drawer-label' }, '若成立会改变什么'),
        h('div', { style: { color: '#cbd5e1' } }, p.impact),
      ) : null,
      p.experiment ? h('div', { className: 'fsm-drawer-field' },
        h('div', { className: 'fsm-drawer-label' }, '最小可检验实验'),
        h('div', { style: { color: '#cbd5e1' } }, p.experiment),
      ) : null,
      (p.related || []).length > 0
        ? h('div', { className: 'fsm-drawer-field' },
          h('div', { className: 'fsm-drawer-label' }, `关联命题（${p.related.length}）`),
          h('div', { style: { display: 'flex', gap: 5, flexWrap: 'wrap' } },
            ...p.related.map((rid) => h('button', {
              key: rid, type: 'button', className: 'fsm-btn', style: { padding: '2px 8px', fontSize: 11 },
              onClick: () => onSelectProp(rid),
            }, rid))),
        )
        : null,
      (detail.gateIds || []).length > 0
        ? h('div', { className: 'fsm-drawer-field' },
          h('div', { className: 'fsm-drawer-label' }, '关联闸门'),
          h('div', { style: { display: 'flex', gap: 5, flexWrap: 'wrap' } },
            ...detail.gateIds.map((gid) => h('span', { key: gid, className: 'fsm-pill', style: { background: 'rgba(245,158,11,0.14)', color: '#fbbf24' } }, gid))),
        )
        : null,
      (detail.experimentIds || []).length > 0
        ? h('div', { className: 'fsm-drawer-field' },
          h('div', { className: 'fsm-drawer-label' }, '关联实验'),
          h('div', { style: { display: 'flex', gap: 5, flexWrap: 'wrap' } },
            ...detail.experimentIds.map((eid) => h('span', { key: eid, className: 'fsm-pill', style: { background: 'rgba(52,211,153,0.14)', color: '#34d399' } }, eid))),
        )
        : null,
      // 审计尾记录
      h('div', {
        style: { padding: '8px 10px', borderRadius: 8, background: 'rgba(7,11,20,0.65)', border: '1px solid var(--fsm-border)', fontSize: 11.5, color: 'var(--fsm-sub)' },
      }, st.lastChange
        ? `最近变更：${st.lastChange.who} · ${fmtTime(st.lastChange.when)} · 理由：${st.lastChange.why}`
        : '状态来源：来自目录基线（尚无宿主状态变更记录）'),
      // 五态推进表单
      h('form', {
        onSubmit: submit,
        style: { display: 'grid', gap: 8, paddingTop: 8, borderTop: '1px solid var(--fsm-border)' },
        'data-starmap': 'state-form',
      },
      h('div', { className: 'fsm-drawer-label' }, '推进五态（带宿主审计落盘）'),
      !permissions?.writeStatus
        ? h('div', { style: { fontSize: 11.5, color: 'var(--fsm-muted)' } }, '只读身份：当前无状态编辑权限，可浏览与复制摘要。')
        : legalTargets.length === 0
          ? h('div', { style: { fontSize: 11.5, color: 'var(--fsm-muted)' } }, '当前状态无后续合法流转边。')
          : h(React.Fragment, null,
            h('select', {
              className: 'fsm-select',
              value: targetTo,
              disabled: submitting,
              'aria-label': '目标状态',
              onChange: (e) => setFormDraft((d) => ({ ...d, to: e.target.value })),
            }, ...legalTargets.map((t) => h('option', { key: t, value: t }, `转往：${STATUS_META[t].label} (${t})`))),
            needsRefKind
              ? h('input', {
                type: 'text',
                className: 'fsm-input',
                maxLength: 120,
                disabled: submitting,
                value: formDraft.refLabel,
                placeholder: needsRefKind === 'card' ? '必填：任务卡编号（如 C-031）' : '必填：实验或复核结果标识（如 E39 / 复核结论）',
                onChange: (e) => setFormDraft((d) => ({ ...d, refLabel: e.target.value })),
              })
              : null,
            h('textarea', {
              className: 'fsm-textarea',
              rows: 2,
              maxLength: 500,
              disabled: submitting,
              value: formDraft.why,
              placeholder: '必填：变更理由（1–500 字符，将写入审计账本）',
              onChange: (e) => setFormDraft((d) => ({ ...d, why: e.target.value })),
            }),
            formError ? h('div', { style: { fontSize: 11.5, color: '#f87171' } }, formError) : null,
            h('button', {
              type: 'submit',
              className: 'fsm-btn fsm-btn-primary',
              disabled: submitting || !formDraft.why.trim() || (needsRefKind && !formDraft.refLabel.trim()),
            }, submitting ? '提交中…' : '确认推进并落盘审计'),
          ),
      ))
    }

    // ──────────────────────── 7. 研究队列侧栏 ────────────────────────

    function QueueRail({ queue, permissions, submitting, onSelectProp, onMove, onRemove, onExportAll }) {
      const [collapsed, setCollapsed] = React.useState(false)
      return h('section', { className: 'fsm-card fsm-queue', 'data-starmap': 'queue-rail' },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
          h('button', {
            type: 'button',
            style: { background: 'none', border: 'none', color: 'var(--fsm-ink)', fontWeight: 600, fontSize: 13.5, cursor: 'pointer', padding: 0, fontFamily: 'inherit' },
            onClick: () => setCollapsed((v) => !v),
          }, `${collapsed ? '▸' : '▾'} 我的研究队列（${queue.length}）`),
          h('button', {
            type: 'button',
            className: 'fsm-btn fsm-btn-primary',
            style: { padding: '4px 9px', fontSize: 11.5 },
            disabled: queue.length === 0,
            onClick: onExportAll,
          }, '导出整队摘要'),
        ),
        !collapsed
          ? (queue.length === 0
            ? h('div', { style: { fontSize: 12, color: 'var(--fsm-muted)' } },
              '队列为空。在命题详情抽屉或列表点击「＋ 加入队列」，队列由宿主按身份持久化保存并记录审计。')
            : h('div', { style: { display: 'grid', gap: 6 } },
              ...queue.map((entry, idx) => h('div', { key: entry.propositionId, className: 'fsm-queue-item' },
                h('button', {
                  type: 'button',
                  style: { background: 'none', border: 'none', color: '#7dd3fc', fontWeight: 600, fontSize: 12, cursor: 'pointer', textAlign: 'left', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'inherit' },
                  title: `${entry.propositionId} · ${entry.proposition?.label || ''}`,
                  onClick: () => onSelectProp(entry.propositionId),
                }, `${idx + 1}. ${entry.propositionId} ${entry.proposition?.label || ''}`),
                h('button', {
                  type: 'button', className: 'fsm-btn', style: { padding: '2px 6px', fontSize: 11 },
                  disabled: idx === 0 || !permissions?.writeQueue || submitting,
                  'aria-label': `上移 ${entry.propositionId}`,
                  onClick: () => onMove(idx, -1),
                }, '↑'),
                h('button', {
                  type: 'button', className: 'fsm-btn', style: { padding: '2px 6px', fontSize: 11 },
                  disabled: idx === queue.length - 1 || !permissions?.writeQueue || submitting,
                  'aria-label': `下移 ${entry.propositionId}`,
                  onClick: () => onMove(idx, 1),
                }, '↓'),
                h('button', {
                  type: 'button', className: 'fsm-btn', style: { padding: '2px 6px', fontSize: 11 },
                  disabled: !permissions?.writeQueue || submitting,
                  'aria-label': `移除 ${entry.propositionId}`,
                  onClick: () => onRemove(entry.propositionId),
                }, '✕'),
              )),
            ))
          : null,
      )
    }

    // ──────────────────────── 8. 主页面装配 ────────────────────────

    // ═══════════════════════ 分析星图（v2.0）视图组件 ═══════════════════════

    /** 双宇宙模式切换器（面板顶栏常驻，偏好写入 UI_PREF_KEY 白名单字段）。 */
    function UniverseSwitch({ universe, onChange }) {
      const current = UNIVERSE_MODES.find((m) => m.id === universe) || UNIVERSE_MODES[0]
      return h('div', { className: 'fsm-card fsm-universe-switch', 'data-starmap': 'universe-switch' },
        h('div', { className: 'fsm-universe-tabs', role: 'tablist', 'aria-label': '星图宇宙模式切换' },
          ...UNIVERSE_MODES.map((m) => h('button', {
            key: m.id,
            type: 'button',
            role: 'tab',
            className: 'fsm-universe-tab',
            'data-universe': m.id,
            'data-active': universe === m.id ? 'true' : 'false',
            'aria-selected': universe === m.id ? 'true' : 'false',
            tabIndex: universe === m.id ? 0 : -1,
            onClick: () => onChange(m.id),
          }, m.label)),
        ),
        h('span', { className: 'fsm-universe-hint' }, current.hint),
      )
    }

    /**
     * 确定性同心双环布局：内环 5 大主星系（常亮骨架）、外环 6 大专业分星系（按需挂载）；
     * 每个星系内部按 T1/T2/T3 三层同心环排布星点。纯函数，可单测、零 NaN。
     */
    function computeAnalysisLayout(topology) {
      const primary = Array.isArray(topology?.primaryGalaxies) ? topology.primaryGalaxies : []
      const subs = Array.isArray(topology?.subGalaxies) ? topology.subGalaxies : []
      const stars = Array.isArray(topology?.stars) ? topology.stars : []
      const constellations = Array.isArray(topology?.constellations) ? topology.constellations : []

      const constById = new Map(constellations.map((c) => [c.id, c]))
      const galaxyNodes = new Map()

      const place = (list, radius, clusterRadius, ring, phase) => {
        list.forEach((g, idx) => {
          const angle = -Math.PI / 2 + ((phase + idx) / Math.max(1, list.length)) * Math.PI * 2
          galaxyNodes.set(g.id, {
            id: g.id,
            name: g.name,
            shortName: g.shortName || g.name,
            color: g.color || '#38bdf8',
            role: g.role || '',
            kind: g.kind || ring,
            ring,
            angle,
            clusterRadius,
            x: Number((ANALYSIS_CANVAS.cx + Math.cos(angle) * radius).toFixed(2)),
            y: Number((ANALYSIS_CANVAS.cy + Math.sin(angle) * radius).toFixed(2)),
            tiers: new Set(),
            starCount: 0,
          })
        })
      }

      place(primary, 138, 42, 'inner', 0)
      place(subs, 250, 34, 'outer', 0.5)

      for (const c of constellations) {
        const node = galaxyNodes.get(c.galaxyId)
        if (node) node.tiers.add(c.tier)
      }

      const starNodes = new Map()
      const byGalaxy = new Map()
      for (const s of stars) {
        if (!galaxyNodes.has(s.galaxyId)) continue
        if (!byGalaxy.has(s.galaxyId)) byGalaxy.set(s.galaxyId, [])
        byGalaxy.get(s.galaxyId).push(s)
      }

      for (const [gid, list] of byGalaxy.entries()) {
        const node = galaxyNodes.get(gid)
        node.starCount = list.length
        const tiers = { 1: [], 2: [], 3: [] }
        for (const s of list) {
          const tier = constById.get(s.constellationId)?.tier || 2
          tiers[tier].push(s)
        }
        for (const tier of [1, 2, 3]) {
          const group = tiers[tier]
          const r = node.clusterRadius * TIER_RADIUS_RATIO[tier - 1]
          group.forEach((s, idx) => {
            const angle = -Math.PI / 2 + (idx / Math.max(1, group.length)) * Math.PI * 2 + (tier - 1) * 0.4
            starNodes.set(s.id, {
              id: s.id,
              name: s.name,
              galaxyId: gid,
              galaxyName: node.shortName,
              constellationId: s.constellationId,
              constellationName: constById.get(s.constellationId)?.name || '',
              tier,
              aspect: s.aspect || '',
              bindings: s.bindings || {},
              outputs: s.outputs || [],
              falsificationRule: s.falsificationRule || '',
              epistemicPolicy: s.epistemicPolicy || '',
              linkedPropositions: s.linkedPropositions || [],
              axes: s.axes || [],
              color: node.color,
              x: Number((node.x + Math.cos(angle) * r).toFixed(2)),
              y: Number((node.y + Math.sin(angle) * r).toFixed(2)),
            })
          })
        }
      }

      return { galaxyNodes, starNodes, constById }
    }

    /** 把拓扑 + 点亮结果合成可渲染场景：星点坐标、按类型着色的有向边（确定性弯曲）、激活集合。 */
    function buildAnalysisScene(topology, activation) {
      const { galaxyNodes, starNodes, constById } = computeAnalysisLayout(topology)
      const links = Array.isArray(topology?.links) ? topology.links : []
      const activeStarSet = new Set((activation?.activeStars || []).map((s) => s.id))
      const activeGalaxySet = new Set((activation?.activatedGalaxies || []).map((g) => g.id))

      const edges = []
      for (const l of links) {
        const a = starNodes.get(l.from)
        const b = starNodes.get(l.to)
        if (!a || !b) continue
        const dx = b.x - a.x
        const dy = b.y - a.y
        const dist = Math.hypot(dx, dy) || 1
        const seed = [...String(l.id)].reduce((acc, ch) => acc + ch.charCodeAt(0), 0)
        const bend = (seed % 2 === 0 ? 1 : -1) * Math.min(64, dist * 0.16)
        const mx = (a.x + b.x) / 2 - (dy / dist) * bend
        const my = (a.y + b.y) / 2 + (dx / dist) * bend
        edges.push({
          id: l.id,
          from: l.from,
          to: l.to,
          type: l.type,
          weight: l.weight,
          trigger: l.trigger,
          signalKey: l.signalKey,
          channel: l.channel,
          description: l.description,
          d: `M ${a.x} ${a.y} Q ${mx.toFixed(2)} ${my.toFixed(2)} ${b.x} ${b.y}`,
        })
      }

      return { galaxyNodes, starNodes, constById, edges, activeStarSet, activeGalaxySet }
    }

    /** 取某颗星点的全部入边/出边与协作星点（用于详情卡与画布高亮）。 */
    function collectStarRelations(scene, starId) {
      const edges = []
      const collaborators = new Map()
      if (!starId || !scene?.starNodes.has(starId)) return { edges, collaborators: [] }
      for (const e of scene.edges) {
        const isOut = e.from === starId
        const isIn = e.to === starId
        if (!isOut && !isIn) continue
        edges.push(e)
        const otherId = isOut ? e.to : e.from
        if (!collaborators.has(otherId)) collaborators.set(otherId, { star: scene.starNodes.get(otherId), links: [] })
        collaborators.get(otherId).links.push({ id: e.id, type: e.type, direction: isOut ? 'out' : 'in' })
      }
      return { edges, collaborators: [...collaborators.values()].filter((c) => Boolean(c.star)) }
    }

    function TierPill({ tier }) {
      const meta = TIER_META[tier] || TIER_META[2]
      return h('span', { className: 'fsm-an-tier-pill', style: { color: meta.color } }, `${meta.label} ${meta.role}`)
    }

    /** 同心双环 SVG 拓扑星图：内环主星系常亮、外环分星系按需挂载、8 类有向边差异化渲染。 */
    function AnalysisCanvas({ topology, activation, focusId, onFocus }) {
      const [hoverId, setHoverId] = React.useState('')
      const scene = React.useMemo(() => buildAnalysisScene(topology, activation), [topology, activation])
      const activeId = hoverId || focusId || ''
      const activeStar = activeId ? scene.starNodes.get(activeId) : null

      const relatedEdgeIds = new Set()
      const relatedStarIds = new Set()
      if (activeId) {
        relatedStarIds.add(activeId)
        for (const e of scene.edges) {
          if (e.from === activeId || e.to === activeId) {
            relatedEdgeIds.add(e.id)
            relatedStarIds.add(e.from === activeId ? e.to : e.from)
          }
        }
      }

      const galaxies = [...scene.galaxyNodes.values()]
      const stars = [...scene.starNodes.values()]

      const renderEdge = (e) => {
        const v = LINK_VISUALS[e.type] || { label: e.type, color: '#94a3b8', width: 1.1, dash: '', shape: 'solid' }
        const focused = relatedEdgeIds.has(e.id)
        const activated = scene.activeStarSet.has(e.from) && scene.activeStarSet.has(e.to)
        const emphasis = activeId ? focused : activated
        // 聚焦某颗星时仍保留同心双环网络骨架：直接相关 0.95 / 已激活 0.26 / 其余 0.18（不再压到看不见）
        const opacity = activeId ? (focused ? 0.95 : (activated ? 0.26 : 0.18)) : (activated ? 0.55 : 0.16)
        const stroke = emphasis ? v.color : 'rgba(148, 163, 184, 0.62)'
        const width = emphasis ? v.width + (focused ? 0.9 : 0.3) : v.width
        return h('g', { key: e.id, 'data-link': e.id, 'data-link-type': e.type, 'data-link-signal': e.signalKey || '' },
          v.shape === 'double'
            ? h('path', { d: e.d, fill: 'none', stroke, strokeWidth: 0.8, strokeOpacity: opacity * 0.55, transform: 'translate(0,1.8)' })
            : null,
          h('path', {
            d: e.d,
            fill: 'none',
            stroke,
            strokeWidth: width,
            strokeOpacity: opacity,
            strokeDasharray: v.dash || undefined,
            strokeLinecap: 'round',
            markerEnd: emphasis ? `url(#fsm-an-arrow-${e.type})` : undefined,
          }),
        )
      }

      const renderGalaxyHalo = (g) => {
        const activeGalaxy = scene.activeGalaxySet.has(g.id)
        const dimmed = Boolean(activeId) && !activeGalaxy && g.ring === 'outer'
        return h('g', { key: `halo-${g.id}`, 'data-galaxy-halo': g.id, opacity: dimmed ? 0.62 : 1 },
          activeGalaxy
            ? h('circle', {
              className: 'fsm-an-halo', cx: g.x, cy: g.y, r: g.clusterRadius + 9,
              fill: 'none', stroke: g.color, strokeWidth: 1.3, strokeOpacity: 0.9,
            })
            : null,
          h('circle', {
            cx: g.x, cy: g.y, r: g.clusterRadius + 5,
            fill: g.color, fillOpacity: activeGalaxy ? 0.17 : 0.07,
            stroke: g.color, strokeOpacity: activeGalaxy ? 0.85 : 0.42,
            strokeWidth: activeGalaxy ? 1.8 : 1.1,
            strokeDasharray: activeGalaxy ? undefined : (g.ring === 'outer' ? '4 5' : undefined),
            'data-galaxy-active': activeGalaxy ? 'true' : 'false',
          }),
        )
      }

      const renderGalaxyDecor = (g) => {
        const dirX = Math.cos(g.angle)
        const dirY = Math.sin(g.angle)
        const labelX = Number((g.x + dirX * (g.clusterRadius + 15)).toFixed(2))
        const labelY = Number((g.y + dirY * (g.clusterRadius + 17)).toFixed(2))
        const anchor = Math.abs(dirY) > 0.94 ? 'middle' : (dirX > 0 ? 'start' : 'end')
        const tiers = [...g.tiers].sort((a, b) => a - b)
        const activeGalaxy = scene.activeGalaxySet.has(g.id)
        return h('g', { key: `decor-${g.id}`, 'data-galaxy-label': g.id },
          ...[1, 2, 3].map((tier) => (tiers.includes(tier)
            ? h('circle', {
              key: `tier-${g.id}-${tier}`,
              cx: g.x, cy: g.y, r: Number((g.clusterRadius * TIER_RADIUS_RATIO[tier - 1]).toFixed(2)),
              fill: 'none', stroke: TIER_META[tier].color, strokeOpacity: 0.3, strokeWidth: 0.8, strokeDasharray: '2 4',
            })
            : null)),
          h('text', {
            x: labelX, y: labelY, textAnchor: anchor, fontSize: 14,
            fontWeight: activeGalaxy ? 800 : 600,
            fill: activeGalaxy ? '#f8fafc' : '#94a3b8',
          }, `${g.id} ${g.shortName}`),
          h('text', {
            x: labelX, y: labelY + 16, textAnchor: anchor, fontSize: 10.5,
            fontWeight: 600,
            fill: g.color, fillOpacity: activeGalaxy ? 1 : 0.72,
          }, tiers.map((t) => TIER_META[t].label).join(' · ')),
        )
      }

      const renderStar = (s) => {
        const isFocus = activeId === s.id
        const isRelated = relatedStarIds.has(s.id)
        const activated = scene.activeStarSet.has(s.id)
        const dimmed = Boolean(activeId) && !isRelated
        const r = isFocus ? 5.6 : (activated ? 4.4 : 3.2)
        return h('g', {
          key: s.id,
          'data-star-node': s.id,
          'data-star-tier': String(s.tier),
          'data-star-active': activated ? 'true' : 'false',
          className: 'fsm-star-btn',
          role: 'button',
          tabIndex: 0,
          opacity: dimmed ? 0.45 : 1,
          'aria-label': `${s.id} ${s.name}（${TIER_META[s.tier]?.label || 'T2'} ${TIER_META[s.tier]?.role || ''} · ${s.galaxyName}）`,
          onMouseEnter: () => setHoverId(s.id),
          onMouseLeave: () => setHoverId((prev) => (prev === s.id ? '' : prev)),
          onFocus: () => setHoverId(s.id),
          onClick: () => onFocus(s.id),
          onKeyDown: (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onFocus(s.id)
            }
          },
        },
        isFocus ? h('circle', { cx: s.x, cy: s.y, r: r + 5.4, fill: 'none', stroke: '#7dd3fc', strokeWidth: 1.5 }) : null,
        activated || isFocus
          ? h('circle', { cx: s.x, cy: s.y, r: r + (isFocus ? 3.2 : 4.4), fill: s.color, fillOpacity: isFocus ? 0.3 : 0.2 })
          : null,
        activated && !isFocus ? h('circle', { cx: s.x, cy: s.y, r: r + 2.6, fill: 'none', stroke: s.color, strokeWidth: 1, strokeOpacity: 0.9 }) : null,
        h('circle', {
          cx: s.x, cy: s.y, r,
          fill: activated || isFocus ? s.color : '#16233a',
          stroke: activated || isFocus ? '#e2e8f0' : s.color,
          strokeWidth: activated || isFocus ? 0.9 : 1.1,
          strokeOpacity: activated || isFocus ? 0.55 : 0.9,
        }),
        isFocus ? h('text', { x: s.x + 8, y: s.y + 4, fontSize: 11, fontWeight: 600, fill: '#f8fafc' }, s.name) : null,
        )
      }

      const legend = Object.entries(LINK_VISUALS)

      return h('div', { className: 'fsm-an-canvas', 'data-starmap': 'analysis-canvas' },
        activeStar
          ? h('div', { className: 'fsm-an-tooltip' },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              h('strong', { style: { color: '#7dd3fc', fontSize: 12, letterSpacing: '0.2px' } }, activeStar.id),
              h(TierPill, { tier: activeStar.tier }),
              h('span', { style: { fontSize: 10.5, color: '#94a3b8' } }, activeStar.galaxyName),
            ),
            h('div', { style: { fontSize: 12, fontWeight: 600, color: '#e2e8f0', lineHeight: 1.5 } }, activeStar.name),
            h('div', { style: { fontSize: 10.5, color: '#7dd3fc' } },
              `✦ ${relatedEdgeIds.size} 条相关性边 · ${relatedStarIds.size - 1} 颗协作星点`),
          )
          : null,
        h('svg', {
          viewBox: `0 0 ${ANALYSIS_CANVAS.w} ${ANALYSIS_CANVAS.h}`,
          role: 'img',
          'aria-label': '金融星图 v2.0 同心双环分析拓扑星图（内环 5 主星系 / 外环 6 专业分星系）',
          preserveAspectRatio: 'xMidYMid meet',
        },
        h('defs', null,
          h('radialGradient', { id: 'fsm-an-nebula' },
            h('stop', { offset: '0%', stopColor: '#38bdf8', stopOpacity: 0.14 }),
            h('stop', { offset: '100%', stopColor: '#38bdf8', stopOpacity: 0 }),
          ),
          ...legend.map(([type, v]) => h('marker', {
            key: type,
            id: `fsm-an-arrow-${type}`,
            viewBox: '0 0 10 10',
            refX: 9,
            refY: 5,
            markerWidth: 5.5,
            markerHeight: 5.5,
            orient: 'auto-start-reverse',
          }, h('path', { d: 'M 0 1 L 9 5 L 0 9 z', fill: v.color }))),
        ),
        h('circle', { cx: ANALYSIS_CANVAS.cx, cy: ANALYSIS_CANVAS.cy, r: 210, fill: 'url(#fsm-an-nebula)' }),
        h('circle', {
          cx: ANALYSIS_CANVAS.cx, cy: ANALYSIS_CANVAS.cy, r: 138,
          fill: 'none', stroke: 'rgba(56, 189, 248, 0.44)', strokeWidth: 1.2, strokeDasharray: '1 7',
        }),
        h('circle', {
          cx: ANALYSIS_CANVAS.cx, cy: ANALYSIS_CANVAS.cy, r: 250,
          fill: 'none', stroke: 'rgba(167, 139, 250, 0.4)', strokeWidth: 1.2, strokeDasharray: '3 8',
        }),
        h('text', { x: 16, y: 24, fontSize: 12, fontWeight: 600, fill: '#7dd3fc', fillOpacity: 0.9 }, '内环 · 5 大主星系（常亮骨架）'),
        h('text', { x: 16, y: ANALYSIS_CANVAS.h - 16, fontSize: 12, fontWeight: 600, fill: '#c4b5fd', fillOpacity: 0.9 }, '外环 · 6 大专业分星系（按需挂载）'),
        ...galaxies.map(renderGalaxyHalo),
        ...scene.edges.map(renderEdge),
        ...galaxies.map(renderGalaxyDecor),
        ...stars.map(renderStar),
        ),
        h('div', { className: 'fsm-canvas-legend', 'data-starmap': 'link-legend' },
          ...legend.map(([type, v]) => h('span', {
            key: type,
            title: `${v.label}（${type}）`,
          },
          h('svg', { width: 16, height: 6, viewBox: '0 0 16 6', 'aria-hidden': 'true' },
            h('line', {
              x1: 0, y1: 3, x2: 16, y2: 3, stroke: v.color, strokeWidth: 1.6,
              strokeDasharray: v.dash || undefined,
            })),
          v.label)),
        ),
      )
    }

    /** 星点详情卡：思考问句 / 工具绑定（核心 + DSH 增强只读）/ 自证伪条件 / 关联命题与协作星点。 */
    function StarDetailCard({ star, relations, onJumpToProposition, onSelectStar }) {
      if (!star) {
        return h('div', { className: 'fsm-card fsm-an-card', 'data-starmap': 'star-detail-empty' },
          h('div', { className: 'fsm-an-card-title' }, h('span', null, '✦ 星点详情')),
          h('div', { className: 'fsm-an-empty' }, '悬停或点选左侧星图中的任意星点：查看思考问句、绑定核心工具与 DSH 增强只读工具、自证伪条件，以及可一键跳回的关联命题。'),
        )
      }
      const tools = star.bindings?.tools || []
      const enhanced = star.bindings?.enhancedTools || []
      const skills = star.bindings?.skills || []
      const modules = star.bindings?.modules || []
      const chip = (text, key, extra) => h('span', Object.assign({ key, className: 'fsm-chip', 'data-static': 'true' }, extra || {}), text)
      return h('div', { className: 'fsm-card fsm-an-card', 'data-starmap': 'star-detail' },
        h('div', { className: 'fsm-an-card-title' },
          h('span', null, h('span', { style: { color: '#7dd3fc' } }, star.id), ` ${star.name}`),
          h(TierPill, { tier: star.tier }),
        ),
        h('div', { className: 'fsm-an-kv' }, h('b', null, '所属'), `：${star.galaxyName} · ${star.constellationName || star.constellationId}`),
        h('div', { className: 'fsm-an-quote' }, `？${star.aspect}`),
        h('div', { className: 'fsm-an-kv' }, h('b', null, '绑定核心工具')),
        h('div', { className: 'fsm-an-chips' }, ...(tools.length ? tools.map((t) => chip(t, `tool-${t}`)) : [h('span', { key: 'none', className: 'fsm-an-note' }, '未绑定核心工具')])),
        h('div', { className: 'fsm-an-kv' }, h('b', null, 'DSH 增强只读工具')),
        h('div', { className: 'fsm-an-chips' }, ...(enhanced.length ? enhanced.map((t) => chip(t, `enh-${t}`, { style: { color: '#5eead4' } })) : [h('span', { key: 'none', className: 'fsm-an-note' }, '无增强工具绑定')])),
        skills.length || modules.length
          ? h('div', { className: 'fsm-an-kv' }, h('b', null, '技能 / 模块'), `：${[...skills, ...modules].join('、')}`)
          : null,
        h('div', { className: 'fsm-an-kv', style: { color: '#fca5a5' } }, h('b', { style: { color: '#fda4af' } }, '自证伪条件'), `：${star.falsificationRule || '未声明（默认进入不可判定清单）'}`),
        star.linkedPropositions.length
          ? h('div', null,
            h('div', { className: 'fsm-an-kv' }, h('b', null, '关联命题'), `（点击跳回命题宇宙）`),
            h('div', { className: 'fsm-an-chips' }, ...star.linkedPropositions.map((pid) => h('button', {
              key: pid,
              type: 'button',
              className: 'fsm-chip',
              title: `跳回命题宇宙查看 ${pid}`,
              onClick: () => onJumpToProposition(pid),
            }, `◈ ${pid}`))),
          )
          : null,
        relations.collaborators.length
          ? h('div', null,
            h('div', { className: 'fsm-an-kv' }, h('b', null, '协作星点'), `（${relations.collaborators.length}）`),
            h('div', { className: 'fsm-an-chips' }, ...relations.collaborators.slice(0, 10).map((c) => h('button', {
              key: `rel-${c.star.id}`,
              type: 'button',
              className: 'fsm-chip',
              title: `${(c.star.name || '')}`,
              onClick: () => onSelectStar(c.star.id),
            }, `${c.links[0].direction === 'out' ? '→' : '←'} ${LINK_VISUALS[c.links[0].type]?.label || c.links[0].type} · ${c.star.name}`))),
          )
          : null,
      )
    }

    /** 场景模拟点亮器：4 个一键金融场景 + 自定义意图/标的/信号，输出 Tier1→Tier3 有序执行链。 */
    function ScenarioIgniter({
      activation, actBusy, actError, intent, symbol, signals, scenarioId,
      onPickScenario, onIntent, onSymbol, onToggleSignal, onRun, onClear,
    }) {
      const chain = activation?.executionOrderByTier || { 1: [], 2: [], 3: [] }
      const disabled = actBusy
      return h('div', { className: 'fsm-card fsm-an-card', 'data-starmap': 'scenario-igniter' },
        h('div', { className: 'fsm-an-card-title' },
          h('span', null, '◎ 场景模拟点亮器'),
          h('span', { className: 'fsm-an-note' }, 'GET /analysis/activate'),
        ),
        h('div', { className: 'fsm-an-scenario-grid' },
          ...ANALYSIS_SCENARIOS.map((s) => h('button', {
            key: s.id,
            type: 'button',
            className: 'fsm-an-scenario',
            'data-scenario': s.id,
            'data-active': scenarioId === s.id ? 'true' : 'false',
            onClick: () => onPickScenario(s),
          },
          h('span', null, `${s.icon} ${s.label}`),
          h('small', null, `route=${s.route} · depth=${s.depth}`),
          )),
        ),
        h('div', { className: 'fsm-an-row' },
          h('label', { className: 'fsm-an-kv' }, '自定义问题意图',
            h('input', {
              className: 'fsm-an-input',
              value: intent,
              placeholder: '如：把握 002738 的产能投放与现金流质量',
              onChange: (e) => onIntent(e.target.value),
            })),
          h('label', { className: 'fsm-an-kv' }, '标的代码（可选）',
            h('input', {
              className: 'fsm-an-input',
              value: symbol,
              placeholder: '002738',
              onChange: (e) => onSymbol(e.target.value),
            })),
        ),
        h('div', { className: 'fsm-an-chips' },
          ...ANALYSIS_SIGNALS.map((sig) => h('button', {
            key: sig.id,
            type: 'button',
            className: 'fsm-chip',
            'data-signal': sig.id,
            'data-active': signals.includes(sig.id) ? 'true' : 'false',
            onClick: () => onToggleSignal(sig.id),
          }, `${signals.includes(sig.id) ? '✓' : '＋'} ${sig.label}`)),
        ),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
          h('button', { type: 'button', className: 'fsm-btn fsm-btn-primary', disabled, onClick: onRun }, disabled ? '点亮中…' : '✦ 点亮星图'),
          activation ? h('button', { type: 'button', className: 'fsm-btn', onClick: onClear }, '清空点亮') : null,
          actError ? h('span', { style: { fontSize: 11.5, color: '#fca5a5' } }, actError) : null,
        ),
        activation
          ? h(React.Fragment, null,
            h('div', { className: 'fsm-an-chips' },
              ...(activation.activatedGalaxies || []).map((g) => h('span', {
                key: g.id,
                className: 'fsm-chip',
                'data-active': 'true',
                title: (g.reasons || []).join(' / '),
              }, `${g.kind === 'primary' ? '✦' : '◈'} ${g.id} ${g.name}`)),
              ...(activation.skippedSubGalaxies || []).map((g) => h('span', {
                key: g.id,
                className: 'fsm-chip',
                title: '按需挂载：本次未激活',
              }, `○ ${g.id}`)),
            ),
            h('div', { className: 'fsm-an-chain' },
              ...[1, 2, 3].map((tier) => h('div', { key: `chain-${tier}`, className: 'fsm-an-chain-col' },
                h('div', { style: { fontSize: 11, fontWeight: 700, color: TIER_META[tier].color } },
                  `${TIER_META[tier].label} ${TIER_META[tier].role}（${(chain[tier] || []).length}）`),
                ...(chain[tier] || []).map((s, idx) => h('div', { key: s.id, className: 'fsm-an-chain-step' },
                  h('span', { className: 'fsm-an-chain-idx' }, String(idx + 1)),
                  h('span', null,
                    h('b', { style: { color: '#e2e8f0', fontWeight: 600 } }, s.name),
                    h('span', { style: { color: 'var(--fsm-muted)' } }, ` · ${s.id}`)),
                )),
              )),
            ),
          )
          : h('div', { className: 'fsm-an-empty' }, '选择金融场景或输入意图后点亮：5 大主星系常亮，按 route / 意图关键词 / 信号激活专业分星系，并沿相关性边有界追亮协作星点，输出 Tier 1 观测 → Tier 2 推演 → Tier 3 裁决 的有序执行链。'),
      )
    }

    /** 双星强制对撞台：直接相关性边、二跳桥接路径、共享正交轴与反直觉对撞问句。 */
    function CollisionBench({ stars, fromId, toId, onFrom, onTo, onCollide, busy, error, collision }) {
      const options = () => stars.map((s) => h('option', { key: s.id, value: s.id }, `${s.id} · ${s.name}`))
      return h('div', { className: 'fsm-card fsm-an-card', 'data-starmap': 'collision-bench' },
        h('div', { className: 'fsm-an-card-title' },
          h('span', null, '⚔ 双星强制对撞台'),
          h('span', { className: 'fsm-an-note' }, 'GET /analysis/collide'),
        ),
        h('div', { className: 'fsm-an-collide-pair' },
          h('select', { className: 'fsm-an-select', value: fromId, 'aria-label': '选择对撞星点 A', onChange: (e) => onFrom(e.target.value) }, ...options()),
          h('span', { style: { color: '#fb923c', fontSize: 12, textAlign: 'center' } }, '⚔ 对撞'),
          h('select', { className: 'fsm-an-select', value: toId, 'aria-label': '选择对撞星点 B', onChange: (e) => onTo(e.target.value) }, ...options()),
        ),
        h('button', {
          type: 'button',
          className: 'fsm-btn fsm-btn-primary',
          disabled: busy,
          onClick: onCollide,
        }, busy ? '对撞中…' : '⚔ 执行强制对撞'),
        error ? h('div', { style: { fontSize: 11.5, color: '#fca5a5' } }, error) : null,
        collision
          ? h('div', { style: { display: 'grid', gap: 7 } },
            h('div', { className: 'fsm-an-kv' },
              h('b', null, 'A'), `：${collision.starA.id} ${collision.starA.name}`,
              h('br'),
              h('b', null, 'B'), `：${collision.starB.id} ${collision.starB.name}`),
            h('div', { className: 'fsm-an-quote' }, collision.collisionPrompt),
            h('div', { className: 'fsm-an-kv' },
              h('b', null, '直接相关性边'),
              `：${collision.directLinks.length
                ? collision.directLinks.map((l) => `${LINK_VISUALS[l.type]?.label || l.type}（${l.id} · 权重 ${l.weight}）`).join('、')
                : '无直接边 → 语义鸿沟，需靠二跳桥接或新增星点提案'}`),
            h('div', { className: 'fsm-an-kv' },
              h('b', null, '二跳桥接路径'),
              `：${collision.twoHopPaths.length
                ? collision.twoHopPaths.map((p) => `${p.bridgeStarName}（${p.bridgeStarId}）`).join(' / ')
                : '无二跳桥接'}`),
            collision.sharedAxes.length
              ? h('div', { className: 'fsm-an-chips' }, ...collision.sharedAxes.map((ax) => h('span', { key: ax, className: 'fsm-an-axis' }, `正交轴 ${ax}`)))
              : h('div', { className: 'fsm-an-kv' }, '共享正交轴：无（两颗星点在不同评估维度上工作）'),
            collision.linkedPropositions.length
              ? h('div', { className: 'fsm-an-chips' }, ...collision.linkedPropositions.map((pid) => h('span', { key: pid, className: 'fsm-chip' }, `◈ ${pid}`)))
              : null,
          )
          : h('div', { className: 'fsm-an-empty' }, '任选两颗星点强制对撞：直接边缺失时反查二跳桥接路径与共享正交轴，并生成一句反直觉的对撞问句逼迫前提显式化。'),
      )
    }

    /** 分层基础工具能力一览：11 核心金融工具 + DSH 增强只读工具层。 */
    function ToolTierCard({ toolTiers }) {
      const core = toolTiers?.core || []
      const enhanced = toolTiers?.enhancedReadOnly || {}
      return h('div', { className: 'fsm-card fsm-an-card', 'data-starmap': 'tool-tiers' },
        h('div', { className: 'fsm-an-card-title' },
          h('span', null, '⚙ 分层基础工具能力'),
          h('span', { className: 'fsm-an-note' }, `${core.length} 核心 + 增强只读`),
        ),
        h('div', { className: 'fsm-an-kv' }, h('b', null, `核心金融工具（${core.length}）`)),
        h('div', { className: 'fsm-an-chips' }, ...core.map((t) => h('span', { key: t, className: 'fsm-chip', 'data-static': 'true' }, t))),
        ...Object.entries(ENHANCED_LAYER_LABELS).map(([layer, label]) => {
          const list = enhanced[layer] || []
          if (!list.length) return null
          return h('div', { key: layer },
            h('div', { className: 'fsm-an-kv' }, h('b', { style: { color: '#5eead4' } }, `增强 · ${label}`)),
            h('div', { className: 'fsm-an-chips' }, ...list.map((t) => h('span', { key: `${layer}-${t}`, className: 'fsm-chip', 'data-static': 'true' }, t))),
          )
        }),
        h('div', { className: 'fsm-an-note' }, '增强层全部只读：行情/证据/新闻/跨期记忆仅用于取证与外推，绝不写回任何交易或账户系统（trading=false / externalWrites=false）。'),
      )
    }

    /** G01–G14 命题演化桥接入口（点击直接切回命题宇宙并预置星系筛选）。 */
    function EvolutionBridge({ topology, onJumpToGalaxy }) {
      const mapped = topology?.evolutionBridge?.mappedGalaxies || []
      return h('div', { className: 'fsm-card fsm-an-card', 'data-starmap': 'evolution-bridge' },
        h('div', { className: 'fsm-an-card-title' },
          h('span', null, '◈ G01–G14 命题演化桥接'),
          h('span', { className: 'fsm-an-note' }, `catalog v${topology?.evolutionBridge?.catalogVersion || '1.2'}`),
        ),
        h('div', { className: 'fsm-an-chips' },
          ...mapped.map((g) => h('button', {
            key: g.id,
            type: 'button',
            className: 'fsm-chip',
            title: `${g.name} · 锚定主星系 ${g.primaryAnchor}`,
            onClick: () => onJumpToGalaxy(g.id),
          },
          h('span', { style: { color: '#7dd3fc' } }, g.id),
          ` ${g.name}`,
          h('span', { style: { color: 'var(--fsm-muted)' } }, ` ⚓${g.primaryAnchor}`),
          )),
        ),
        h('div', { className: 'fsm-an-note' }, '星点反复因缺证据卡在 indeterminable 时，会沿 synthesizes 边生成回灌候选命题，反向沉淀进命题宇宙。'),
      )
    }

    /** 分析星图宇宙总装：左图（双环星图 + 场景点亮器）右详（详情/对撞/工具/桥接）。 */
    function AnalysisUniverse({
      fetchJson, onJumpToProposition, onJumpToGalaxy,
      initialTopology, initialActivation,
    }) {
      const [topology, setTopology] = React.useState(initialTopology || null)
      const [loading, setLoading] = React.useState(!initialTopology)
      const [loadError, setLoadError] = React.useState('')

      const [focusId, setFocusId] = React.useState((initialActivation?.activeStars || [])[0]?.id || '')

      const defaultScenario = ANALYSIS_SCENARIOS[0]
      const [scenarioId, setScenarioId] = React.useState(defaultScenario.id)
      const [intent, setIntent] = React.useState(defaultScenario.intent)
      const [symbol, setSymbol] = React.useState(defaultScenario.symbol)
      const [signals, setSignals] = React.useState(defaultScenario.signals.slice())
      const [activation, setActivation] = React.useState(initialActivation || null)
      const [actBusy, setActBusy] = React.useState(false)
      const [actError, setActError] = React.useState('')

      const [fromId, setFromId] = React.useState('')
      const [toId, setToId] = React.useState('')
      const [collision, setCollision] = React.useState(null)
      const [colBusy, setColBusy] = React.useState(false)
      const [colError, setColError] = React.useState('')

      const loadTopology = React.useCallback(async () => {
        if (typeof fetchJson !== 'function') return
        setLoading(true)
        setLoadError('')
        const res = await fetchJson('analysis/topology', { includeTriple: false })
        setLoading(false)
        if (!res) return
        if (!res.ok) {
          setLoadError(`${res.error?.code || 'ERROR'}：${res.error?.message || '分析星图加载失败'}`)
          return
        }
        setTopology(res.data)
      }, [fetchJson])

      React.useEffect(() => {
        if (!initialTopology) loadTopology()
      }, [initialTopology, loadTopology])

      const runActivate = React.useCallback(async (params) => {
        if (typeof fetchJson !== 'function') return
        setActBusy(true)
        setActError('')
        const sp = new URLSearchParams()
        if (params.route) sp.set('route', params.route)
        if (params.intent) sp.set('intent', params.intent)
        if (params.symbol) sp.set('symbol', params.symbol)
        if ((params.signals || []).length) sp.set('signals', params.signals.join(','))
        sp.set('depth', params.depth || 'standard')
        const res = await fetchJson(`analysis/activate?${sp.toString()}`, { includeTriple: false })
        setActBusy(false)
        if (!res) return
        if (!res.ok) {
          setActError(`${res.error?.code || 'ERROR'}：${res.error?.message || '场景点亮失败'}`)
          return
        }
        setActivation(res.data)
        const firstActive = (res.data?.activeStars || []).find((s) => s.tier === 1) || (res.data?.activeStars || [])[0]
        if (firstActive) setFocusId(firstActive.id)
      }, [fetchJson])

      // 拓扑首次就绪后自动点亮默认场景（单股深度研报），保证面板一进来就是亮的
      const autoRanRef = React.useRef(false)
      React.useEffect(() => {
        if (autoRanRef.current || !topology || activation) return
        autoRanRef.current = true
        runActivate({ route: defaultScenario.route, intent, symbol, signals, depth: defaultScenario.depth })
      }, [topology, activation, intent, symbol, signals, runActivate])

      const runCollide = React.useCallback(async (a, b) => {
        if (typeof fetchJson !== 'function' || !a || !b) return
        setColBusy(true)
        setColError('')
        const res = await fetchJson(`analysis/collide?from=${encodeURIComponent(a)}&to=${encodeURIComponent(b)}`, { includeTriple: false })
        setColBusy(false)
        if (!res) return
        if (!res.ok) {
          setColError(`${res.error?.code || 'ERROR'}：${res.error?.message || '强制对撞失败'}`)
          setCollision(null)
          return
        }
        setCollision(res.data)
      }, [fetchJson])

      const scene = React.useMemo(() => buildAnalysisScene(topology, activation), [topology, activation])
      const starList = React.useMemo(() => [...scene.starNodes.values()], [scene])
      const focusStar = focusId ? scene.starNodes.get(focusId) || null : null
      const relations = React.useMemo(() => collectStarRelations(scene, focusId), [scene, focusId])

      const pairDefault = React.useMemo(() => {
        if (starList.length < 2) return { a: '', b: '' }
        const a = starList[0]
        const b = starList.find((s) => s.galaxyId !== a.galaxyId) || starList[1]
        return { a: a.id, b: b.id }
      }, [starList])
      const activeFrom = fromId || pairDefault.a
      const activeTo = toId || (pairDefault.b === activeFrom ? (starList[1]?.id || '') : pairDefault.b)

      const onPickScenario = (s) => {
        setScenarioId(s.id)
        setIntent(s.intent)
        setSymbol(s.symbol)
        setSignals(s.signals.slice())
        runActivate({ route: s.route, intent: s.intent, symbol: s.symbol, signals: s.signals, depth: s.depth })
      }

      const onToggleSignal = (sigId) => {
        setSignals((prev) => (prev.includes(sigId) ? prev.filter((x) => x !== sigId) : [...prev, sigId]))
      }

      const stats = topology?.stats || {}

      return h('div', { className: 'fsm-an-wrap', 'data-starmap': 'analysis-universe' },
        h('div', { className: 'fsm-card fsm-an-card', 'data-starmap': 'analysis-head' },
          h('div', { className: 'fsm-an-card-title' },
            h('span', { style: { fontSize: 15 } }, `✦ ${topology?.name || '金融星图 v2.0 分析星图'}`),
            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
              h('span', { className: 'fsm-pill', style: { color: '#7dd3fc', background: 'rgba(56, 189, 248, 0.14)', borderColor: 'rgba(56, 189, 248, 0.3)' } },
                `starmap ${topology?.meta?.version || '2.0.0'}`),
              h('button', { type: 'button', className: 'fsm-btn', disabled: loading, onClick: loadTopology }, loading ? '同步中…' : '↻ 刷新拓扑'),
            ),
          ),
          h('div', { className: 'fsm-an-kv' }, topology?.description || '5 大主星系常亮骨架 + 6 大专业分星系按需挂载，34 个金融星点沿 8 类相关性边自动协作。'),
          h('div', { className: 'fsm-an-chips' },
            h('span', { className: 'fsm-chip', 'data-static': 'true' }, `主星系 ${stats.primaryGalaxies ?? 5}`),
            h('span', { className: 'fsm-chip', 'data-static': 'true' }, `专业分星系 ${stats.subDomainGalaxies ?? 6}`),
            h('span', { className: 'fsm-chip', 'data-static': 'true' }, `三层星座 ${stats.constellations ?? 16}`),
            h('span', { className: 'fsm-chip', 'data-static': 'true' }, `星点 ${stats.stars ?? 34}`),
            h('span', { className: 'fsm-chip', 'data-static': 'true' }, `相关性边 ${stats.links ?? 39}`),
            activation ? h('span', { className: 'fsm-chip', 'data-active': 'true' }, `本次点亮 ${(activation.activeStars || []).length} 星点 / ${(activation.activatedGalaxies || []).length} 星系`) : null,
          ),
          loadError ? h('div', { style: { fontSize: 11.5, color: '#fca5a5' } }, loadError) : null,
        ),
        h('div', { className: 'fsm-an-workspace' },
          h('main', { className: 'fsm-an-main' },
            loading && !topology
              ? h('div', { className: 'fsm-card fsm-an-card' }, h('div', { className: 'fsm-an-empty' }, '正在从宿主拉取 analysis/topology …'))
              : h(AnalysisCanvas, {
                topology,
                activation,
                focusId,
                onFocus: (id) => setFocusId((prev) => (prev === id ? '' : id)),
              }),
            h(ScenarioIgniter, {
              activation, actBusy, actError, intent, symbol, signals, scenarioId,
              onPickScenario,
              onIntent: setIntent,
              onSymbol: setSymbol,
              onToggleSignal,
              onRun: () => runActivate({
                route: ANALYSIS_SCENARIOS.find((s) => s.id === scenarioId)?.route || '',
                intent, symbol, signals, depth: 'standard',
              }),
              onClear: () => { setActivation(null); setActError('') },
            }),
          ),
          h('aside', { className: 'fsm-an-side' },
            h(StarDetailCard, {
              star: focusStar,
              relations,
              onJumpToProposition,
              onSelectStar: setFocusId,
            }),
            h(CollisionBench, {
              stars: starList,
              fromId: activeFrom,
              toId: activeTo,
              onFrom: setFromId,
              onTo: setToId,
              onCollide: () => runCollide(activeFrom, activeTo),
              busy: colBusy,
              error: colError,
              collision,
            }),
            h(ToolTierCard, { toolTiers: topology?.toolTiers }),
            h(EvolutionBridge, { topology, onJumpToGalaxy }),
          ),
        ),
      )
    }

    function Page() {
      React.useEffect(() => { injectStyles() }, [])

      const initPrefs = React.useMemo(() => loadUiPrefs(), [])
      const [activeView, setActiveView] = React.useState(initPrefs.view)
      const [mapStyle, setMapStyle] = React.useState(initPrefs.mapStyle)
      const [universe, setUniverse] = React.useState(initPrefs.universe)
      const [focusedGalaxy, setFocusedGalaxy] = React.useState('')
      const [showTriple, setShowTriple] = React.useState(false)

      const [boot, setBoot] = React.useState(null)
      const [catalog, setCatalog] = React.useState(null)
      const [revision, setRevision] = React.useState(0)
      const [allItems, setAllItems] = React.useState([])
      const [listData, setListData] = React.useState({ items: [], total: 0, page: 1, pageSize: 30 })
      const [queue, setQueue] = React.useState([])
      const [selectedId, setSelectedId] = React.useState(null)
      const [detail, setDetail] = React.useState(null)
      const [detailLoading, setDetailLoading] = React.useState(false)

      const [filters, setFilters] = React.useState({ q: '', galaxy: '', status: '', track: '', stage: '', kind: '' })
      const [page, setPage] = React.useState(1)

      const [mismatch, setMismatch] = React.useState(null)
      const [fatalError, setFatalError] = React.useState(null)
      const [refreshing, setRefreshing] = React.useState(false)
      const [submitting, setSubmitting] = React.useState(false)
      const [formDraft, setFormDraft] = React.useState({ to: '', why: '', refLabel: '' })
      const [formError, setFormError] = React.useState('')
      const [summaryModal, setSummaryModal] = React.useState(null)
      const [liveMsg, setLiveMsg] = React.useState('')

      const searchRef = React.useRef(null)
      const drawerHeadingRef = React.useRef(null)
      const lastTriggerRef = React.useRef(null)

      // 仅保存白名单 UI 偏好
      React.useEffect(() => {
        saveUiPrefs({ view: activeView, mapStyle, compact: false, universe })
      }, [activeView, mapStyle, universe])

      // 快捷键 / 聚焦搜索
      React.useEffect(() => {
        const onKey = (e) => {
          if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) {
            e.preventDefault()
            searchRef.current?.focus()
          }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [])

      const fetchJson = React.useCallback(async (endpoint, opts = {}) => {
        if (!canFetch()) {
          setFatalError('当前为 file:// 离线降级：请通过 DSH 宿主地址打开后再从左侧栏切换到「星图」。')
          return null
        }
        const headers = { ...(opts.includeTriple !== false ? tripleHeaders() : {}), ...(opts.headers || {}) }
        const res = await fetch(resolveUrl(endpoint), {
          method: opts.method || 'GET',
          headers,
          body: opts.body,
          cache: 'no-store',
          credentials: 'same-origin',
        })
        const json = await res.json().catch(() => ({ ok: false, error: { code: 'ROADMAP_UNAVAILABLE', message: `HTTP ${res.status}` } }))
        if (json?.ok && json.catalog) {
          const diffs = verifyTriple(json.catalog)
          if (diffs.length > 0) {
            setMismatch({ scope: 'client', differences: diffs })
            setBoot(null); setAllItems([]); setListData({ items: [], total: 0, page: 1, pageSize: 30 }); setQueue([]); setDetail(null)
            return null
          }
        } else if (json?.error?.code === 'CATALOG_VERSION_MISMATCH') {
          setMismatch(json.error.details || { scope: 'host', differences: [] })
          setBoot(null); setAllItems([]); setListData({ items: [], total: 0, page: 1, pageSize: 30 }); setQueue([]); setDetail(null)
          return null
        }
        return json
      }, [])

      const loadSnapshot = React.useCallback(async () => {
        setRefreshing(true)
        setFatalError(null)
        try {
          const b = await fetchJson('bootstrap', { includeTriple: false })
          if (!b) return
          if (!b.ok) {
            setFatalError(`${b.error?.code || 'ERROR'}：${b.error?.message || '星图初始化失败'}`)
            return
          }
          setMismatch(null)
          setCatalog(b.catalog)
          setRevision(b.revision)
          setBoot(b.data)

          const maxN = b.data?.counts?.propositions || 237
          const [allRes, qRes] = await Promise.all([
            fetchJson(`propositions?page=1&pageSize=${maxN}`),
            fetchJson('queue'),
          ])
          if (allRes?.ok) setAllItems(allRes.data.items || [])
          if (qRes?.ok) setQueue(qRes.data.items || [])
        } catch (err) {
          setFatalError(`连接星图服务失败：${String(err?.message || err)}`)
        } finally {
          setRefreshing(false)
        }
      }, [fetchJson])

      // 命题宇宙数据按需加载：默认停在「分析星图」时不额外拉取 237 条命题，切回命题宇宙首帧再拉
      React.useEffect(() => {
        if (universe !== 'propositions' || boot) return
        loadSnapshot()
      }, [universe, boot, loadSnapshot])

      // 筛选查询
      const loadFiltered = React.useCallback(async () => {
        if (!boot || mismatch) return
        const sp = new URLSearchParams()
        if (filters.q.trim()) sp.set('q', filters.q.trim())
        if (activeView === 'derived') {
          sp.set('kind', 'derived')
        } else if (activeView === 'list' && filters.kind) {
          sp.set('kind', filters.kind)
        }
        if (activeView !== 'derived' && filters.galaxy) sp.set('galaxy', filters.galaxy)
        if (filters.status) sp.set('status', filters.status)
        if (filters.track) sp.set('track', filters.track)
        if (filters.track && filters.stage) sp.set('stage', filters.stage)
        const ps = activeView === 'map' ? String(boot.counts?.propositions || 237) : '30'
        sp.set('page', activeView === 'map' ? '1' : String(page))
        sp.set('pageSize', ps)

        const res = await fetchJson(`propositions?${sp.toString()}`)
        if (res?.ok) {
          setListData(res.data)
          if (typeof res.revision === 'number' && res.revision !== revision) {
            setRevision(res.revision)
          }
        }
      }, [boot, mismatch, filters, activeView, page, fetchJson, revision])

      React.useEffect(() => { loadFiltered() }, [loadFiltered])

      // 打开命题详情
      const selectProp = React.useCallback(async (id, triggerEl) => {
        if (triggerEl) lastTriggerRef.current = triggerEl
        setSelectedId(id)
        setDetailLoading(true)
        setFormError('')
        const res = await fetchJson(`proposition?id=${encodeURIComponent(id)}`)
        setDetailLoading(false)
        if (res?.ok) {
          setDetail(res.data)
          setFormDraft({ to: '', why: '', refLabel: '' })
          setTimeout(() => drawerHeadingRef.current?.focus({ preventScroll: true }), 20)
        } else if (res?.error) {
          setLiveMsg(`${id}：${res.error.message}`)
        }
      }, [fetchJson])

      const closeDrawer = React.useCallback(() => {
        setSelectedId(null)
        setDetail(null)
        const target = lastTriggerRef.current
        if (target && typeof target.focus === 'function') {
          setTimeout(() => target.focus({ preventScroll: true }), 10)
        }
      }, [])

      /** 从分析星图跳回命题宇宙：切换宇宙 + 打开对应命题详情（星点 linkedPropositions 一键回跳）。 */
      const jumpToProposition = React.useCallback((pid) => {
        if (!pid) return
        setUniverse('propositions')
        setActiveView('list')
        setPage(1)
        selectProp(pid)
      }, [selectProp])

      /** 从 G01–G14 演化桥接入口跳回命题宇宙，并预置该星系筛选。 */
      const jumpToGalaxy = React.useCallback((gid) => {
        setUniverse('propositions')
        setActiveView('list')
        setFilters((f) => ({ ...f, galaxy: gid || '', kind: 'original', stage: '' }))
        setPage(1)
      }, [])

      const sendMutation = React.useCallback(async ({ command, why }) => {
        if (!catalog) return null
        setSubmitting(true)
        setFormError('')
        try {
          const res = await fetchJson('mutate', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              requestId: makeUuid(),
              catalog,
              expectedRevision: revision,
              why,
              command,
            }),
          })
          if (!res) return null
          if (!res.ok) {
            setFormError(`${res.error?.code}: ${res.error?.message}`)
            if (res.error?.code === 'REVISION_CONFLICT') {
              await loadSnapshot()
            }
            return null
          }
          setRevision(res.revision)
          await loadSnapshot()
          if (selectedId) {
            const dRes = await fetchJson(`proposition?id=${encodeURIComponent(selectedId)}`)
            if (dRes?.ok) setDetail(dRes.data)
          }
          setLiveMsg(`操作成功（revision #${res.revision}）`)
          return res
        } finally {
          setSubmitting(false)
        }
      }, [catalog, revision, fetchJson, loadSnapshot, selectedId])

      const toggleQueue = async (id, currentlyIn) => {
        const res = await sendMutation({
          command: { kind: currentlyIn ? 'queue.remove' : 'queue.add', propositionId: id },
          why: currentlyIn ? `从金融星图面板队列移出 ${id}` : `从金融星图面板将 ${id} 加入研究队列`,
        })
        if (res?.ok) setLiveMsg(currentlyIn ? `已将 ${id} 移出研究队列` : `已将 ${id} 加入研究队列`)
      }

      const moveQueueItem = async (idx, delta) => {
        const nextIdx = idx + delta
        if (nextIdx < 0 || nextIdx >= queue.length) return
        const ids = queue.map((q) => q.propositionId)
        const tmp = ids[idx]
        ids[idx] = ids[nextIdx]
        ids[nextIdx] = tmp
        await sendMutation({
          command: { kind: 'queue.reorder', propositionIds: ids },
          why: `调整研究队列顺序：${tmp} ${delta < 0 ? '上移' : '下移'}`,
        })
      }

      const handleTransition = async ({ propositionId, to, why, ref }) => {
        const command = { kind: 'proposition.transition', propositionId, to, ...(ref ? { ref } : {}) }
        const res = await sendMutation({ command, why })
        if (res?.ok) {
          setFormDraft({ to: '', why: '', refLabel: '' })
          setLiveMsg(`命题 ${propositionId} 已推进至「${STATUS_META[to]?.label || to}」`)
        }
      }

      const exportSummary = async (ids) => {
        if (!ids || !ids.length) return
        const qs = ids.map((id) => `id=${encodeURIComponent(id)}`).join('&')
        const res = await fetchJson(`summary?${qs}`)
        if (res?.ok) {
          setSummaryModal({ text: res.data.text, ids: res.data.propositionIds, status: '' })
        }
      }

      const updateFilters = (patch) => {
        setFilters((prev) => ({ ...prev, ...patch }))
        setPage(1)
      }

      const clearFilters = () => {
        setFilters({ q: '', galaxy: '', status: '', track: '', stage: '', kind: '' })
        setFocusedGalaxy('')
        setPage(1)
      }

      const matchedIds = React.useMemo(() => {
        const hasFilter = Boolean(filters.q.trim() || filters.galaxy || filters.status || filters.track || filters.stage)
        if (!hasFilter) return new Set(allItems.map((i) => i.id))
        return new Set((listData.items || []).map((i) => i.id))
      }, [allItems, listData, filters])

      const queueIds = React.useMemo(() => new Set(queue.map((q) => q.propositionId)), [queue])
      const originalItems = React.useMemo(() => allItems.filter((i) => i.kind === 'original'), [allItems])

      // 三元组失配阻断态
      if (mismatch) {
        return h('div', { 'data-starmap-root': 'true', 'data-starmap': 'mismatch' },
          h('div', { className: 'fsm-shell' },
            h('div', { className: 'fsm-banner-err' },
              h('strong', { style: { fontSize: 15, color: '#fca5a5' } }, '⚠ 目录三元组校验不符（CATALOG_VERSION_MISMATCH）'),
              h('div', { style: { fontSize: 12.5 } }, '已清空星图数据、详情抽屉与队列展示，拒绝渲染不同源的目录内容。'),
              ...(mismatch.differences || []).map((d, i) => h('div', { key: i, style: { fontSize: 12, fontFamily: 'monospace', wordBreak: 'break-all' } },
                `${d.field}: 预期 ${d.expected} ｜ 实测 ${d.actual}`)),
              h('div', { style: { marginTop: 6 } },
                h('button', { type: 'button', className: 'fsm-btn fsm-btn-primary', onClick: loadSnapshot }, '重新校验'),
              ),
            ),
          ),
        )
      }

      return h('div', { 'data-starmap-root': 'true', 'data-starmap': 'page' },
        h('div', { className: 'fsm-sr-only', 'aria-live': 'polite' }, liveMsg),
        h('div', { className: 'fsm-shell' },
          h(UniverseSwitch, { universe, onChange: setUniverse }),
          universe === 'analysis'
            ? h(AnalysisUniverse, {
              fetchJson,
              onJumpToProposition: jumpToProposition,
              onJumpToGalaxy: jumpToGalaxy,
            })
            : h(React.Fragment, null,
          h(PanelHeader, {
            boot, catalog, revision,
            statusCounts: boot?.statusCounts,
            activeView,
            onSelectView: (v) => {
              setActiveView(v)
              setPage(1)
              if (v === 'derived') setFilters((f) => ({ ...f, galaxy: '', stage: '' }))
            },
            onRefresh: loadSnapshot,
            refreshing,
            showTriple,
            onToggleTriple: () => setShowTriple((v) => !v),
          }),
          fatalError
            ? h('div', { className: 'fsm-banner-err', 'data-starmap': 'error' },
              h('div', null, fatalError),
              h('div', null, h('button', { type: 'button', className: 'fsm-btn', onClick: loadSnapshot }, '重试连接')))
            : null,
          activeView !== 'index'
            ? h(FilterBar, {
              filters, activeView,
              galaxies: boot?.galaxies,
              tracks: boot?.tracks,
              statusCounts: boot?.statusCounts,
              onChange: updateFilters,
              onClear: clearFilters,
              searchRef,
              totalMatched: activeView === 'map' ? matchedIds.size : listData.total,
            })
            : null,
          h('div', { className: 'fsm-workspace' },
            h('main', { style: { minWidth: 0, display: 'grid', gap: 12 } },
              activeView === 'map'
                ? h(React.Fragment, null,
                  h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
                    h('div', { style: { display: 'inline-flex', gap: 6 } },
                      h('button', {
                        type: 'button', className: 'fsm-chip', 'data-active': mapStyle === 'constellation' ? 'true' : 'false',
                        onClick: () => setMapStyle('constellation'),
                      }, '✦ 全景星座星图'),
                      h('button', {
                        type: 'button', className: 'fsm-chip', 'data-active': mapStyle === 'cards' ? 'true' : 'false',
                        onClick: () => setMapStyle('cards'),
                      }, '⊞ 14 星系轨道卡'),
                    ),
                    h('span', { style: { fontSize: 11.5, color: 'var(--fsm-sub)' } },
                      mapStyle === 'constellation' ? '悬停星点可点亮跨星系星座关联连线' : '点击星系名称可直接进入该星系列表'),
                  ),
                  mapStyle === 'constellation'
                    ? h(ConstellationCanvas, {
                      galaxies: boot?.galaxies,
                      allItems,
                      matchedIds,
                      selectedId,
                      onSelectProp: selectProp,
                      focusedGalaxy,
                      onFocusGalaxy: setFocusedGalaxy,
                    })
                    : h(GalaxyCardGrid, {
                      galaxies: boot?.galaxies,
                      originalItems,
                      matchedIds,
                      selectedId,
                      onSelectProp: selectProp,
                      onOpenGalaxyList: (gid) => {
                        setFilters((f) => ({ ...f, galaxy: gid, kind: 'original', stage: '' }))
                        setActiveView('list')
                        setPage(1)
                      },
                    }),
                )
                : null,
              activeView === 'list' || activeView === 'derived'
                ? h(PropositionTable, {
                  items: listData.items || [],
                  total: listData.total || 0,
                  page,
                  pageSize: 30,
                  selectedId,
                  queueIds,
                  onSelectProp: selectProp,
                  onToggleQueue: toggleQueue,
                  onPage: setPage,
                  onClearFilters: clearFilters,
                  isDerived: activeView === 'derived',
                })
                : null,
              activeView === 'index'
                ? h(ResearchIndex, {
                  boot,
                  fetchJson,
                  onSelectProp: selectProp,
                  onOpenStage: (trackId, stageIdx) => {
                    setFilters((f) => ({ ...f, track: trackId, stage: String(stageIdx), galaxy: '', kind: 'original' }))
                    setActiveView('list')
                    setPage(1)
                  },
                })
                : null,
            ),
            h('div', { className: 'fsm-side' },
              h(PropositionDrawer, {
                detail,
                loading: detailLoading,
                permissions: boot?.permissions,
                onClose: closeDrawer,
                onSelectProp: selectProp,
                onToggleQueue: toggleQueue,
                onExportSingle: (id) => exportSummary([id]),
                onTransition: handleTransition,
                headingRef: drawerHeadingRef,
                submitting,
                formDraft,
                setFormDraft,
                formError,
              }),
              h(QueueRail, {
                queue,
                permissions: boot?.permissions,
                submitting,
                onSelectProp: selectProp,
                onMove: moveQueueItem,
                onRemove: (id) => toggleQueue(id, true),
                onExportAll: () => exportSummary(queue.map((q) => q.propositionId)),
              }),
            ),
          ),
            ), // ← 命题宇宙视图（React.Fragment）结束
        ),
        // DSH 摘要导出弹窗
        summaryModal
          ? h('div', {
            className: 'fsm-modal-mask',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': 'DSH 研究摘要预览',
            onClick: () => setSummaryModal(null),
          },
          h('div', { className: 'fsm-card fsm-modal', onClick: (e) => e.stopPropagation() },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
              h('strong', { style: { fontSize: 15, color: '#7dd3fc' } }, `DSH 研究摘要（${summaryModal.ids.length} 条命题）`),
              h('button', { type: 'button', className: 'fsm-btn fsm-btn-ghost', onClick: () => setSummaryModal(null) }, '✕'),
            ),
            h('textarea', {
              className: 'fsm-textarea',
              readOnly: true,
              rows: 14,
              value: summaryModal.text,
              style: { width: '100%', fontFamily: 'monospace', fontSize: 12, lineHeight: 1.5 },
            }),
            h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap' } },
              summaryModal.status ? h('span', { style: { fontSize: 12, color: '#34d399', marginRight: 'auto' } }, summaryModal.status) : null,
              h('button', {
                type: 'button', className: 'fsm-btn',
                onClick: async () => {
                  try {
                    await navigator.clipboard.writeText(summaryModal.text)
                    setSummaryModal((m) => ({ ...m, status: '✓ 已复制到剪贴板，可粘贴进金融星图模式会话' }))
                  } catch {
                    setSummaryModal((m) => ({ ...m, status: '请手动全选上方文本框复制' }))
                  }
                },
              }, '📋 复制纯文本'),
              h('button', {
                type: 'button', className: 'fsm-btn fsm-btn-primary',
                onClick: async () => {
                  const mode = await insertOrCopyText(summaryModal.text)
                  setSummaryModal((m) => ({
                    ...m,
                    status: mode === 'inserted'
                      ? '✓ 已填入对话输入框，切回会话即可发送'
                      : mode === 'copied'
                        ? '✓ 已复制到剪贴板，切回会话粘贴即可'
                        : '请手动复制上方摘要文本',
                  }))
                },
              }, '↗ 填入对话输入框'),
            ),
          ))
          : null,
      )
    }

    /** 左侧栏单色线性图标（星芒 + 伴星，与 DSH 原生侧栏图标风格一致）。 */
    function SidebarIcon(props) {
      const size = typeof props?.size === 'number' ? props.size : 16
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.75,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('path', { d: 'M12 3.5 L14.1 9.9 L20.5 12 L14.1 14.1 L12 20.5 L9.9 14.1 L3.5 12 L9.9 9.9 Z' }),
      h('circle', { cx: 18.5, cy: 5.5, r: 1.15, fill: 'currentColor', stroke: 'none' }),
      h('circle', { cx: 5.5, cy: 18.5, r: 1.15, fill: 'currentColor', stroke: 'none' }))
    }

    module.exports.__test = {
      EXPECTED_CATALOG,
      STATUS_META,
      ALLOWED_TRANSITIONS,
      UI_PREF_KEY,
      CSS_TEXT,
      UNIVERSE_MODES,
      TIER_META,
      LINK_VISUALS,
      ANALYSIS_SIGNALS,
      ANALYSIS_SCENARIOS,
      ENHANCED_LAYER_LABELS,
      loadUiPrefs,
      saveUiPrefs,
      verifyTriple,
      computeGalaxyLayout,
      computeStarPositions,
      computeAnalysisLayout,
      buildAnalysisScene,
      collectStarRelations,
      UniverseSwitch,
      AnalysisCanvas,
      StarDetailCard,
      ScenarioIgniter,
      CollisionBench,
      ToolTierCard,
      EvolutionBridge,
      AnalysisUniverse,
      SidebarIcon,
      Page,
    }
    module.exports.name = 'dsh-finance-starmap'
    module.exports.inject = ['slots']
    module.exports.apply = function apply(ctx) {
      if (!ctx || !ctx.slots || typeof ctx.slots.inject !== 'function') return
      ctx.slots.inject(SIDEBAR_SLOT, () => ctx.slots.register(
        {
          name: SIDEBAR_SLOT,
          id: PANEL_ID,
          order: PANEL_ORDER,
          label: () => PANEL_LABEL,
        },
        (props) => h(SidebarIcon, props || {}),
      ))
      ctx.slots.inject(MAIN_SLOT, () => ctx.slots.register(
        {
          name: MAIN_SLOT,
          key: PANEL_ID,
        },
        (props) => h(Page, props || {}),
      ))
    }

    return module.exports
  },
})
