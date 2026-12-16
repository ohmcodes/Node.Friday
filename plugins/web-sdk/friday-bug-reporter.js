/*!
 * Friday web bug reporter. Drop into any website or web game:
 *
 *   <script src="friday-bug-reporter.js"></script>
 *   <script>
 *     FridayReporter.init({ url: 'https://friday.example.com', token: 'fri_...', projectId: '...', buildVersion: '1.4.0' });
 *   </script>
 *
 * Captures console output + uncaught errors, an optional screenshot (uses html2canvas if you load it),
 * and posts a bug to Friday. Use a dedicated low-privilege token (member role) and prefer a proxy for public sites.
 */
(function (root) {
  'use strict';
  var cfg = null, logs = [], MAX = 200;

  function push(level, args) {
    try {
      var text = Array.prototype.map.call(args, function (a) { return typeof a === 'string' ? a : JSON.stringify(a); }).join(' ');
      logs.push('[' + new Date().toISOString() + '] ' + level + ': ' + text);
      if (logs.length > MAX) logs.shift();
    } catch (e) { /* ignore circular */ }
  }
  function hook() {
    ['log', 'info', 'warn', 'error'].forEach(function (lvl) {
      var orig = console[lvl];
      console[lvl] = function () { push(lvl, arguments); return orig.apply(console, arguments); };
    });
    root.addEventListener('error', function (e) { push('uncaught', [e.message + ' @ ' + e.filename + ':' + e.lineno]); if (cfg && cfg.autoReport) report({ title: 'Uncaught error: ' + e.message, severity: 'high' }); });
    root.addEventListener('unhandledrejection', function (e) { push('unhandledrejection', [String(e.reason)]); });
  }

  function screenshot() {
    if (!root.html2canvas) return Promise.resolve(null);
    return root.html2canvas(document.body, { logging: false, scale: 0.6 }).then(function (c) { return c.toDataURL('image/png'); }).catch(function () { return null; });
  }

  function report(opts) {
    if (!cfg) return Promise.reject(new Error('FridayReporter.init() not called'));
    opts = opts || {};
    return screenshot().then(function (shot) {
      return fetch(cfg.url.replace(/\/$/, '') + '/api/projects/' + cfg.projectId + '/bug-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.token },
        body: JSON.stringify({
          title: opts.title || 'Bug report from ' + location.pathname,
          description: (opts.description || '') + '\n\n**URL:** ' + location.href + '\n**UA:** ' + navigator.userAgent,
          severity: opts.severity || 'medium',
          engine: 'Web', platform: navigator.platform, buildVersion: cfg.buildVersion, scene: location.pathname,
          log: logs.join('\n'), screenshotBase64: shot,
        }),
      }).then(function (r) { if (!r.ok) throw new Error('Friday responded ' + r.status); return r.json(); });
    });
  }

  /** Floating "Report a bug" button with a tiny form. */
  function widget() {
    var b = document.createElement('button');
    b.textContent = '🐞 Report bug';
    b.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;padding:8px 12px;border-radius:99px;border:0;background:#8b5cf6;color:#fff;font:600 13px system-ui;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.3)';
    b.onclick = function () {
      var title = root.prompt('What went wrong? (short title)');
      if (!title) return;
      var desc = root.prompt('Steps to reproduce / details (optional)') || '';
      b.disabled = true; b.textContent = 'Sending…';
      report({ title: title, description: desc }).then(function (r) { b.textContent = '✅ Sent ' + r.issue.key; }).catch(function (e) { b.textContent = '❌ ' + e.message; }).then(function () { setTimeout(function () { b.disabled = false; b.textContent = '🐞 Report bug'; }, 3023); });
    };
    document.body.appendChild(b);
  }

  root.FridayReporter = {
    init: function (c) { cfg = c; hook(); if (c.widget !== false && document.body) widget(); else if (c.widget !== false) document.addEventListener('DOMContentLoaded', widget); },
    report: report,
    getLogs: function () { return logs.slice(); },
  };
})(typeof window !== 'undefined' ? window : globalThis);
