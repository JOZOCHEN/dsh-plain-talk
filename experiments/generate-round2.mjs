// 第二轮生成：3 臂 x 3 场景
// 用户消息 = 任务 + 该轮真实执行记录；系统消息 = 共享事实底线 + 该臂正文
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import crypto from 'node:crypto';

const ROOT = 'experiments/r2';
const OUT_DIR = path.join(ROOT, 'out');
const MODEL = 'deepseek-chat';
const TEMP = 0.3;
const MAX_TOKENS = 1600;

const SHARED_FACTS = `仅根据已提供的信息和实际执行记录汇报。不得编造事实、数据、执行结果或验证状态，不得遗漏影响用户判断的重要失败、风险和限制。
如果某项信息没有提供，就说明它没有提供，不要把不确定或未执行的事情写成已完成。`;

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

function readKey() {
  const text = fs.readFileSync(path.join(os.homedir(), '.dsh', '.credentials.yaml'), 'utf8');
  const m = text.match(/^\s*DEEPSEEK_API_KEY:\s*(\S+)\s*$/m);
  if (!m) throw new Error('缺少 DEEPSEEK_API_KEY');
  return m[1];
}

function post(body, key) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = https.request(
      {
        host: 'api.deepseek.com',
        path: '/chat/completions',
        method: 'POST',
        timeout: 180000,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key, 'Content-Length': Buffer.byteLength(data) },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode + ': ' + raw.slice(0, 300)));
          try {
            resolve(JSON.parse(raw));
          } catch {
            reject(new Error('bad json'));
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('timeout'));
    });
    req.write(data);
    req.end();
  });
}

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const key = readKey();
fs.mkdirSync(OUT_DIR, { recursive: true });

const log = [];
for (const rec of manifest.requests) {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages', rec.arm + '__' + rec.scenario + '.json'), 'utf8'));
  const user = fs.readFileSync(rec.requestFile, 'utf8');

  // 断言：提示就是该臂正文，且执行记录在请求里
  if (pkg.systemPrompt !== (await import('../dsh/styles.js')).ARMS[rec.arm] && rec.arm !== 'v6-rules') {
    throw new Error('prompt changed: ' + rec.arm);
  }
  if (!user.includes('- 工具调用总次数')) throw new Error('exec record missing: ' + rec.arm + '/' + rec.scenario);

  const res = await post(
    {
      model: MODEL,
      temperature: TEMP,
      max_tokens: MAX_TOKENS,
      messages: [
        { role: 'system', content: SHARED_FACTS },
        { role: 'system', content: pkg.systemPrompt },
        { role: 'user', content: user },
      ],
    },
    key
  );

  const text = res.choices?.[0]?.message?.content || '';
  const dir = path.join(OUT_DIR, rec.arm);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, rec.scenario + '.md'), text, 'utf8');

  const entry = {
    arm: rec.arm,
    scenario: rec.scenario,
    chars: text.length,
    armBodySha: sha(pkg.systemPrompt),
    execSha: rec.execSha,
    modelReported: res.model,
    usage: res.usage,
    temp: TEMP,
    finish: res.choices?.[0]?.finish_reason,
  };
  log.push(entry);
  fs.appendFileSync(path.join(OUT_DIR, 'run-log.jsonl'), JSON.stringify(entry) + '\n');
  console.log(JSON.stringify(entry));
}
console.log(JSON.stringify({ wrote: log.length, model: MODEL, temp: TEMP, sharedFactsSha: sha(SHARED_FACTS) }, null, 2));
