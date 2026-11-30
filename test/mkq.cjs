var fs = require('fs');
var map = JSON.parse(fs.readFileSync('test/round4-map.json', 'utf8'));
var d = JSON.parse(fs.readFileSync('test/assess-stage2.json', 'utf8'));
var rows = d.rows.filter(function (r) { return !r.failed; });
var arms = d.summary.protocol.versions;

var src = fs.readFileSync('test/assess.mjs', 'utf8');
var P = {};
var re = /\['([a-z-]+)',\s*'([^']*)'/g;
var m;
while ((m = re.exec(src)) !== null) if (!P[m[1]]) P[m[1]] = m[2];

function usable(r) { return r.chars >= 150 && r.lines >= 4; }
function pick(sid, arm) {
  var xs = rows.filter(function (r) { return r.sid === sid && r.version === arm && usable(r); });
  xs.sort(function (a, b) { return a.chars - b.chars; });
  return xs[Math.floor((xs.length - 1) / 2)];
}

map.forEach(function (it) {
  var base = pick(it.sid, arms[0]);
  var v5 = pick(it.sid, arms[1]);
  var swap = it.A === 'v5';
  var A = swap ? v5 : base;
  var B = swap ? base : v5;
  var txt = 'Q' + it.n + ': ' + P[it.sid] + '\n\n---- A ----\n' + A.text.trim() + '\n\n---- B ----\n' + B.text.trim() + '\n';
  fs.writeFileSync('test/q' + it.n + '.txt', txt, 'utf8');
  console.log('q' + it.n + ' chars ' + txt.length);
});