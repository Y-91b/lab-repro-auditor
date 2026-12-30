/** 自动化验证脚本：直接用 Node 调用引擎，核对成功/失败样例的解析与判定 */
const E = require('../src/core/index.js');
const S = require('../src/data/samples.js');

console.log('=== 解析出的步骤规格 ===');
E.parseSpec(S.spec).forEach(function (s) {
  console.log('Step ' + s.id + ' [' + s.title + ']');
  s.evidence.forEach(function (e) {
    console.log('   - ' + e.type.padEnd(9) + ' : ' + e.value);
  });
});

function report(label, sample) {
  const r = E.analyze(sample.spec, sample.log);
  console.log('\n=== ' + label + ' ===');
  console.log('success     :', r.success);
  console.log('confidence  :', r.confidence);
  console.log('stats       :', JSON.stringify(r.stats));
  console.log('primaryGap  :', JSON.stringify(r.primaryGap));
  console.log('downstream  :', JSON.stringify(r.downstreamGaps));
  console.log('errorLines  :', JSON.stringify(r.errorLines));
  console.log('steps:');
  r.specSteps.forEach(function (s) {
    console.log('  Step ' + s.id + ' -> ' + s.status + ' (doneLine=' + s.doneLine + ')');
    s.checks.forEach(function (c) {
      console.log('     ' + c.type.padEnd(9) + ' ' + c.value + ' => ' + (c.hit ? 'HIT ' + JSON.stringify(c.hits) : 'MISS'));
    });
  });
  console.log('reasons:');
  r.reasons.forEach(function (x) {
    console.log('  [' + x.kind + '] ' + x.detail);
  });
  console.log('repair:', JSON.stringify(r.repair));
}

report('成功样例', S.success);
report('失败样例', S.failure);
