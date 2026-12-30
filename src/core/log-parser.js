/**
 * log-parser —— 日志预处理与角色化层
 * 负责：ANSI 去色、时间戳剥离、行号标注、$ 提示符识别、heredoc 隔离、
 *       步骤边界标记（### STEP k START/END）、退出码（### EXIT n）、错误行识别。
 * 依赖：constants, utils
 */
(function (root, factory) {
  const ns = root.LabAudit = root.LabAudit || {};
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./constants.js'), require('./utils.js'));
  } else {
    ns.logParser = factory(ns.constants, ns.utils);
  }
})(typeof self !== 'undefined' ? self : this, function (C, U) {
  'use strict';

  function parseLog(text) {
    const lines = String(text || '').split(/\r?\n/);
    let heredocDelim = null;
    let activeStep = null;
    const stepRanges = {};

    const result = lines.map(function (line, idx) {
      const clean = U.cleanLine(line);
      const trimmed = clean.trim();
      let role;
      let marker = null;
      let stepId = activeStep;

      if (!trimmed) {
        role = 'blank';
      } else if ((marker = trimmed.match(C.MARKER_STEP_RE))) {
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
      } else if ((marker = trimmed.match(C.MARKER_EXIT_RE))) {
        role = 'marker';
        marker = { exitCode: Number(marker[1]) };
      } else if (heredocDelim !== null) {
        role = 'heredoc';
        if (trimmed === heredocDelim) heredocDelim = null;
      } else if (U.isCommandLine(clean)) {
        role = 'command';
        const hd = U.stripPrompt(clean).match(/<<\s*['"]?([A-Za-z_]\w*)['"]?/);
        if (hd) heredocDelim = hd[1];
      } else {
        role = 'output';
      }

      const isError = role === 'output' && C.ERROR_PATTERNS.some(re => re.test(clean))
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

  return { parseLog: parseLog };
});
