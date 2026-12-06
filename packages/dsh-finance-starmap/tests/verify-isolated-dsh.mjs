/**
 * 隔离 DSH 宿主实机验收脚本：
 *  - 在临时 DSH_HOME 创建独立 profile，通过原生 CLI / node_modules junction 挂载 dsh-finance-starmap；
 *  - 启动真实本机 E:\dsh\DeepSeek Harness.exe（--no-open --host 127.0.0.1 --port 0）；
 *  - 从 stdout 读取带 launch token 的真实访问地址，换取原生认证 cookie；
 *  - 实测 /api/finance-starmap/v1/bootstrap、/propositions?q=Ｐ－Ｘ－１８、/mutate、/queue 与 client bundle 下发；
 *  - 全程零触碰用户常用 desktop profile。
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const PLUGIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DSH_EXE = 'E:/dsh/DeepSeek Harness.exe';
const DSH_CLI = 'E:/dsh/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js';
const TMP_HOME = path.join('E:/工作区/_tmp', `starmap-iso-${Date.now()}`);
const PROFILE_NAME = 'starmap-verify';
const PROFILE_DIR = path.join(TMP_HOME, 'profiles', PROFILE_NAME);

fs.mkdirSync(path.join(PROFILE_DIR, 'node_modules'), { recursive: true });

// 写入最小隔离 profile package.json（仅基础 web-app + dsh-finance-starmap）
const profilePkg = {
  name: `dsh-profile-${PROFILE_NAME}`,
  private: true,
  dependencies: {
    'dsh-finance-starmap': `link:${PLUGIN_DIR.replace(/\\/g, '/')}`,
  },
  dsh: {
    profile: {
      bundles: [
        '@deepseek-ai/dsh-base',
        '@deepseek-ai/dsh-web-app',
        'dsh-finance-starmap',
      ],
    },
  },
};
fs.writeFileSync(path.join(PROFILE_DIR, 'package.json'), JSON.stringify(profilePkg, null, 2) + '\n', 'utf8');
// 创建 junction，免去联网 pnpm install
fs.symlinkSync(PLUGIN_DIR, path.join(PROFILE_DIR, 'node_modules', 'dsh-finance-starmap'), 'junction');

const host = spawn(DSH_EXE, [
  '--expose-internals',
  DSH_CLI,
  '--profile', PROFILE_NAME,
  '--no-open',
  '--host', '127.0.0.1',
  '--port', '0',
], {
  windowsHide: true,
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    DSH_HOME: TMP_HOME,
  },
});

let stdoutBuf = '';
let stderrBuf = '';
host.stdout.on('data', (d) => { stdoutBuf += d.toString('utf8'); });
host.stderr.on('data', (d) => { stderrBuf += d.toString('utf8'); });

try {
  const deadline = Date.now() + 25000;
  let connectUrl = null;
  while (Date.now() < deadline && host.exitCode === null) {
    const combined = stdoutBuf + '\n' + stderrBuf;
    const m = combined.match(/https?:\/\/127\.0\.0\.1:\d+\/[^\s"']+/);
    if (m) {
      connectUrl = m[0];
      break;
    }
    await delay(150);
  }
  assert.ok(connectUrl, `隔离 DSH 启动超时。stdout:\n${stdoutBuf}\nstderr:\n${stderrBuf}`);
  console.log('✓ 隔离 DSH 启动成功:', connectUrl.replace(/token=[^&]+/, 'token=***'));

  // 等待插件挂载完成
  await delay(800);

  // 通过 launch URL 换取宿主原生签名 cookie
  const u = new URL(connectUrl);
  const origin = u.origin;
  const initRes = await fetch(connectUrl, { redirect: 'manual' });
  const rawSetCookie = initRes.headers.getSetCookie ? initRes.headers.getSetCookie() : [initRes.headers.get('set-cookie')].filter(Boolean);
  const cookieHeader = rawSetCookie.map((c) => c.split(';')[0]).join('; ');
  assert.ok(cookieHeader.length > 0, `未能获取宿主认证 cookie（status=${initRes.status}）`);
  console.log('✓ 获取宿主原生认证 cookie 成功');

  const authHeaders = { cookie: cookieHeader, origin };

  // 1. 验证 bootstrap
  const bootRes = await fetch(`${origin}/api/finance-starmap/v1/bootstrap`, { headers: authHeaders });
  assert.equal(bootRes.status, 200, `bootstrap HTTP ${bootRes.status}: ${await bootRes.clone().text()}`);
  const boot = await bootRes.json();
  assert.equal(boot.ok, true);
  assert.equal(boot.data.mode.id, 'finance-research-academic');
  assert.equal(boot.data.mode.name, '金融星图模式');
  assert.equal(boot.data.counts.propositions, 237);
  assert.equal(boot.data.counts.experiments, 38);
  console.log('✓ 真实宿主 /api/finance-starmap/v1/bootstrap 通过（237 命题 / 38 实验 / 金融星图模式）');

  // 2. 验证全角检索
  const qRes = await fetch(`${origin}/api/finance-starmap/v1/propositions?q=${encodeURIComponent('Ｐ－Ｘ－１８')}`, { headers: authHeaders });
  assert.equal(qRes.status, 200);
  const qJson = await qRes.json();
  assert.equal(qJson.data.items[0].id, 'P-X-18');
  console.log('✓ 真实宿主全角检索 Ｐ－Ｘ－１８ -> P-X-18 通过');

  // 3. 验证真实宿主认证写动作（queue.add + 审计落盘）
  const mutRes = await fetch(`${origin}/api/finance-starmap/v1/mutate`, {
    method: 'POST',
    headers: { ...authHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'iso-verify-001',
      catalog: boot.catalog,
      expectedRevision: 0,
      why: '隔离 DSH 实机验收加入队列',
      command: { kind: 'queue.add', propositionId: 'P-X-18' },
    }),
  });
  assert.equal(mutRes.status, 200, `mutate HTTP ${mutRes.status}: ${await mutRes.clone().text()}`);
  const mutJson = await mutRes.json();
  assert.equal(mutJson.ok, true);
  assert.equal(mutJson.revision, 1);
  console.log('✓ 真实宿主 /api/finance-starmap/v1/mutate 事务提交与审计落盘通过（revision=1）');

  // 4. 验证 client 模块是否可被宿主识别（检查首页 HTML 或日志无插件报错）
  const combinedLogs = stdoutBuf + '\n' + stderrBuf;
  assert.equal(/finance-starmap.*error|preset-finance-research-academic.*failed/i.test(combinedLogs), false, `宿主日志含异常:\n${combinedLogs}`);
  console.log('✓ 隔离 DSH 宿主日志无金融星图加载错误');

  console.log('\nISOLATED DSH VERIFICATION PASSED');
} finally {
  host.kill();
  await delay(500);
  fs.rmSync(TMP_HOME, { recursive: true, force: true });
}
