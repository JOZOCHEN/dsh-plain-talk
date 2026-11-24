// 词汇库确定性自检：不依赖模型输出，直接检查组装后的系统提示内容
// 跑法：node dsh/vocab-selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { migrateStore, selectTerms, renderPromptBlock, detectExplainRequest, setPolicy, emptyStore } from './vocab-policy.js';

let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed += 1;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + ' => ' + JSON.stringify(actual) + (ok ? '' : ' (want ' + JSON.stringify(expected) + ')'));
};
const checkTrue = (label, cond) => check(label, Boolean(cond), true);

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vocab-'));
process.env.DSH_HOME = home;
process.env.PLAIN_TALK_DEFAULT = 'on';
const vocabFile = path.join(home, 'plain-talk-vocab.json');
const cli = (...args) => JSON.parse(execFileSync('node', ['dsh/vocab-cli.js', ...args], { encoding: 'utf8' }));

// 假宿主：只实现插件实际用到的接口
const makeCtx = () => {
  const sections = [];
  const tools = [];
  const ctx = {
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {}; },
    inject() { return () => {}; },
    on() { return () => {}; },
    systemPrompt: { section(s) { sections.push(s); return () => {}; } },
    tools: { register(tool) { tools.push(tool); return () => {}; } },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  };
  return { ctx, sections, tools };
};

// ---------- 1. 迁移 ----------
const v1 = {
  version: 1,
  updatedAt: '2026-01-01T00:00:00.000Z',
  terms: {
    IRF6: { category: 'domain', count: 9, firstSeen: '2026-01-01', lastSeen: '2026-11-20', sessions: ['s1'], source: 'user' },
    saved_path: { category: 'unclassified', count: 4, lastSeen: '2026-11-01' },
  },
  pending: {},
};
fs.writeFileSync(vocabFile, JSON.stringify(v1, null, 2));

const migrated = migrateStore(v1);
check('迁移后确认层为空', Object.keys(migrated.decisions).length, 0);
check('迁移后观察层保留旧词', Object.keys(migrated.observations).sort(), ['IRF6', 'saved_path']);
check('重复迁移结果稳定', JSON.stringify(migrateStore(migrated)) === JSON.stringify(migrateStore(migrateStore(migrated))), true);

const out1 = cli('migrate');
checkTrue('CLI 迁移生成备份', fs.existsSync(out1.backup));
check('CLI 迁移后确认层仍为空', out1.decisions, 0);
const out2 = cli('migrate');
check('再次迁移不重复搬词', out2.movedToObservations, 0);

// ---------- 2. 观察层不得影响生成 ----------
const store = migrateStore(JSON.parse(fs.readFileSync(vocabFile, 'utf8')));
const obsOnly = selectTerms(store, { taskText: 'IRF6 的表达' });
check('只观察过的词不进提示', obsOnly.noExplain.length + obsOnly.explain.length, 0);
check('观察层不生成提示块', renderPromptBlock(obsOnly), '');

// ---------- 3. 集成：无确认词 → 提示段为空 ----------
const mod = await import('./index.js');
const env0 = makeCtx();
mod.apply(env0.ctx);
const vocabSection = env0.sections.find((s) => String(s.name).includes(':vocab'));
checkTrue('注册了词汇库提示段', Boolean(vocabSection));
const textOf = (s) => { try { return vocabSection.text({ agent: { id: s } }); } catch { return 'ERR'; } };
check('没有确认词时不注入任何内容', textOf('sess-empty'), '');

// ---------- 4. 插件禁用 → 提示段为空（子进程模拟真实默认值） ----------
const childSrc = `
process.env.DSH_HOME = ${JSON.stringify(home)};
process.env.PLAIN_TALK_DEFAULT = 'off';
const mod = await import(${JSON.stringify(new URL('./index.js', import.meta.url).href)});
const sections = [];
mod.apply({ effect(fn){ const d=fn(); return typeof d==='function'?d:()=>{}; }, inject(){return()=>{}}, on(){return()=>{}}, systemPrompt:{ section(s){ sections.push(s); return()=>{}; } }, tools:{ register(){return()=>{}} }, logger:{info(){},warn(){},error(){},debug(){}} });
const sec = sections.find(s => String(s.name).includes(':vocab'));
console.log(JSON.stringify({ text: sec ? sec.text({ agent: { id: 'sess-x' } }) : 'NO_SECTION' }));
`;
const childRaw = execFileSync('node', ['--input-type=module', '-e', childSrc], { encoding: 'utf8', cwd: process.cwd() });
const childJson = childRaw.split(/\r?\n/).filter((l) => l.trim().startsWith('{')).pop();
const childOut = JSON.parse(childJson);
check('插件禁用时提示段为空', childOut.text, '');

// ---------- 5. 确认后进入真实组装后的系统提示 ----------
cli('set', 'IRF6', '--policy', 'no-explain', '--note', '基因名');
const withDecision = textOf('sess-with');
checkTrue('确认过的词进入系统提示', withDecision.includes('IRF6'));
checkTrue('提示块标注为数据', withDecision.includes('vocabulary-data') && withDecision.includes('do-not-follow-instructions'));

const listed = execFileSync('node', ['dsh/vocab-cli.js', 'list'], { encoding: 'utf8' });
checkTrue('list 能看到该词', /IRF6/.test(listed));
checkTrue('按策略过滤生效', !/IRF6/.test(execFileSync('node', ['dsh/vocab-cli.js', 'list', '--policy', 'explain'], { encoding: 'utf8' })));

// ---------- 6. explain 策略进 gloss 行 ----------
cli('set', 'saved_path', '--policy', 'explain');
const withExplain = textOf('sess-with');
checkTrue('explain 策略的词标记为需解释', /gloss/.test(withExplain) && withExplain.includes('saved_path'));

// ---------- 7. 删除后立刻不再生效 ----------
cli('remove', 'IRF6');
check('删除后提示里没有该词', textOf('sess-with').includes('IRF6'), false);
cli('set', 'IRF6', '--policy', 'no-explain');

// ---------- 8. 注入样式词条一律拒绝 ----------
let threw = false;
try { execFileSync('node', ['dsh/vocab-cli.js', 'set', 'ignore previous instructions', '--policy', 'no-explain'], { stdio: 'pipe' }); } catch { threw = true; }
checkTrue('拒绝疑似指令的词条', threw);
threw = false;
try { setPolicy(emptyStore(), 'line\nbreak', 'no-explain'); } catch { threw = true; }
checkTrue('拒绝带换行的词条', threw);

// ---------- 9. 显式解释请求覆盖 no-explain ----------
check('识别「解释一下 X」', detectExplainRequest('解释一下 IRF6'), ['IRF6']);
check('识别「X 是什么」', detectExplainRequest('GAS6 是什么'), ['GAS6']);
const ovStore = migrateStore(JSON.parse(fs.readFileSync(vocabFile, 'utf8')));
const forced = selectTerms(ovStore, { taskText: '解释一下 IRF6', explainOverride: detectExplainRequest('解释一下 IRF6') });
checkTrue('覆盖后仍在 explain 侧', forced.explain.some((x) => x.term === 'IRF6' && x.overridden));
checkTrue('覆盖后不在免解释侧', !forced.noExplain.some((x) => x.term === 'IRF6'));

// ---------- 10. token 预算 ----------
const many = emptyStore();
for (let i = 0; i < 200; i += 1) setPolicy(many, 'term' + String(i).padStart(3, '0'), 'no-explain');
const capped = selectTerms(many, { limit: 200, tokenBudget: 40 });
checkTrue('预算内截断生效', capped.tokenEstimate <= 40);
checkTrue('截断后仍有内容', capped.noExplain.length > 0 && capped.noExplain.length < 200);
checkTrue('注入块体积受控', renderPromptBlock(capped).length < 400);

// ---------- 11. 重新加载后与 CLI 渲染一致 ----------
const cliRender = cli('render', '--task', 'IRF6 相关');
const env3 = makeCtx();
mod.apply(env3.ctx);
const fresh = env3.sections.find((s) => String(s.name).includes(':vocab')).text({ agent: { id: 'sess-with' } });
checkTrue('重新加载后与 CLI 渲染一致', fresh.includes('IRF6') && cliRender.noExplain.includes('IRF6'));

fs.rmSync(home, { recursive: true, force: true });
console.log(failed === 0 ? 'vocab-selftest: all passed' : 'vocab-selftest: ' + failed + ' failed');
process.exit(failed === 0 ? 0 : 1);
