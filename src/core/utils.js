/**
 * utils —— 文本清洗、锚点规范化与匹配器构造工具层
 * 依赖：constants
 */
(function (root, factory) {
  const ns = root.LabAudit = root.LabAudit || {};
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./constants.js'));
  else ns.utils = factory(ns.constants);
})(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function cnToInt(s) {
    if (!s) return null;
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    if (C.CN_NUM[s]) return C.CN_NUM[s];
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
    let s = String(line).replace(C.ANSI_RE, '').trim();
    s = s.replace(C.TS_PREFIX_RE, '');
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

  /** 命令 token 化：可执行名 + 非选项参数（若全是选项则用选项作区分锚点） */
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

  return {
    escapeRegExp: escapeRegExp,
    cnToInt: cnToInt,
    norm: norm,
    isCommandLine: isCommandLine,
    stripPrompt: stripPrompt,
    cleanLine: cleanLine,
    extractQuoted: extractQuoted,
    extractFileTokens: extractFileTokens,
    commandTokens: commandTokens,
    normalizeEvidence: normalizeEvidence,
    buildTextMatcher: buildTextMatcher
  };
});
