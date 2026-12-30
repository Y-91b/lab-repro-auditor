/**
 * views —— 报告渲染层
 * 负责：判定卡、顺序提醒、缺失步骤与判断依据、证据链表格、行号日志视图及点击高亮联动。
 * 输入为引擎分析结果，不直接操作业务状态。
 */
(function (root) {
  const ns = root.LabAuditUI = root.LabAuditUI || {};
  const $ = id => document.getElementById(id);

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  const STATUS = {
    ok: '通过', missing: '缺失', partial: '部分满足', forbidden: '出现禁止项',
    dependency_broken: '依赖断裂', order_violation: '顺序违规', unverifiable: '无法核验'
  };

  function renderCounters(specText, logText, jsonText, st) {
    const lineCount = s => String(s || '').split(/\r?\n/).filter(Boolean).length;
    $('specLines').textContent = lineCount(specText) + ' 行';
    $('logLines').textContent = lineCount(logText) + ' 行';
    $('jsonLines').textContent = jsonText ? lineCount(jsonText) + ' 行' : '';
    $('anchorHint').textContent = st.steps + ' 步 · ' + st.anchors + ' 条锚点';
    $('stepsSub').textContent = st.passed + '/' + st.steps + ' 步通过';
    $('logSub').textContent = st.logLines + ' 行有效日志';
  }

  function renderVerdict(r) {
    const st = r.stats;
    $('verdictBox').innerHTML =
      '<div class="verdict ' + (r.success ? 'ok' : 'bad') + '">' +
        '<div class="vicon">' + (r.success ? '✓' : '✕') + '</div>' +
        '<div class="vbody">' +
          '<h2 class="vtitle">' + (r.success ? '实验复现成功' : '实验复现失败') + '</h2>' +
          '<div class="vmeta">' +
            '<span><b>' + st.steps + '</b> 步中 <b>' + st.passed + '</b> 步通过</span><span class="sep">·</span>' +
            '<span><b>' + st.anchors + '</b> 条锚点</span><span class="sep">·</span>' +
            '<span>阻断性错误 <b>' + r.errorLines.length + '</b> 处</span><span class="sep">·</span>' +
            (r.mode === 'json' ? '<span>结构化规格' + (r.hasMarkers ? ' · 埋点日志' : '') + '</span><span class="sep">·</span>' : '') +
            '<span>置信度 <b>' + esc(r.confidence) + '</b></span>' +
          '</div>' +
        '</div>' +
      '</div>';

    $('noticeBox').innerHTML = r.orderWarnings.length
      ? '<div class="notice"><b>顺序提醒 ' + r.orderWarnings.length + ' 处：</b>'
        + r.orderWarnings.map(w => '第 ' + w.id + ' 步证据齐全但完成行 L' + w.doneLine + ' 早于前序 L' + w.refLine).join('；')
        + '。产物已就绪，按正确顺序重跑即可，不判为缺失。</div>'
      : '';
  }

  function renderDetail(r) {
    const st = r.stats;
    if (r.success) {
      $('detailBox').innerHTML =
        '<div class="block"><div class="section-title">缺失的步骤</div>' +
        '<div style="font-size:14px;color:var(--ok)">无。全部 ' + st.steps + ' 个步骤均找到匹配的日志证据，命令完成行号严格递增，且无阻断性错误。</div>' +
        '</div>';
      return;
    }

    const gap = r.primaryGap;
    const cmdHtml = (r.repair && r.repair.commands.length)
      ? '<div class="cmd"><span class="lbl">补执行</span><span>' + r.repair.commands.map(esc).join(' ； ') + '</span></div>' : '';
    const downHtml = r.downstreamGaps.length
      ? '<div class="down">连带未完成：<b>' + r.downstreamGaps.map(g => '第 ' + g.id + ' 步「' + esc(g.title) + '」').join('、') + '</b></div>' : '';
    const reasons = r.reasons.length
      ? '<ol class="reasons">' + r.reasons.map(x => {
          const strong = ['错误反证', '阻断性错误', '禁止项命中', '依赖断裂'].indexOf(x.kind) !== -1;
          return '<li class="' + (strong ? 'strong' : '') + '"><span class="kind ' + (strong ? 'strong' : '') + '">' + esc(x.kind) + '</span>' + esc(x.detail) + '</li>';
        }).join('') + '</ol>'
      : '<div style="color:var(--muted)">依据不足，请检查实验说明是否包含编号步骤与可核验锚点。</div>';

    $('detailBox').innerHTML =
      '<div class="block">' +
        '<div class="section-title">缺失的步骤</div>' +
        '<div class="gap-head">' +
          (gap ? '<span class="gap-num">第 ' + gap.id + ' 步</span><span class="gap-name">' + esc(gap.title) + '</span>'
               : '<span class="gap-name">未定位到单一缺失步骤，但日志存在阻断性错误</span>') +
        '</div>' + cmdHtml + downHtml +
      '</div>' +
      '<div class="block">' +
        '<div class="section-title">判断依据 · ' + r.reasons.length + ' 条</div>' + reasons +
      '</div>';
  }

  function renderEvidenceTable(r, E) {
    const evidenceLines = new Set();
    r.specSteps.forEach(s => s.checks.forEach(c => c.hits.forEach(h => evidenceLines.add(h))));

    $('stepTbody').innerHTML = r.specSteps.map(s =>
      '<tr data-step="' + s.id + '">' +
        '<td><b>' + s.id + '</b></td>' +
        '<td>' + esc(s.title) + '<div style="color:var(--faint);font-size:11px">说明 L' + s.specLine + '</div></td>' +
        '<td><span class="st ' + s.status + '">' + (STATUS[s.status] || s.status) + '</span></td>' +
        '<td>' + (s.doneLine ? 'L' + s.doneLine : '—') + '</td>' +
        '<td><ul class="ev">' + s.checks.map(c =>
          '<li class="' + (c.passed ? 'p' : 'f') + '">[' + E.typeLabel(c.type) + '] ' + esc(c.display || c.value) +
          (c.scope === 'step' ? ' (本步内)' : '') +
          ' → ' + (c.na ? '未埋点·不适用' : (c.hit ? '命中 L' + c.hits.join(', L') : '未命中')) + '</li>'
        ).join('') + '</ul></td>' +
      '</tr>'
    ).join('');

    $('stepTbody').querySelectorAll('tr').forEach(tr => {
      tr.addEventListener('click', function () {
        const s = r.specSteps.find(x => x.id === Number(tr.dataset.step));
        if (!s) return;
        const lines = new Set();
        s.checks.forEach(c => c.hits.forEach(h => lines.add(h)));
        if (s.doneLine) lines.add(s.doneLine);
        $('detailsLog').open = true;
        $('logView').querySelectorAll('.logrow').forEach(row =>
          row.classList.toggle('focus', lines.has(Number(row.dataset.line))));
        const first = $('logView').querySelector('.logrow.focus');
        if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
    });

    return evidenceLines;
  }

  function renderLogView(r, evidenceLines) {
    $('logView').innerHTML = r.logLines.map(l =>
      '<div class="logrow ' + l.role + (evidenceLines.has(l.lineNo) ? ' evidence' : '') + (l.isError ? ' error' : '') + '" data-line="' + l.lineNo + '">' +
        '<span class="ln">' + l.lineNo + '</span>' + esc(l.text || ' ') + '</div>'
    ).join('');
  }

  function renderReport(r, E) {
    renderVerdict(r);
    renderDetail(r);
    const evidenceLines = renderEvidenceTable(r, E);
    renderLogView(r, evidenceLines);
  }

  ns.views = {
    esc: esc,
    STATUS: STATUS,
    renderCounters: renderCounters,
    renderReport: renderReport
  };
})(window);
