var fs = require('fs');

var d = JSON.parse(fs.readFileSync('test/assess-stage2.json', 'utf8'));
var rows = d.rows.filter(function (r) { return !r.failed; });
var arms = d.summary.protocol.versions;

var src = fs.readFileSync('test/assess.mjs', 'utf8');
var PROMPTS = {};
var re = /\['([a-z-]+)',\s*'([^']*)'/g;
var mm;
while ((mm = re.exec(src)) !== null) if (!PROMPTS[mm[1]]) PROMPTS[mm[1]] = mm[2];

function usable(r) { return r.chars >= 150 && r.lines >= 4; }
function rep(sid, arm) {
  var xs = rows.filter(function (r) { return r.sid === sid && r.version === arm && usable(r); });
  if (!xs.length) return null;
  xs.sort(function (a, b) { return a.chars - b.chars; });
  return xs[Math.floor((xs.length - 1) / 2)];
}

// 本轮只出 3 对，控制篇幅；A/B 交替摆放
var PICK = ['agent-partial', 'incident-report', 'data-report'];
var blocks = [];
var map = [];
PICK.forEach(function (sid, i) {
  var base = rep(sid, arms[0]);
  var v5 = rep(sid, arms[1]);
  if (!base || !v5) return;
  var swap = i % 2 === 1;
  var A = swap ? v5 : base;
  var B = swap ? base : v5;
  map.push({ n: i + 1, sid: sid, A: swap ? 'v5' : 'base', B: swap ? 'base' : 'v5' });
  blocks.push('Q' + (i + 1) + ': ' + (PROMPTS[sid] || sid));
  blocks.push('---- A ----');
  blocks.push(A.text.trim());
  blocks.push('---- B ----');
  blocks.push(B.text.trim());
  blocks.push('');
});
fs.writeFileSync('test/round4-pairs.txt', blocks.join('\n'), 'utf8');
fs.writeFileSync('test/round4-map.json', JSON.stringify(map, null, 1), 'utf8');
console.log('pairs ' + PICK.length + ' bytes ' + fs.statSync('test/round4-pairs.txt').size);
