/**
 * core/index —— 引擎统一出口
 * 浏览器暴露 window.LabReproEngine（保持对外 API 不变），Node 导出同名接口。
 */
(function (root, factory) {
  const ns = root.LabAudit = root.LabAudit || {};
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('./spec-parser.js'), require('./log-parser.js'),
      require('./analyzer.js')
    );
  } else {
    root.LabReproEngine = factory(ns.specParser, ns.logParser, ns.analyzer);
  }
})(typeof self !== 'undefined' ? self : this, function (SpecParser, LogParser, Analyzer) {
  'use strict';

  return {
    parseSpec: SpecParser.parseSpec,
    parseSpecJSON: SpecParser.parseSpecJSON,
    isJSONSpec: SpecParser.isJSONSpec,
    parseLog: LogParser.parseLog,
    analyze: Analyzer.analyze,
    typeLabel: Analyzer.typeLabel,
    buildCollectorScript: Analyzer.buildCollectorScript
  };
});
