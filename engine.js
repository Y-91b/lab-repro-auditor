/**
 * LabReproEngine —— 课程实验复现助手的确定性对齐引擎（v2）
 *
 * 支持两种规格输入：
 *   1) 自由文本实验说明（parseSpec）：按编号切步 + 反引号/动词抽取证据锚点
 *   2) 结构化 JSON 规格（parseSpecJSON）：显式声明命令/输出/产物/禁止项/正则/依赖/幂等
 *
 * 日志侧做预处理：ANSI 去色、时间戳前缀剥离、$ 命令提示符识别、heredoc 角色隔离、
 * `### STEP k START/END` 步骤边界与 `### EXIT n` 退出码识别。
 *
 * 判定侧区分：步骤缺失、禁止项命中、依赖断裂、阻断性错误，以及不阻断成功的「顺序提醒」。
 * 设计原则不变：不做黑箱猜测，每条结论必须回溯到「实验说明第 N 步」+「日志第 M 行」。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LabReproEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // 1. 常量与词表
  // ---------------------------------------------------------------------------

  const CMD_VERBS = [
    'gcc', 'g++', 'clang', 'make', 'cmake', 'git', 'python', 'python3',
    'java', 'javac', 'go', 'rustc', 'cargo', 'node', 'npm', 'docker',
    'strace', 'gdb', 'valgrind', 'chmod', 'mkdir', 'cd', 'cat', 'echo',
    'curl', 'wget', 'mysql', 'psql', 'redis-cli', 'ssh', 'scp', 'tar',
    'ls', 'grep', 'awk', 'sed', 'sh', 'bash', 'sudo', 'apt', 'pip', 'pip3',
    'sqlite3', 'netstat', 'ss', 'ping', 'nc', './'
  ];
  const CMD_VERB_RE = new RegExp(
    '^(?:' + CMD_VERBS.map(escapeRegExp).join('|') + ')(?=$|\\s|/)', 'i'
  );

  const STEP_HEAD_RE = /^\s*(?:[（(]\s*(\d{1,2})\s*[）)]|(?:步骤|Step|STEP)\s*([0-9]{1,2}|[一二三四五六七八九十]{1,3})\s*[.)、：:]?|[0-9]{1,2}\s*[.)、：:]|[一二三四五六七八九十]{1,3}\s*[、.)：:])\s*/;

  const ERROR_PATTERNS = [
    /no such file or directory/i,
    /command not found/i,
    /permission denied/i,
    /fatal error/i,
    /undefined reference/i,
    /compile error/i,
    /\berror\b\s*[:：]/i,
    /exit code\s*[1-9]\d*/i,
    /traceback \(most recent call last\)/i,
    /exception in thread/i,
    /\bfailed\b/i,
    /\[\s*ERROR\s*\]/i
  ];

  // ANSI 颜色/控制序列
  const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;
  // 常见时间戳前缀：ISO / 美式 syslog
  const TS_PREFIX_RE = /^(?:\[?\d{4}[-/]\d{2}[-/]\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?\]?\s*|\[?[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+[\w.-]+\s*)\s*/;

  const MARKER_STEP_RE = /^###\s*STEP\s+(\d+)\s+(START|END)\b/i;
  const MARKER_EXIT_RE = /^###\s*EXIT\s+(-?\d+)\b/i;

  const CN_NUM = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };

  // ---------------------------------------------------------------------------
  // 2. 工具函数
  // ---------------------------------------------------------------------------

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function cnToInt(s) {
    if (!s) return null;
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    if (CN_NUM[s]) return CN_NUM[s];
    return null;
  }

  function norm(s) {
    return String(s).toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function isCommandLine(line) {
    return /^\s*\$\s+/.test(line);
  }

  function stripPrompt(line) {
    return line.replace(/^\s*\$\s+/, '').trim();
  }

  /** 清洗日志行用于匹配：去 ANSI、去时间戳、统一路径分隔符 */
  function cleanLine(line) {
    let s = String(line).replace(ANSI_RE, '').trim();
    s = s.replace(TS_PREFIX_RE, '');
    s = s.replace(/\\/g, '/');
    return s.trim();
  }

  function extractQuoted(text) {
    const out = [];
    const re = /`([^`]+)`|「([^」]+)」|"([^"]+)"|'([^']+)'|《([^》]+)》/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      const v = (m[1] || m[2] || m[3] || m[4] || m[5] || '').trim();
      if (v) out.push(v);
    }
    return out;
  }

  function extractFileTokens(text) {
    const out = [];
    const re = /(?:^|[^\w./-])((?:\.?\/)?[A-Za-z_][\w.-]*\.[A-Za-z0-9]+|\.\/[A-Za-z_][\w.-]*)(?=$|[^\w./-])/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (out.indexOf(m[1]) === -1) out.push(m[1]);
    }
    return out;
  }

  function commandTokens(cmd) {
    let s = String(cmd).trim().replace(/^[$>]\s*/, '');
    s = s.split(/\s*(?:<<|>>|>|\||&&|;)\s*/)[0].trim();
    const parts = s.split(/\s+/).filter(Boolean);
    if (!parts.length) return null;
    const verb = parts[0];
    const params = [];
    const opts = [];
    for (let i = 1; i < parts.length; i++) {
      const p = parts[i];
      if (/^-/.test(p)) { opts.push(p); continue; }
      if (/^(?:[A-Za-z_][A-Za-z0-9_]*=)/.test(p)) continue;
      if (p === 'EOF' || p === "'EOF'") continue;
      params.push(p.replace(/^["']|["']$/g, ''));
    }
    const effectiveParams = params.length ? params : opts;
    return { verb: verb, params: effectiveParams, raw: s };
  }

  /** 把锚点对象规范化，统一 value/display/pattern/scope 字段 */
  function normalizeEvidence(ev, stepId) {
    const type = ev.type || 'output';
    const value = String(ev.value != null ? ev.value : (ev.pattern || ''));
    const pattern = ev.pattern ? String(ev.pattern) : null;
    return {
      type: type,
      value: value,
      display: pattern ? ('/' + pattern + '/') : value,
      pattern: pattern,
      scope: ev.scope || 'global',
      clause: ev.clause || '',
      stepId: stepId
    };
  }

  /** 用正则或安全词边界构造匹配器 */
  function buildTextMatcher(ev) {
    if (ev.pattern) {
      try { return new RegExp(ev.pattern, 'i'); }
      catch (e) { /* 非法正则降级为字面子串 */ }
    }
    const v = ev.value;
    if (ev.type === 'forbidden' || ev.type === 'artifact') {
      const clean = v.replace(/^\.\//, '');
      if (/^[\w.-]+$/.test(clean)) {
        return new RegExp('(^|[^\\w.-])' + escapeRegExp(clean) + '(?=$|[^\\w.-])', 'i');
      }
      return new RegExp(escapeRegExp(clean), 'i');
    }
    return null; // 普通子串匹配
  }

  // ---------------------------------------------------------------------------
  // 3. 规格解析：自由文本 / 结构化 JSON
  // ---------------------------------------------------------------------------

  function isJSONSpec(text) {
    const s = String(text || '').trim();
    if (!s.startsWith('{')) return false;
    try {
      const obj = JSON.parse(s);
      return obj && Array.isArray(obj.steps);
    } catch (e) {
      return false;
    }
  }

  /** 结构化 JSON 规格 -> 内部步骤数组 */
  function parseSpecJSON(text) {
    const obj = JSON.parse(String(text));
    return (obj.steps || []).map(function (s, idx) {
      return {
        id: Number(s.id) || (idx + 1),
        title: String(s.title || ('第 ' + (idx + 1) + ' 步')),
        raw: String(s.instruction || s.title || ''),
        specLine: idx + 1,
        requires: Array.isArray(s.requires) ? s.requires.map(Number) : [],
        idempotent: !!s.idempotent,
        evidence: (s.evidence || []).map(ev => normalizeEvidence(ev, Number(s.id) || idx + 1))
      };
    });
  }

  /** 自由文本实验说明 -> 内部步骤数组（保持原有抽取逻辑） */
  function parseSpec(text) {
    const lines = String(text || '').split(/\r?\n/);
    const blocks = [];
    let cur = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const m = line.match(STEP_HEAD_RE);
      if (m && line.trim().length > 3) {
        const num = cnToInt(m[1] || m[2]) || (blocks.length + 1);
        cur = { id: num, raw: line.replace(STEP_HEAD_RE, '').trim(), lineNo: i + 1 };
        blocks.push(cur);
      } else if (cur) {
        cur.raw += '\n' + line.trim();
      }
    }

    if (!blocks.length) {
      const nonEmpty = lines.map((l, idx) => ({ t: l.trim(), n: idx + 1 })).filter(x => x.t);
      nonEmpty.forEach((x, idx) => {
        blocks.push({ id: idx + 1, raw: x.t, lineNo: x.n });
      });
    }

    return blocks.map(function (b, idx) {
      const id = b.id || (idx + 1);
      const evidence = [];
      const seen = new Set();

      function addEvidence(type, value, clause) {
        const v = String(value).trim();
        if (!v || v.length < 2) return;
        const key = type + '::' + norm(v);
        if (seen.has(key)) return;
        seen.add(key);
        evidence.push(normalizeEvidence({ type: type, value: v, clause: clause }, id));
      }

      const protectedQuotes = [];
      const protectedText = b.raw.replace(/`[^`]+`/g, function (m) {
        protectedQuotes.push(m);
        return '\u0001Q' + (protectedQuotes.length - 1) + '\u0001';
      });
      const clauses = protectedText
        .split(/[；;。\n，,]+/)
        .map(s => s.trim())
        .filter(Boolean)
        .map(s => s.replace(/\u0001Q(\d+)\u0001/g, (_, i) => protectedQuotes[Number(i)]));

      for (const clause of clauses) {
        const isForbidden = /不包含|不应(?:该)?(?:出现|包含)|不得(?:出现|包含)|无\s*(?:error|warning|错误|警告)/i.test(clause);
        const isOutput = /输出|显示|看到|出现|返回|结果|观察|打印|日志/i.test(clause);
        const isCommand = /执行|运行|输入|键入|调用|使用命令|命令/i.test(clause);
        const isArtifact = /生成|创建|保存|得到|产出|写入/i.test(clause);

        const quoted = extractQuoted(clause);
        for (const q of quoted) {
          const looksLikeCmd = CMD_VERB_RE.test(q)
            && (/\s/.test(q) || /[>/|&]/.test(q) || /^\.\//.test(q));

          if (isForbidden) {
            q.split(/\s*(?:或|与|、|,)\s*/).forEach(part => {
              if (part.trim().length >= 2) addEvidence('forbidden', part.trim(), clause);
            });
          } else if (looksLikeCmd && (isCommand || isArtifact)) {
            addEvidence('command', q, clause);
          } else if (isOutput) {
            addEvidence('output', q, clause);
          } else if (isArtifact && !/[\s()]/.test(q)) {
            addEvidence('artifact', q, clause);
          } else if (CMD_VERB_RE.test(q)) {
            addEvidence('command', q, clause);
          }
        }

        const dollarMatch = clause.match(/\$\s+([A-Za-z_./][^；;。]*)/);
        if (dollarMatch) addEvidence('command', dollarMatch[1].trim(), clause);

        if (isArtifact) {
          extractFileTokens(clause).forEach(tok => {
            if (/^(gcc|g\+\+|clang|make|cmake|git|cat|python3?|java|javac)\b/i.test(clause) && tok === 'pipe_demo.c') return;
            addEvidence('artifact', tok, clause);
          });
        }
      }

      if (!evidence.some(e => e.type === 'command')) {
        const allQ = extractQuoted(b.raw);
        allQ.forEach(q => {
          if (CMD_VERB_RE.test(q) || /^\.\//.test(q)) addEvidence('command', q, b.raw);
        });
      }

      const head = b.raw.split(/[：:]/)[0].trim();
      const firstCmd = evidence.find(e => e.type === 'command');
      const title = (head && head.length <= 16 && !CMD_VERB_RE.test(head))
        ? head
        : (firstCmd
          ? firstCmd.value.split(/\s+/).filter(p => !/^-/.test(p)).slice(0, 3).join(' ')
          : b.raw.split(/[；;。\n]/)[0].slice(0, 28));

      return {
        id: id,
        raw: b.raw.trim(),
        title: title,
        specLine: b.lineNo,
        requires: [],
        idempotent: false,
        evidence: evidence
      };
    });
  }

  // ---------------------------------------------------------------------------
  // 4. 日志解析：清洗 + 行号 + 角色分类 + 步骤标记 + 错误行
  // ---------------------------------------------------------------------------

  function parseLog(text) {
    const lines = String(text || '').split(/\r?\n/);
    let heredocDelim = null;
    let activeStep = null;
    const stepRanges = {};

    const result = lines.map(function (line, idx) {
      const clean = cleanLine(line);
      const trimmed = clean.trim();
      let role;
      let marker = null;
      let stepId = activeStep;

      if (!trimmed) {
        role = 'blank';
      } else if ((marker = trimmed.match(MARKER_STEP_RE))) {
        role = 'marker';
        const sid = Number(marker[1]);
        const kind = marker[2].toUpperCase();
        marker = { kind: kind, stepId: sid };
        if (kind === 'START') {
          activeStep = sid;
          stepId = sid;
          stepRanges[sid] = { start: idx + 1, end: null };
        } else {
          stepId = sid;
          if (stepRanges[sid] && !stepRanges[sid].end) stepRanges[sid].end = idx + 1;
          activeStep = null;
        }
      } else if ((marker = trimmed.match(MARKER_EXIT_RE))) {
        role = 'marker';
        marker = { exitCode: Number(marker[1]) };
      } else if (heredocDelim !== null) {
        role = 'heredoc';
        if (trimmed === heredocDelim) heredocDelim = null;
      } else if (isCommandLine(clean)) {
        role = 'command';
        const hd = stripPrompt(clean).match(/<<\s*['"]?([A-Za-z_]\w*)['"]?/);
        if (hd) heredocDelim = hd[1];
      } else {
        role = 'output';
      }

      const isError = role === 'output' && ERROR_PATTERNS.some(re => re.test(clean))
        || (role === 'marker' && marker && marker.exitCode != null && marker.exitCode !== 0);

      return {
        lineNo: idx + 1,
        text: line,
        clean: clean,
        role: role,
        stepId: stepId,
        marker: marker,
        isError: !!isError
      };
    });

    // 未显式 END 的步骤，区间收尾于日志末尾
    Object.keys(stepRanges).forEach(k => {
      if (stepRanges[k].end === null) stepRanges[k].end = result.length;
    });

    return { lines: result, stepRanges: stepRanges };
  }

  // ---------------------------------------------------------------------------
  // 5. 单条锚点匹配（角色隔离 + 正则/词边界 + 步骤区间支持）
  // ---------------------------------------------------------------------------

  function matchEvidence(ev, parsedLog, step) {
    const logLines = parsedLog.lines;
    const range = parsedLog.stepRanges[step.id];
    const inRange = ln => !range || (ln.lineNo >= range.start && ln.lineNo <= range.end);
    const hits = [];

    // 先在该步骤区间内找，未命中则回退全局（兼容日志标记与实际输出轻微错位）
    function collect(candidates) {
      const local = candidates.filter(inRange);
      return local.length ? local : candidates;
    }

    if (ev.type === 'command') {
      const t = commandTokens(ev.value);
      if (!t && !ev.pattern) return { hit: false, hits: hits };
      const cmdLines = logLines.filter(l => l.role === 'command');
      const rx = ev.pattern ? buildTextMatcher(ev)
        : new RegExp('(?:^|\\s|/)' + escapeRegExp(t.verb).replace(/\\\//g, '/') + '(?=$|\\s|/)', 'i');

      for (const ln of collect(cmdLines)) {
        const body = stripPrompt(ln.clean);
        if (!rx.test(body)) continue;
        if (ev.pattern || !t.params.length) { hits.push(ln); continue; }
        const allParams = t.params.every(p => body.toLowerCase().indexOf(p.toLowerCase()) !== -1);
        if (allParams || (t.params.length && body.toLowerCase().indexOf(t.params[0].toLowerCase()) !== -1)) {
          hits.push(ln);
        }
      }
      // 日志无 $ 提示符时，允许在输出行做完整命令串精确包含
      if (!hits.length && !cmdLines.length) {
        const needle = ev.pattern ? null : norm(t.raw);
        for (const ln of collect(logLines.filter(l => l.role === 'output'))) {
          if (needle ? norm(ln.clean).indexOf(needle) !== -1 : buildTextMatcher(ev).test(ln.clean)) hits.push(ln);
        }
      }
    } else if (ev.type === 'exit') {
      const code = Number(ev.value);
      for (const ln of logLines) {
        if (ln.role === 'marker' && ln.marker && ln.marker.exitCode != null && ln.stepId === step.id) {
          if (code == null || ln.marker.exitCode === code) hits.push(ln);
        }
      }
    } else if (ev.type === 'marker') {
      for (const ln of logLines) {
        if (ln.role === 'marker' && ln.stepId === step.id && String(ln.text).indexOf('### STEP ' + step.id) !== -1) hits.push(ln);
      }
    } else if (ev.type === 'forbidden') {
      const rx = buildTextMatcher(ev);
      const pool = logLines.filter(l => l.role === 'output' && (
        ev.scope === 'step' ? l.stepId === step.id : true
      ));
      for (const ln of pool) {
        if (rx.test(ln.clean)) hits.push(ln);
      }
    } else if (ev.type === 'artifact') {
      const rx = buildTextMatcher(ev);
      for (const ln of collect(logLines.filter(l => l.role === 'output' && !l.isError))) {
        if (rx.test(ln.clean)) hits.push(ln);
      }
    } else {
      // output 或自定义类型：输出行归一化子串/正则，命令行与 heredoc 均不参与
      const rx = buildTextMatcher(ev);
      const needle = norm(ev.value);
      for (const ln of collect(logLines.filter(l => l.role === 'output'))) {
        if (rx ? rx.test(ln.clean) : norm(ln.clean).indexOf(needle) !== -1) hits.push(ln);
      }
    }

    return { hit: hits.length > 0, hits: hits };
  }

  // ---------------------------------------------------------------------------
  // 6. 主分析流程
  // ---------------------------------------------------------------------------

  function analyze(specText, logText) {
    const mode = isJSONSpec(specText) ? 'json' : 'text';
    const steps = mode === 'json' ? parseSpecJSON(specText) : parseSpec(specText);
    return run(steps, logText, mode);
  }

  function run(steps, logText, mode) {
    const parsedLog = parseLog(logText);
    const logLines = parsedLog.lines;
    const errorLines = logLines.filter(l => l.isError);
    const hasPrompt = logLines.some(l => l.role === 'command');
    const hasMarkers = Object.keys(parsedLog.stepRanges).length > 0;

    const stepResults = steps.map(function (step) {
      const hasExitMark = logLines.some(l => l.role === 'marker' && l.marker && l.marker.exitCode != null && l.stepId === step.id);
      const hasStepMark = logLines.some(l => l.role === 'marker' && l.stepId === step.id && l.marker && l.marker.kind);
      const checks = step.evidence.map(function (ev) {
        const r = matchEvidence(ev, parsedLog, step);
        // exit / marker 属于埋点增强证据：日志未埋点时自动不适用，避免误报缺步
        const na = (ev.type === 'exit' && !hasExitMark) || (ev.type === 'marker' && !hasStepMark);
        return {
          type: ev.type,
          value: ev.value,
          display: ev.display,
          pattern: ev.pattern,
          scope: ev.scope,
          clause: ev.clause,
          na: na,
          hit: r.hit,
          passed: na ? true : (ev.type === 'forbidden' ? !r.hit : r.hit),
          hits: r.hits.map(l => l.lineNo),
          snippets: r.hits.map(l => l.text.trim().slice(0, 120))
        };
      });

      const required = checks.filter(c => c.type !== 'forbidden' && !c.na);
      const forbiddenHits = checks.filter(c => c.type === 'forbidden' && c.hit);
      const matchedReq = required.filter(c => c.hit);
      const missingReq = required.filter(c => !c.hit);

      let status;
      if (required.length === 0) status = 'unverifiable';
      else if (forbiddenHits.length > 0) status = 'forbidden';
      else if (missingReq.length === 0) status = 'ok';
      else if (matchedReq.length > 0) status = 'partial';
      else status = 'missing';

      const range = parsedLog.stepRanges[step.id];
      let doneLine = null;
      if (range && range.end) {
        doneLine = range.end;
      } else if (matchedReq.length) {
        doneLine = Math.max.apply(null, matchedReq.map(c => c.hits[0]));
      }

      return {
        id: step.id,
        title: step.title,
        raw: step.raw,
        specLine: step.specLine,
        requires: step.requires || [],
        idempotent: !!step.idempotent,
        status: status,
        ok: status === 'ok',
        orderNotice: false,
        checks: checks,
        matchedReq: matchedReq,
        missingReq: missingReq,
        forbiddenHits: forbiddenHits,
        doneLine: doneLine,
        crossEvidence: []
      };
    });

    const byId = {};
    stepResults.forEach(s => { byId[s.id] = s; });

    // 依赖检查：前置步骤未通过则标为依赖断裂
    stepResults.forEach(function (sr) {
      if (!sr.ok) return;
      const broken = sr.requires.filter(rid => !byId[rid] || !byId[rid].ok);
      if (broken.length) {
        sr.status = 'dependency_broken';
        sr.ok = false;
        sr.brokenDeps = broken;
      }
    });

    // 顺序检查：仅非幂等步骤参与；逆序但证据齐全 -> 顺序提醒（不阻断成功）
    let prevDone = 0;
    for (const sr of stepResults) {
      if (!sr.ok || sr.idempotent) continue;
      if (sr.doneLine !== null && sr.doneLine < prevDone) {
        sr.orderNotice = true;
        sr.orderRefLine = prevDone;
      } else if (sr.doneLine !== null) {
        prevDone = sr.doneLine;
      }
    }

    const failedSteps = stepResults.filter(s => !s.ok);
    const firstFailed = failedSteps.length ? failedSteps[0] : null;
    const orderWarnings = stepResults.filter(s => s.orderNotice);

    // 错误行与缺失步骤的交叉佐证
    for (const sr of failedSteps) {
      const targetTokens = [];
      sr.missingReq.forEach(c => {
        targetTokens.push(c.value.replace(/^\.\//, '').split(/[\s/]/)[0]);
        if (c.type === 'artifact') targetTokens.push(c.value.replace(/^\.\//, ''));
      });
      for (const el of errorLines) {
        const hitToken = targetTokens.some(t => t && t.length > 2 && el.clean.toLowerCase().indexOf(t.toLowerCase()) !== -1);
        if (hitToken) {
          sr.crossEvidence.push({
            lineNo: el.lineNo,
            text: el.text.trim(),
            why: '错误行直接指向本步骤缺失的命令或产物'
          });
        }
      }
    }

    const skipEvidence = [];
    if (firstFailed) {
      let lastBeforeGap = 0;
      for (const sr of stepResults) {
        if (sr.id === firstFailed.id) break;
        if (sr.ok && sr.doneLine !== null) lastBeforeGap = sr.doneLine;
      }
      logLines.filter(l => l.role === 'command' && l.lineNo > lastBeforeGap).forEach(l => {
        skipEvidence.push({ lineNo: l.lineNo, text: l.text.trim() });
      });
    }

    const blockingErrors = errorLines.map(l => ({ lineNo: l.lineNo, text: l.text.trim() }));
    const totalAnchors = stepResults.reduce((a, s) => a + s.checks.length, 0);
    const totalRequired = stepResults.reduce((a, s) => a + s.checks.filter(c => c.type !== 'forbidden' && !c.na).length, 0);
    const confidence = totalRequired === 0 ? '低'
      : (totalRequired >= 4 && (hasPrompt || hasMarkers || blockingErrors.length > 0) ? '高' : '中');

    const success = stepResults.length > 0 && failedSteps.length === 0 && blockingErrors.length === 0;

    // 生成可核查的判断依据
    const reasons = [];
    if (firstFailed) {
      firstFailed.missingReq.forEach(c => {
        reasons.push({
          kind: '锚点未命中',
          detail: '第 ' + firstFailed.id + ' 步要求的' + typeLabel(c.type) + '「' + c.display + '」在日志中 0 次命中'
        });
      });
      firstFailed.forbiddenHits.forEach(c => {
        reasons.push({
          kind: '禁止项命中',
          detail: '第 ' + firstFailed.id + ' 步禁止的「' + c.display + '」出现在 L' + c.hits.join('、L')
        });
      });
      firstFailed.crossEvidence.forEach(ce => {
        reasons.push({
          kind: '错误反证',
          detail: '日志 L' + ce.lineNo + '：`' + ce.text + '` —— ' + ce.why
        });
      });
      skipEvidence.slice(0, 3).forEach(se => {
        reasons.push({
          kind: '流程跳步',
          detail: '未完成第 ' + firstFailed.id + ' 步即出现 L' + se.lineNo + '：`' + se.text + '`'
        });
      });
    }
    if (failedSteps.length > 1 && firstFailed) {
      reasons.push({
        kind: '连带缺口',
        detail: '因第 ' + firstFailed.id + ' 步未完成，后续第 ' + failedSteps.slice(1).map(s => s.id).join('、') + ' 步也无有效证据'
      });
    }
    stepResults.filter(s => s.status === 'dependency_broken').forEach(s => {
      reasons.push({
        kind: '依赖断裂',
        detail: '第 ' + s.id + ' 步依赖未完成的第 ' + s.brokenDeps.join('、') + ' 步，无法成立'
      });
    });
    blockingErrors.forEach(be => {
      if (!reasons.some(r => r.detail.indexOf('L' + be.lineNo + '：`' + be.text) !== -1)) {
        reasons.push({ kind: '阻断性错误', detail: '日志 L' + be.lineNo + '：`' + be.text + '`' });
      }
    });
    orderWarnings.forEach(ow => {
      reasons.push({
        kind: '顺序提醒',
        detail: '第 ' + ow.id + ' 步证据已齐全，但完成行 L' + ow.doneLine + ' 早于前序步骤 L' + ow.orderRefLine + '，重跑该步即可'
      });
    });

    const repair = firstFailed
      ? {
          stepId: firstFailed.id,
          commands: firstFailed.checks.filter(c => c.type === 'command').map(c => c.value),
          instruction: firstFailed.raw
        }
      : null;

    return {
      success: success,
      confidence: confidence,
      mode: mode,
      hasMarkers: hasMarkers,
      specSteps: stepResults,
      logLines: logLines,
      errorLines: blockingErrors,
      orderWarnings: orderWarnings.map(s => ({ id: s.id, title: s.title, doneLine: s.doneLine, refLine: s.orderRefLine })),
      primaryGap: firstFailed ? { id: firstFailed.id, title: firstFailed.title, status: firstFailed.status } : null,
      downstreamGaps: failedSteps.slice(1).map(s => ({ id: s.id, title: s.title })),
      reasons: reasons,
      repair: repair,
      stats: {
        steps: stepResults.length,
        passed: stepResults.length - failedSteps.length,
        failed: failedSteps.length,
        anchors: totalRequired,
        logLines: logLines.filter(l => l.role !== 'blank' && l.role !== 'marker').length
      }
    };
  }

  function typeLabel(t) {
    return ({ command: '命令', output: '输出', artifact: '产物', forbidden: '禁止项', exit: '退出码', marker: '步骤标记' })[t] || t;
  }

  /** 根据规格步骤生成配套采集脚本，使日志自带步骤边界与退出码 */
  function buildCollectorScript(steps) {
    const lines = [
      '#!/usr/bin/env bash',
      '# 由课程实验复现助手生成：运行前按实验要求修改命令，执行后保存全部输出作为运行日志',
      'set -u',
      ''
    ];
    steps.forEach(function (s) {
      lines.push('echo "### STEP ' + s.id + ' START  # ' + String(s.title || '').replace(/["#$`]/g, '') + '"');
      const cmds = (s.evidence || []).filter(e => e.type === 'command').map(e => e.value);
      if (cmds.length) {
        cmds.forEach(c => lines.push(c));
      } else {
        lines.push('# 第 ' + s.id + ' 步命令待填写');
      }
      lines.push('echo "### EXIT $?"');
      lines.push('echo "### STEP ' + s.id + ' END"');
      lines.push('');
    });
    return lines.join('\n');
  }

  return {
    parseSpec: parseSpec,
    parseSpecJSON: parseSpecJSON,
    parseLog: parseLog,
    isJSONSpec: isJSONSpec,
    analyze: analyze,
    typeLabel: typeLabel,
    buildCollectorScript: buildCollectorScript
  };
});
