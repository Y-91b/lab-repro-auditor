/**
 * io —— 浏览器输入/输出层
 * 负责：文件编码自适应读取（UTF-8 严格解码失败回退 GBK）、导入文本框、下载采集脚本。
 * 纯本地操作，不发起任何网络请求。
 */
(function (root) {
  const ns = root.LabAuditUI = root.LabAuditUI || {};

  /** 优先按 UTF-8 严格解码，失败时回退 GBK（Windows 下中文日志常见） */
  async function readTextFile(file) {
    const buf = await file.arrayBuffer();
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (e) {
      try { return new TextDecoder('gbk').decode(buf); }
      catch (_) { return new TextDecoder().decode(buf); }
    }
  }

  /** 把文件读入指定 textarea，成功后回调 onSuccess(file.name) */
  async function importFile(file, textarea, callbacks) {
    if (!file) return;
    try {
      const text = await readTextFile(file);
      textarea.value = text.replace(/^\uFEFF/, '');
      if (callbacks && callbacks.onSuccess) callbacks.onSuccess(file.name);
    } catch (err) {
      if (callbacks && callbacks.onError) callbacks.onError(err.message);
    }
  }

  /** 触发浏览器下载文本文件 */
  function downloadText(filename, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  ns.io = { readTextFile: readTextFile, importFile: importFile, downloadText: downloadText };
})(window);
