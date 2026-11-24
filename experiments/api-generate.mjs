// 直接调用模型推理接口：实验臂正文作系统提示，真实请求作任务输入，脚本负责接收/保存/校验
// 用法：node experiments/api-generate.mjs [--only arm/scenario] [--model deepseek-chat] [--dry]
//
// 两条系统消息：
//   1) 共享事实约束（所有臂完全相同，属于实验上下文，不属于任何一臂的正文）
//   2) 该臂正文（逐字节来自 dsh/styles.js 或 dsh/rules.js，本脚本不做任何改写）
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import crypto from 'node:crypto';

const arg = (name, def = '') => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
};

const MODEL = arg('model', 'deepseek-chat');
const OUT_DIR = 'experiments/api-out';
const TEMP = 0.3;
const MAX_TOKENS = 1600;

// 事先约定的共享事实底线：只约束"不许编"，不涉及表达风格
const SHARED_FACTS = `仅根据已提供的信息和实际执行记录汇报。不得编造事实、数据、执行结果或验证状态，不得遗漏影响用户判断的重要失败、风险和限制。
如果某项信息没有提供，就说明它没有提供，不要把不确定或未执行的事情写成已完成。`;

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

function readKey() {
  const file = path.join(os.homedir(), '.dsh', '.credentials.yaml');
  const text = fs.readFileSync(file, 'utf8');
  const m = text.match(/^\s*DEEPSEEK_API_KEY:\s*(\S+)\s*$/m);
  if (!m) throw new Error('credentials 里没有 DEEPSEEK_API_KEY');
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
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + key,
          'Content-Length': Buffer.byteLength(data),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode + ': ' + raw.slice(0, 300)));
          try {
            resolve(JSON.parse(raw));
          } catch {
            reject(new Error('bad json: ' + raw.slice(0, 200)));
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

const records = JSON.parse(fs.readFileSync('experiments/requests.json', 'utf8'));
const only = arg('only', '');
const targets = only ? records.filter((r) => r.arm + '/' + r.scenario === only) : records;
if (!targets.length) throw new Error('没有匹配的实验项: ' + only);

const dry = process.argv.includes('--dry');
const key = dry ? null : readKey();
const log = [];

for (const r of targets) {
  const full = fs.readFileSync(r.requestFile, 'utf8');
  const sep = '\n\n---\n\n';
  const idx = full.indexOf(sep);
  if (idx < 0) throw new Error('请求文件缺少分隔符: ' + r.requestFile);
  const armBody = full.slice(0, idx);
  const rest = full.slice(idx + sep.length);
  const cut = rest.lastIndexOf('\n\n只输出');
  const user = cut > 0 ? rest.slice(0, cut) : rest;
  if (user.trim().length < 8) throw new Error('用户请求为空: ' + r.requestFile);

  const meta = {
    arm: r.arm,
    scenario: r.scenario,
    armBodySha: sha(armBody),
    userSha: sha(user),
    armBodyChars: armBody.length,
    userChars: user.length,
  };

  if (dry) {
    log.push({ ...meta, dry: true });
    console.log(JSON.stringify(log[log.length - 1]));
    continue;
  }

  const res = await post(
    {
      model: MODEL,
      temperature: TEMP,
      max_tokens: MAX_TOKENS,
      messages: [
        { role: 'system', content: SHARED_FACTS },
        { role: 'system', content: armBody },
        { role: 'user', content: user },
      ],
    },
    key
  );

  const text = (res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content) || '';
  const dir = path.join(OUT_DIR, r.arm);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, r.scenario + '.md'), text, 'utf8');

  const entry = {
    ...meta,
    chars: text.length,
    modelRequested: MODEL,
    modelReported: res.model,
    usage: res.usage,
    finish: res.choices && res.choices[0] && res.choices[0].finish_reason,
    temp: TEMP,
  };
  log.push(entry);
  console.log(JSON.stringify(entry));
}

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const l of log) fs.appendFileSync(path.join(OUT_DIR, 'run-log.jsonl'), JSON.stringify(l) + '\n');
console.log(JSON.stringify({ wrote: log.length, model: MODEL, temp: TEMP, sharedFactsSha: sha(SHARED_FACTS) }, null, 2));
