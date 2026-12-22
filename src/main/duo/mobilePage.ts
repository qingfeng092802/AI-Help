/**
 * 手机副屏离线单页 HTML（纯内联 CSS/JS，零外网 CDN，标题伪装为 Notes）。
 */
export function buildMobileDuoHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<title>Notes</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #111110; color: #f2f1ed; min-height: 100vh; display: flex; flex-direction: column; }
  header { position: sticky; top: 0; z-index: 10; display: flex; align-items: center; gap: 8px; padding: 10px 14px; background: rgba(20,20,19,0.95); border-bottom: 1px solid rgba(255,255,255,0.08); }
  .dot { width: 8px; height: 8px; border-radius: 99px; background: #6b7280; flex: none; }
  .dot.ok { background: #10b981; }
  .dot.err { background: #ef4444; }
  #status { font-size: 12px; color: #a1a09a; flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  main { flex: 1; padding: 16px 16px 88px; max-width: 720px; width: 100%; margin: 0 auto; }
  #question { font-size: 14px; color: #a1a09a; margin-bottom: 12px; line-height: 1.5; }
  #answer { font-size: 21px; line-height: 1.65; white-space: pre-wrap; word-break: break-word; font-weight: 500; }
  #answer.empty { color: #6e6d68; font-size: 15px; font-weight: 400; }
  #warn { display: none; margin-bottom: 12px; padding: 8px 12px; border-radius: 8px; background: rgba(245,158,11,0.14); border: 1px solid rgba(245,158,11,0.4); color: #fcd34d; font-size: 12px; }
  footer { position: fixed; left: 0; right: 0; bottom: 0; padding: 10px 12px calc(10px + env(safe-area-inset-bottom)); background: rgba(17,17,16,0.96); border-top: 1px solid rgba(255,255,255,0.08); }
  .bar { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; max-width: 720px; margin: 0 auto; }
  button { border: 1px solid rgba(255,255,255,0.12); background: #222220; color: #f2f1ed; border-radius: 10px; padding: 9px 4px; font-size: 13px; font-weight: 500; }
  button:active { background: #333330; }
  button.danger { color: #fca5a5; border-color: rgba(239,68,68,0.35); }
  #panicBar { display: none; margin-bottom: 8px; }
  #panicBar.open { display: grid; }
</style>
</head>
<body>
<header>
  <span id="dot" class="dot"></span>
  <span id="status">连接中…</span>
</header>
<main>
  <div id="warn"></div>
  <div id="question"></div>
  <div id="answer" class="empty">等待主屏内容…</div>
</main>
<footer>
  <div id="panicBar" class="bar">
    <button onclick="sendCmd('panic',1)">卡 1</button>
    <button onclick="sendCmd('panic',2)">卡 2</button>
    <button onclick="sendCmd('panic',3)">卡 3</button>
    <button onclick="sendCmd('panic',4)">卡 4</button>
    <button onclick="sendCmd('panic',5)">卡 5</button>
  </div>
  <div class="bar">
    <button onclick="sendCmd('regenerate')">重答</button>
    <button onclick="sendCmd('expand')">展开</button>
    <button onclick="sendCmd('screenshot')">截图</button>
    <button onclick="togglePanic()">快捷卡</button>
    <button class="danger" onclick="sendCmd('abort')">中止</button>
  </div>
</footer>
<script>
(function() {
  var hash = location.hash || '';
  var m = hash.match(/t=([a-f0-9]+)/i);
  var token = m ? m[1] : '';
  if (m && history.replaceState) history.replaceState(null, '', location.pathname);

  var dot = document.getElementById('dot');
  var statusEl = document.getElementById('status');
  var qEl = document.getElementById('question');
  var aEl = document.getElementById('answer');
  var warnEl = document.getElementById('warn');
  var ws = null;
  var retryMs = 1000;
  var answerText = '';
  var currentReqId = null;

  function setStatus(cls, text) {
    dot.className = 'dot ' + (cls || '');
    statusEl.textContent = text;
  }
  function renderAnswer(text) {
    answerText = text || '';
    if (!answerText) {
      aEl.className = 'empty';
      aEl.textContent = '等待主屏内容…';
    } else {
      aEl.className = '';
      aEl.textContent = answerText;
    }
  }
  function showWarn(msg) {
    if (!msg) { warnEl.style.display = 'none'; return; }
    warnEl.textContent = msg;
    warnEl.style.display = 'block';
    setTimeout(function() { warnEl.style.display = 'none'; }, 6000);
  }

  window.sendCmd = function(action, slot) {
    if (!ws || ws.readyState !== 1) return;
    var payload = { type: 'cmd', action: action };
    if (slot) payload.slot = slot;
    ws.send(JSON.stringify(payload));
  };
  window.togglePanic = function() {
    document.getElementById('panicBar').classList.toggle('open');
  };

  function connect() {
    if (!token) { setStatus('err', '缺少访问令牌，请重新扫码'); return; }
    var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(proto + '//' + location.host + '/ws');
    ws.onopen = function() {
      ws.send(JSON.stringify({ type: 'auth', token: token }));
    };
    ws.onmessage = function(ev) {
      var msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.type === 'auth_ok') {
        retryMs = 1000;
        setStatus('ok', '已连接');
        if (navigator.wakeLock && navigator.wakeLock.request) {
          navigator.wakeLock.request('screen').catch(function() {});
        }
        return;
      }
      if (msg.type === 'snapshot') {
        qEl.textContent = msg.question || '';
        renderAnswer(msg.answer || '');
        return;
      }
      if (msg.type !== 'event') return;
      var ch = msg.channel, p = msg.payload || {};
      if (ch === 'asr:utterance' && p.text) {
        qEl.textContent = p.text;
      } else if (ch === 'ai:firstToken') {
        currentReqId = p.requestId || null;
        renderAnswer('');
        setStatus('ok', '生成中…');
      } else if (ch === 'ai:token') {
        if (!currentReqId || !p.requestId || p.requestId === currentReqId) {
          renderAnswer(answerText + (p.token || ''));
        }
      } else if (ch === 'ai:replace') {
        if (!currentReqId || !p.requestId || p.requestId === currentReqId) {
          renderAnswer(p.text || '');
        }
      } else if (ch === 'ai:done') {
        if (p.error) { showWarn(p.error); setStatus('ok', '已连接'); }
        else { if (typeof p.text === 'string' && p.text) renderAnswer(p.text); setStatus('ok', '已就绪'); }
      } else if (ch === 'asr:warning' && p.message) {
        showWarn(p.message);
      } else if (ch === 'overlay:clear') {
        renderAnswer('');
        setStatus('ok', '已清空');
      } else if (ch === 'session:ended') {
        qEl.textContent = '';
        renderAnswer('');
        setStatus('ok', '已结束');
      }
    };
    ws.onclose = function() {
      setStatus('err', '已断开，重连中…');
      setTimeout(connect, retryMs);
      retryMs = Math.min(8000, retryMs * 2);
    };
    ws.onerror = function() {
      try { ws.close(); } catch (e) {}
    };
  }
  connect();
})();
</script>
</body>
</html>`
}
