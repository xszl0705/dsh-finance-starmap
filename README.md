# dsh-finance-starmap · 金融星图模式

DeepSeek Harness（DSH）原生插件：把金融研究工作收口成一个可分析、可推演、可回放的**星图**。

- **星图驱动编排**：5 主星系 + 6 专业分星系 + 16 三层星座 + 34 星点 + 39 条 8 类相关性边；先 `activate` 定锚，再按 Tier 1→2→3 执行，推演中用 `collide` 强制对撞两颗星。
- **双视图面板**：`✦ 分析星图`（双环画布 / 场景点亮 / 双星对撞）与 `◈ 命题宇宙`（14 星系轨道卡 / 237 命题五态流转）共用一个左侧栏面板。
- **11 个金融研究工具 + 18 个经审定的只读增强工具 + 15 个随包技能**。
- **三条只读分析路由**：`GET /api/finance-starmap/v1/analysis/{topology,activate,collide}`，与 `finance_roadmap` 同源同实现，不写库。

完整功能说明与数据契约见 [packages/dsh-finance-starmap/README.md](packages/dsh-finance-starmap/README.md)。

## 安装

零第三方 npm 依赖，纯 ES Module。前提：DSH `>= 0.2.1-rc.2 < 0.3.0`、Node `>= 22`。

```bash
git clone git@github.com:xszl0705/dsh-finance-starmap.git
cd dsh-finance-starmap

# 1) 链入你的 DSH profile（以 ~/.dsh/profiles/desktop 为例）
ln -s "$PWD/packages/dsh-finance-starmap" ~/.dsh/profiles/desktop/node_modules/dsh-finance-starmap   # Windows: mklink /D

# 2) 在 profile 的 package.json 里把 dsh-finance-starmap 加入 dsh.profile.bundles
# 3) 重启 DSH 宿主，左侧栏出现「星图」面板
```

装之前先备份 `package.json` + `cordis.patch.yml` + `pnpm-lock.yaml`：插件加载失败时 DSH 会把整个 bundles 重置成最小集，不会跳过坏的那个。

## 自测

```bash
node packages/dsh-finance-starmap/tests/run-all.mjs     # 15 套台架
node packages/dsh-finance-starmap/tests/starmap-v2-panel.test.mjs   # 面板 11 项
```

## 许可

MIT，见 [LICENSE](LICENSE)。
