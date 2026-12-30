/**
 * app —— 应用入口与交互控制层
 * 负责：标签页状态、样例载入、文件导入绑定、分析调度、采集脚本生成与快捷键。
 */
(function (root) {
  'use strict';
  const E = root.LabReproEngine;
  const S = root.LabReproSamples;
  const IO = root.LabAuditUI.io;
  const V = root.LabAuditUI.views;
  const $ = id => document.getElementById(id);

  const INPUT_ID = { spec: 'specInput', log: 'logInput', json: 'jsonInput' };
  const TAB_LABEL = { spec: '实验说明', log: '运行日志', json: '规格 JSON' };

  let activeTab = 'spec';
  const fileNames = { spec: '', log: '', json: '' };

  function getSpecText() {
    return activeTab === 'json' ? $('jsonInput').value : $('specInput').value;
  }

  function syncFileHint() {
    $('btnImport').textContent = '导入' + TAB_LABEL[activeTab];
    $('fileHint').textContent = fileNames[activeTab]
      ? '已导入：' + fileNames[activeTab] + ' · 可拖入文件替换'
      : (activeTab === 'json'
          ? '显式声明命令/输出/产物/正则/依赖/幂等 · 支持拖入 .json'
          : '用编号分步，反引号标出命令与预期输出 · 也可拖入文件');
  }

  function setTab(tab) {
    activeTab = tab;
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
    document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.id === 'pane-' + tab));
    if (tab === 'json' && !$('jsonInput').value.trim()) $('jsonInput').value = S.specJSON;
    syncFileHint();
  }

  function analyze() {
    const r = E.analyze(getSpecText(), $('logInput').value);
    V.renderCounters($('specInput').value, $('logInput').value, $('jsonInput').value, r.stats);
    V.renderReport(r, E);
  }

  function loadSample(key) {
    const s = S[key];
    $('specInput').value = s.spec;
    $('logInput').value = s.log;
    $('jsonInput').value = s.specJSON || '';
    fileNames.spec = '';
    fileNames.log = '';
    fileNames.json = '';
    setTab(key === 'structured' ? 'json' : 'spec');
    $('btnSuccess').classList.toggle('active', key === 'success');
    $('btnFailure').classList.toggle('active', key === 'failure');
    analyze();
  }

  function importFile(file, target) {
    IO.importFile(file, $(INPUT_ID[target] || 'specInput'), {
      onSuccess: function (name) {
        fileNames[target] = name;
        $('btnSuccess').classList.remove('active');
        $('btnFailure').classList.remove('active');
        syncFileHint();
        analyze();
      },
      onError: function (msg) {
        $('fileHint').textContent = '导入失败：' + msg;
      }
    });
  }

  function bindEvents() {
    document.querySelectorAll('.tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        setTab(tab.dataset.tab);
        analyze();
      });
    });

    $('btnImport').addEventListener('click', function () {
      $('fileInput').value = '';
      $('fileInput').click();
    });
    $('fileInput').addEventListener('change', function (e) {
      importFile(e.target.files[0], activeTab);
    });

    document.querySelectorAll('textarea[data-target]').forEach(function (ta) {
      ['dragenter', 'dragover'].forEach(ev => ta.addEventListener(ev, e => {
        e.preventDefault(); ta.classList.add('dragover');
      }));
      ['dragleave', 'drop'].forEach(ev => ta.addEventListener(ev, e => {
        e.preventDefault(); ta.classList.remove('dragover');
      }));
      ta.addEventListener('drop', function (e) {
        const file = e.dataTransfer.files[0];
        if (file) {
          setTab(ta.dataset.target);
          importFile(file, ta.dataset.target);
        }
      });
    });

    $('btnTemplate').addEventListener('click', function () {
      $('jsonInput').value = S.specJSON;
      setTab('json');
      analyze();
    });

    $('btnCollector').addEventListener('click', function () {
      const spec = getSpecText();
      const steps = E.isJSONSpec(spec) ? E.parseSpecJSON(spec) : E.parseSpec(spec);
      IO.downloadText('lab_collect.sh', E.buildCollectorScript(steps), 'text/x-shellscript;charset=utf-8');
    });

    $('btnSuccess').addEventListener('click', () => loadSample('success'));
    $('btnFailure').addEventListener('click', () => loadSample('failure'));
    $('btnAnalyze').addEventListener('click', analyze);
    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); analyze(); }
    });
  }

  bindEvents();
  loadSample('failure');
})(window);
