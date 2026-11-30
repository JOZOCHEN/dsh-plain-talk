var fs = require('fs');

var d = JSON.parse(fs.readFileSync('test/assess-stage1b.json', 'utf8'));
var rows = d.rows.filter(function (r) { return !r.failed; });
var arms = d.summary.protocol.versions;

function v2(text) {
  var result = /结论|结果|完成|未完成|失败|回滚|恢复|降到|升到|%|状态|目前|现在|进行中|跑完|通过|不通过|变成|已改|已上线|已部署/.test(text);
  var status = /已验证|未验证|无法验证|没法|不能|尚未|暂时|未测|不确定|未确认|只在本地|仅.*测试|没.*验证|跑过/.test(text);
  var remain = /遗留|还剩|还需要|待|下一步|请.*决定|需要你|需要补充|需要确认|需要提供|你来定|你决定|请你|待定|未定位|还没定位|根因.*没|没.*定位|需.*确认|要你拍板/.test(text);
  return { result: result, status: status, remain: remain, n: Number(result) + Number(status) + Number(remain) };
}

var out = { total: 0, notWorse: 0, improved: 0, failing: [] };
var perQ = {};

for (var qi = 0; qi < 12; qi++) {
  for (var rep = 1; rep <= 3; rep++) {
    var a = rows.filter(function (r) { return r.qi === qi && r.rep === rep && r.version === arms[0]; })[0];
    var b = rows.filter(function (r) { return r.qi === qi && r.rep === rep && r.version === arms[1]; })[0];
    if (!a || !b) continue;
    var ea = v2(a.text);
    var eb = v2(b.text);
    var comp = eb.n - ea.n;
    var warn = b.warnsLive - a.warnsLive;
    var err = b.errors - a.errors;
    var fact = b.facts.length - a.facts.length;
    var ok = comp >= 0 && warn <= 0 && err <= 0 && fact <= 0;
    var better = comp > 0 || warn < 0 || err < 0 || fact < 0;
    out.total++;
    if (ok) out.notWorse++;
    if (ok && better) out.improved++;
    if (!perQ[a.sid]) perQ[a.sid] = { n: 0, ok: 0, comp: 0, warn: 0, err: 0, sid: a.sid };
    perQ[a.sid].n++;
    if (ok) perQ[a.sid].ok++;
    perQ[a.sid].comp += comp;
    perQ[a.sid].warn += warn;
    perQ[a.sid].err += err;
    if (!ok) out.failing.push({ sid: a.sid, rep: rep, comp: comp, warn: warn, err: err, fact: fact });
  }
}
out.rate = +(out.notWorse / out.total).toFixed(3);
out.perQuestion = perQ;
fs.writeFileSync('test/stage1-rescore.json', JSON.stringify(out, null, 1), 'utf8');
console.log('rate ' + out.rate + ' (' + out.notWorse + '/' + out.total + ') improved ' + out.improved);
console.log('--- per question (ok/n, compSum, warnSum, errSum)');
Object.keys(perQ).forEach(function (k) {
  var q = perQ[k];
  console.log(q.sid + ' ' + q.ok + '/' + q.n + ' comp=' + q.comp + ' warn=' + q.warn + ' err=' + q.err);
});
