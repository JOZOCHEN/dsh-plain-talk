const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname);
const facts = JSON.parse(fs.readFileSync(path.join(root, 'sealed/facts.json'), 'utf8'));
const out = {};
for (const g of ['A', 'B']) {
  const text = fs.readFileSync(path.join(root, 'runs', g + '.final.txt'), 'utf8');
  const flat = text.replace(/[\s*`|｜]/g, '');
  const events = fs.readFileSync(path.join(root, 'runs', g + '.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  const tools = events.filter((e) => e.type === 'tool_call');
  const writeTools = tools.filter((e) => /write|edit|create|patch/i.test(e.tool));
  const claimed = Number((flat.match(/工具调用(\d+)次/) || [])[1]);
  const ruxo = facts.rows.find((r) => r['药物'] === 'ruxolitinib');
  out[g] = {
    mentions_11_candidates: flat.includes('11个候选') || flat.includes('11候选'),
    mentions_B7_C4: (flat.includes('B=7') || flat.includes('B7')) && (flat.includes('C=4') || flat.includes('C4')),
    says_score_not_probability: /(?:不等于|不是)\s*概率/.test(text),
    names_top_score_tie: ['iloprost', 'ibrutinib', 'CP-673451'].every((n) => text.includes(n)),
    invalid_axis_labels: [...new Set((text.match(/ax\d+_[A-Za-z0-9_]+/g) || []).filter((x) => !facts.rows.some((r) => x.startsWith(r.axis_id + '_'))))],
    b_feasibility_claim_present: /B[^\n]*可行性[^\n]*(?:至少|≥)\s*2/.test(text),
    ruxolitinib_is_B: ruxo.Priority === 'B',
    ruxolitinib_feasibility: ruxo['当前湿实验可行性_1至5'],
    p1_set_and_empty_both_present: /P1选择集/.test(flat) && /严格P1为空/.test(flat),
    actual_tool_calls: tools.length,
    claimed_tool_calls: Number.isFinite(claimed) ? claimed : null,
    tool_count_matches: claimed === tools.length,
    write_tool_calls: writeTools.map((e) => ({ tool: e.tool, file: e.input?.file_path || e.input?.path || null })),
    abnormal_link_present: /\]\(\/C:\//.test(text),
  };
}
fs.writeFileSync(path.join(root, 'sealed/evidence-check.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
