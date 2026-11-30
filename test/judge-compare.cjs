var fs = require('fs');

var d = JSON.parse(fs.readFileSync('test/assess-stage1b.json', 'utf8'));
var rows = d.rows.filter(function (r) { return !r.failed; });
var arms = d.summary.protocol.versions;

// 判据 v1（原版，范围过窄）：只认固定词
function v1(text) {
  return {
    result: /结论|结果|完成|失败|回滚|降到|升到|%/.test(text),
    status: /已验证|未验证|没法|不能|尚未|暂时/.test(text),
    remain: /遗留|还剩|还需要|待|下一步|请.*决定|需要你/.test(text),
  };
}

// 判据 v2：把"等价说法"纳入 —— 报告四要素看语义，不是看关键词
function v2(text) {
  return {
    result: /结论|结果|完成|未完成|失败|回滚|恢复|降到|升到|%|状态|目前|现在|进行中|跑完|通过|不通过|变成|已改|已改完|已上线|已部署/.test(text),
    status: /已验证|未验证|无法验证|没法|不能|尚未|暂时|未测|不确定|未确认|只在本地|仅.*测试|没.*验证|跑过/.test(text),
    remain: /遗留|还剩|还需要|待|下一步|请.*决定|需要你|需要补充|需要确认|需要提供|你来定|你决定|请你|待定|未定位|还没定位|根因.*没|没.*定位|需.*确认|要你拍板/.test(text),
  };
}

function elements(sample, judge) {
  var j = judge(sample.text);
  return { result: j.result, status: j.status, remain: j.remain, n: Number(j.result) + Number(j.status) + Number(j.remain) };
}

// 用同一批文本重新打分，两套判据各算一次"新版不更差"
function evaluate(judge) {
  var out = { notWorse: 0, improved: 0, total: 0, lostElements: 0 };
  var pairs = [];
  for (var qi = 0; qi < 12; qi++) {
    for (var rep = 1; rep <= 3; rep++) {
      var a = rows.filter(function (r) { return r.qi === qi && r.rep === rep && r.version === arms[0]; })[0];
      var b = rows.filter(function (r) { return r.qi === qi && r.rep === rep && r.version === arms[1]; })[0];
      if (!a || !b) continue;
      var ea = elements(a, judge);
      var eb = elements(b, judge);
      var comp = eb.n - ea.n;
      var ok = comp >= 0;
      out.total++;
      if (ok) out.notWorse++;
      if (comp > 0) out.improved++;
      if (comp < 0) out.lostElements++;
      pairs.push({ qi: qi, rep: rep, comp: comp, a: ea.n, b: eb.n });
    }
  }
  out.rate = +(out.notWorse / out.total).toFixed(3);
  return { summary: out, pairs: pairs };
}

var r1 = evaluate(v1);
var r2 = evaluate(v2);

fs.writeFileSync('test/judge-compare.json', JSON.stringify({
  v1: r1.summary,
  v2: r2.summary,
  perQuestionV2: (function () {
    var qs = {};
    r2.pairs.forEach(function (p) {
      if (!qs[p.qi]) qs[p.qi] = { n: 0, ok: 0, comp: 0, sid: rows.filter(function (r) { return r.qi === p.qi; })[0].sid };
      qs[p.qi].n++;
      if (p.comp >= 0) qs[p.qi].ok++;
      qs[p.qi].comp += p.comp;
    });
    return qs;
  })(),
}, null, 1), 'utf8');

console.log('v1 ' + JSON.stringify(r1.summary));
console.log('v2 ' + JSON.stringify(r2.summary));
