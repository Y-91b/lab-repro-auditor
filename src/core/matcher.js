/**
 * matcher —— 单条证据锚点匹配层
 * 核心约束：角色隔离（命令只匹配 command 行、输出不匹配 heredoc、产物跳过错误行），
 *           优先步骤区间内匹配，未命中再回退全局。
 * 依赖：utils
 */
(function (root, factory) {
  const ns = root.LabAudit = root.LabAudit || {};
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./utils.js'));
  else ns.matcher = factory(ns.utils);
})(typeof self !== 'undefined' ? self : this, function (U) {
  'use strict';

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
      const t = U.commandTokens(ev.value);
      if (!t && !ev.pattern) return { hit: false, hits: hits };
      const cmdLines = logLines.filter(l => l.role === 'command');
      const rx = ev.pattern ? U.buildTextMatcher(ev)
        : new RegExp('(?:^|\\s|/)' + U.escapeRegExp(t.verb).replace(/\\\//g, '/') + '(?=$|\\s|/)', 'i');

      for (const ln of collect(cmdLines)) {
        const body = U.stripPrompt(ln.clean);
        if (!rx.test(body)) continue;
        if (ev.pattern || !t.params.length) { hits.push(ln); continue; }
        const allParams = t.params.every(p => body.toLowerCase().indexOf(p.toLowerCase()) !== -1);
        if (allParams || (t.params.length && body.toLowerCase().indexOf(t.params[0].toLowerCase()) !== -1)) {
          hits.push(ln);
        }
      }
      // 日志无 $ 提示符时，允许在输出行做完整命令串精确包含
      if (!hits.length && !cmdLines.length) {
        const needle = ev.pattern ? null : U.norm(t.raw);
        for (const ln of collect(logLines.filter(l => l.role === 'output'))) {
          if (needle ? U.norm(ln.clean).indexOf(needle) !== -1 : U.buildTextMatcher(ev).test(ln.clean)) hits.push(ln);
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
      const rx = U.buildTextMatcher(ev);
      const pool = logLines.filter(l => l.role === 'output' && (
        ev.scope === 'step' ? l.stepId === step.id : true
      ));
      for (const ln of pool) {
        if (rx.test(ln.clean)) hits.push(ln);
      }
    } else if (ev.type === 'artifact') {
      const rx = U.buildTextMatcher(ev);
      for (const ln of collect(logLines.filter(l => l.role === 'output' && !l.isError))) {
        if (rx.test(ln.clean)) hits.push(ln);
      }
    } else {
      // output 或自定义类型：输出行归一化子串/正则，命令行与 heredoc 均不参与
      const rx = U.buildTextMatcher(ev);
      const needle = U.norm(ev.value);
      for (const ln of collect(logLines.filter(l => l.role === 'output'))) {
        if (rx ? rx.test(ln.clean) : U.norm(ln.clean).indexOf(needle) !== -1) hits.push(ln);
      }
    }

    return { hit: hits.length > 0, hits: hits };
  }

  return { matchEvidence: matchEvidence };
});
