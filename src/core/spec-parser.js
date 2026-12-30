/**
 * spec-parser —— 规格解析层
 * 支持两种输入：自由文本实验说明（按编号切步 + 动词/引号抽取锚点）、结构化 JSON 规格。
 * 依赖：constants, utils
 */
(function (root, factory) {
  const ns = root.LabAudit = root.LabAudit || {};
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./constants.js'), require('./utils.js'));
  } else {
    ns.specParser = factory(ns.constants, ns.utils);
  }
})(typeof self !== 'undefined' ? self : this, function (C, U) {
  'use strict';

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
      const id = Number(s.id) || (idx + 1);
      return {
        id: id,
        title: String(s.title || ('第 ' + (idx + 1) + ' 步')),
        raw: String(s.instruction || s.title || ''),
        specLine: idx + 1,
        requires: Array.isArray(s.requires) ? s.requires.map(Number) : [],
        idempotent: !!s.idempotent,
        evidence: (s.evidence || []).map(ev => U.normalizeEvidence(ev, id))
      };
    });
  }

  /** 自由文本实验说明 -> 内部步骤数组 */
  function parseSpec(text) {
    const lines = String(text || '').split(/\r?\n/);
    const blocks = [];
    let cur = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const m = line.match(C.STEP_HEAD_RE);
      if (m && line.trim().length > 3) {
        const num = U.cnToInt(m[1] || m[2]) || (blocks.length + 1);
        cur = { id: num, raw: line.replace(C.STEP_HEAD_RE, '').trim(), lineNo: i + 1 };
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
        const key = type + '::' + U.norm(v);
        if (seen.has(key)) return;
        seen.add(key);
        evidence.push(U.normalizeEvidence({ type: type, value: v, clause: clause }, id));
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

        const quoted = U.extractQuoted(clause);
        for (const q of quoted) {
          const looksLikeCmd = C.CMD_VERB_RE.test(q)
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
          } else if (C.CMD_VERB_RE.test(q)) {
            addEvidence('command', q, clause);
          }
        }

        const dollarMatch = clause.match(/\$\s+([A-Za-z_./][^；;。]*)/);
        if (dollarMatch) addEvidence('command', dollarMatch[1].trim(), clause);

        if (isArtifact) {
          U.extractFileTokens(clause).forEach(tok => {
            if (/^(gcc|g\+\+|clang|make|cmake|git|cat|python3?|java|javac)\b/i.test(clause) && tok === 'pipe_demo.c') return;
            addEvidence('artifact', tok, clause);
          });
        }
      }

      if (!evidence.some(e => e.type === 'command')) {
        const allQ = U.extractQuoted(b.raw);
        allQ.forEach(q => {
          if (C.CMD_VERB_RE.test(q) || /^\.\//.test(q)) addEvidence('command', q, b.raw);
        });
      }

      const head = b.raw.split(/[：:]/)[0].trim();
      const firstCmd = evidence.find(e => e.type === 'command');
      const title = (head && head.length <= 16 && !C.CMD_VERB_RE.test(head))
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

  return { isJSONSpec: isJSONSpec, parseSpecJSON: parseSpecJSON, parseSpec: parseSpec };
});
