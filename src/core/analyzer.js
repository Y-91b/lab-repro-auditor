/**
 * analyzer —— 对齐判定与依据生成层
 * 负责：步骤级锚点核验、依赖图断裂、顺序提醒、错误—缺口交叉佐证、根因/连带缺口分层、
 *       可核查判断依据组装，以及配套采集脚本生成。
 * 依赖：spec-parser, log-parser, matcher
 */
(function (root, factory) {
  const ns = root.LabAudit = root.LabAudit || {};
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('./spec-parser.js'), require('./log-parser.js'), require('./matcher.js')
    );
  } else {
    ns.analyzer = factory(ns.specParser, ns.logParser, ns.matcher);
  }
})(typeof self !== 'undefined' ? self : this, function (SpecParser, LogParser, Matcher) {
  'use strict';

  function typeLabel(t) {
    return ({ command: '命令', output: '输出', artifact: '产物', forbidden: '禁止项', exit: '退出码', marker: '步骤标记' })[t] || t;
  }

  function analyze(specText, logText) {
    const mode = SpecParser.isJSONSpec(specText) ? 'json' : 'text';
    const steps = mode === 'json' ? SpecParser.parseSpecJSON(specText) : SpecParser.parseSpec(specText);
    return run(steps, logText, mode);
  }

  function run(steps, logText, mode) {
    const parsedLog = LogParser.parseLog(logText);
    const logLines = parsedLog.lines;
    const errorLines = logLines.filter(l => l.isError);
    const hasPrompt = logLines.some(l => l.role === 'command');
    const hasMarkers = Object.keys(parsedLog.stepRanges).length > 0;

    const stepResults = steps.map(function (step) {
      const hasExitMark = logLines.some(l => l.role === 'marker' && l.marker && l.marker.exitCode != null && l.stepId === step.id);
      const hasStepMark = logLines.some(l => l.role === 'marker' && l.stepId === step.id && l.marker && l.marker.kind);
      const checks = step.evidence.map(function (ev) {
        const r = Matcher.matchEvidence(ev, parsedLog, step);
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

  return { analyze: analyze, typeLabel: typeLabel, buildCollectorScript: buildCollectorScript };
});
