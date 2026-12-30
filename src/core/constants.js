/**
 * constants —— 引擎词表与正则常量层
 * 浏览器挂载到 window.LabAudit.constants；Node 通过 require 导出。
 */
(function (root, factory) {
  const ns = root.LabAudit = root.LabAudit || {};
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else ns.constants = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CMD_VERBS = [
    'gcc', 'g++', 'clang', 'make', 'cmake', 'git', 'python', 'python3',
    'java', 'javac', 'go', 'rustc', 'cargo', 'node', 'npm', 'docker',
    'strace', 'gdb', 'valgrind', 'chmod', 'mkdir', 'cd', 'cat', 'echo',
    'curl', 'wget', 'mysql', 'psql', 'redis-cli', 'ssh', 'scp', 'tar',
    'ls', 'grep', 'awk', 'sed', 'sh', 'bash', 'sudo', 'apt', 'pip', 'pip3',
    'sqlite3', 'netstat', 'ss', 'ping', 'nc', './'
  ];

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

  const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;
  const TS_PREFIX_RE = /^(?:\[?\d{4}[-/]\d{2}[-/]\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?\]?\s*|\[?[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+[\w.-]+\s*)\s*/;

  const MARKER_STEP_RE = /^###\s*STEP\s+(\d+)\s+(START|END)\b/i;
  const MARKER_EXIT_RE = /^###\s*EXIT\s+(-?\d+)\b/i;

  const CN_NUM = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };

  return {
    CMD_VERBS: CMD_VERBS,
    CMD_VERB_RE: new RegExp('^(?:' + CMD_VERBS.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(?=$|\\s|/)', 'i'),
    STEP_HEAD_RE: STEP_HEAD_RE,
    ERROR_PATTERNS: ERROR_PATTERNS,
    ANSI_RE: ANSI_RE,
    TS_PREFIX_RE: TS_PREFIX_RE,
    MARKER_STEP_RE: MARKER_STEP_RE,
    MARKER_EXIT_RE: MARKER_EXIT_RE,
    CN_NUM: CN_NUM
  };
});
