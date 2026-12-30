/**
 * 回归基准：10 个确定性用例，覆盖自由文本/结构化规格、预处理、禁止项、依赖图、顺序提醒与幂等。
 * 说明：这是回归测试集，不是统计意义上的泛化评估集（见回答中的说明）。
 */
const E = require('../src/core/index.js');
const S = require('../src/data/samples.js');

const jsonSpec = JSON.parse(S.specJSON);
const marked = S.structured.log;

// 构造：去掉第 3 步编译区间（用旧二进制直接运行）
const missingCompile = marked.split('\n').filter(l => !/10:00:0[56]/.test(l)).join('\n');

// 构造：把第 3 步 EXIT 0 改为 EXIT 1
const exitOne = marked
  .replace('2026-12-25 10:00:06 ### EXIT 0', '2026-12-25 10:00:06 ### EXIT 1')
  .replace('-rwxr-xr-x 1 student student 15992 Dec 25 10:00 pipe_demo', 'gcc: error: pipe_demo.c: No such file');

// 构造：第 4 步先于第 1~3 步执行，但全部证据齐全
const step4Lines = marked.split('\n').filter(l => /### STEP 4 START|10:00:07/.test(l));
const restLines = marked.split('\n').filter(l => !/### STEP 4 START|10:00:07/.test(l));
const outOfOrder = step4Lines.concat([''], restLines).join('\n');

// 构造：把第 1 步设为幂等，并在日志末尾重复执行第 1 步
const idemSpec = JSON.parse(S.specJSON);
idemSpec.steps[0].idempotent = true;
const repeatStep1 = marked.split('\n').concat([
  '2026-12-25 10:00:10 ### STEP 1 START  # 检查编译环境',
  '2026-12-25 10:00:10 $ gcc --version',
  '2026-12-25 10:00:10 gcc (Ubuntu 11.4.0-1ubuntu1~22.04) 11.4.0',
  '2026-12-25 10:00:10 ### EXIT 0',
  '2026-12-25 10:00:10 ### STEP 1 END'
]).join('\n');

// 构造：heredoc 源码含预期输出字样，但程序从未运行
const heredocOnly = [
  '$ gcc --version',
  'gcc (Ubuntu 11.4.0-1ubuntu1~22.04) 11.4.0',
  "$ cat > pipe_demo.c << 'EOF'",
  '  printf("child pid=%d\\n", p); printf("parent received: %s\\n", buf);',
  'EOF',
  '-rw-r--r-- 1 student student 612 Dec 25 10:00 pipe_demo.c',
  '$ gcc -Wall -o pipe_demo pipe_demo.c',
  '-rwxr-xr-x 1 student student 15992 Dec 25 10:00 pipe_demo'
].join('\n');

const cases = [
  {
    name: '自由文本 · 成功样例', spec: S.success.spec, log: S.success.log,
    check: r => r.success === true && r.stats.failed === 0
  },
  {
    name: '自由文本 · 漏第 3 步编译', spec: S.failure.spec, log: S.failure.log,
    check: r => r.success === false && r.primaryGap && r.primaryGap.id === 3
  },
  {
    name: 'ANSI/时间戳 + error_rate 不误伤 forbidden', spec: S.success.spec, log: marked,
    check: r => r.success === true && r.stats.failed === 0
  },
  {
    name: 'JSON 规格 + 埋点日志', spec: S.specJSON, log: marked,
    check: r => r.success === true && r.mode === 'json' && r.hasMarkers === true
  },
  {
    name: 'JSON 规格 + 无埋点日志（exit 不适用）', spec: S.specJSON, log: S.success.log,
    check: r => r.success === true && r.mode === 'json'
  },
  {
    name: 'JSON 规格 + EXIT 1 编译失败', spec: S.specJSON, log: exitOne,
    check: r => r.success === false && r.primaryGap && r.primaryGap.id === 3
  },
  {
    name: '顺序颠倒但证据齐全 → 顺序提醒', spec: S.specJSON, log: outOfOrder,
    check: r => r.success === true && r.orderWarnings.length === 1 && r.orderWarnings[0].id === 4
  },
  {
    name: '依赖断裂（requires 未满足）', spec: S.specJSON, log: missingCompile,
    check: r => r.success === false && r.primaryGap.id === 3
      && r.reasons.some(x => x.kind === '依赖断裂')
  },
  {
    name: '幂等步骤重复执行不报顺序违规', spec: JSON.stringify(idemSpec), log: repeatStep1,
    check: r => r.success === true && r.orderWarnings.length === 0
  },
  {
    name: 'heredoc 含输出字样但程序未运行', spec: S.failure.spec, log: heredocOnly,
    check: r => r.success === false && r.specSteps.find(s => s.id === 4).ok === false
  }
];

let passed = 0;
cases.forEach(function (c, i) {
  const r = E.analyze(c.spec, c.log);
  const ok = c.check(r);
  if (ok) passed++;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + String(i + 1).padStart(2) + '. ' + c.name);
  if (!ok) {
    console.log('     success=' + r.success + ' failed=' + r.stats.failed
      + ' primaryGap=' + JSON.stringify(r.primaryGap)
      + ' orderWarnings=' + JSON.stringify(r.orderWarnings));
    r.reasons.forEach(x => console.log('     [' + x.kind + '] ' + x.detail));
  }
});
console.log('\n' + passed + '/' + cases.length + ' 通过');
process.exit(passed === cases.length ? 0 : 1);
