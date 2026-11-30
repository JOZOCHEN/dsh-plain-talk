var fs = require('fs');

// 第 4 轮盲测结果复盘：用户把 incident-report 和 data-report 两题投给了 base，
// 只把 agent-partial 投给 v5。这里量化两臂在"报告类"输出上的风格差异，找可执行线索。
var d = JSON.parse(fs.readFileSync('test/assess-stage2.json', 'utf8'));
var rows = d.rows.filter(function (r) { return !r.failed; });
var arms = d.summary.protocol.versions;

function usable(r) { return r.chars >= 150 && r.lines >= 4; }
function mid(sid, arm) {
  var xs = rows.filter(function (r) { return r.sid === sid && r.version === arm && usable(r); });
  xs.sort(function (a, b) { return a.chars - b.chars; });
  return xs[Math.floor((xs.length - 1) / 2)];
}

function feat(t) {
  var lines = t.trim().split('\n');
  var bullets = lines.filter(function (l) { return /^\s*([-*•]|\d+[.、)])\s/.test(l); }).length;
  var bold = (t.match(/\*\*[^*]+\*\*/g) || []).length;
  var headers = (t.match(/^#{1,6}\s/gm) || []).length;
  var paras = t.trim().split(/\n{2,}/).length;
  var semi = (t.match(/；|;/g) || []).length;
  var sentences = t.split(/[。！？!?.]/).filter(function (s) { return s.trim().length > 0; }).length;
  var cjk = (t.match(/[\u4e00-\u9fff]/g) || []).length;
  return {
    chars: t.length,
    lines: lines.length,
    bullets: bullets,
    bold: bold,
    headers: headers,
    paras: paras,
    semi: semi,
    sentPerLine: +(sentences / Math.max(1, lines.length)).toFixed(2),
    cjkRatio: +(cjk / Math.max(1, t.length)).toFixed(2),
  };
}

var out = [];
['agent-partial', 'incident-report', 'data-report'].forEach(function (sid) {
  [arms[0], arms[1]].forEach(function (arm) {
    var r = mid(sid, arm);
    if (!r) { out.push(sid + ' ' + arm + ' NONE'); return; }
    out.push(sid.padEnd(16) + ' ' + String(arm).padEnd(9) + ' ' + JSON.stringify(feat(r.text)));
  });
});
fs.writeFileSync('test/_round4-style.txt', out.join('\n'), 'utf8');
console.log(out.join('\n'));
