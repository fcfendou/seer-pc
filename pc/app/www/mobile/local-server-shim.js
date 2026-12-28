/*
 * 单机版页面内服务端桥接。
 *
 * 启用方式：页面地址带 ?local=1。
 * 它把页面里的 WebSocket 连接到 Worker 中运行的虚拟 1863 TCP 服务端，
 * 因此 Ruffle 的 socketProxy 仍然可用，但不再需要 Node / Python / 8082 端口。
 */
(function () {
  "use strict";

  var params = new URLSearchParams(location.search);
  if (params.get("local") !== "1") return;

  // 原版登录界面会请求 http://www.51seer.com/ip；单机版改成本机 ip.txt，
  // 避免离线时反复 DNS/连接失败拖慢登录。
  (function patchNetwork() {
    try {
      var originalFetch = window.fetch && window.fetch.bind(window);
      if (originalFetch) {
        window.fetch = function (input, init) {
          try {
            var url = typeof input === "string" ? input : (input && input.url);
            if (url && /^https?:\/\/[^/]+\/ip(?:\.txt)?(?:[?#]|$)/i.test(url)) input = "/ip.txt";
          } catch (e) {}
          return originalFetch(input, init);
        };
      }
      var xhrOpen = window.XMLHttpRequest && window.XMLHttpRequest.prototype.open;
      if (xhrOpen) {
        window.XMLHttpRequest.prototype.open = function (method, url) {
          try {
            if (typeof url === "string" && /^https?:\/\/[^/]+\/ip(?:\.txt)?(?:[?#]|$)/i.test(url)) {
              arguments[1] = "/ip.txt";
            }
          } catch (e) {}
          return xhrOpen.apply(this, arguments);
        };
      }
    } catch (e) {}
  })();

  var NativeWebSocket = window.WebSocket;
  var Local = window.seerLocal = {
    enabled: true,
    ready: false,
    error: null,
    sockets: {},
    worker: null,
    state: "boot",
    onstatus: null
  };
  var readyResolve, readyReject;
  Local.readyPromise = new Promise(function (resolve, reject) {
    readyResolve = resolve;
    readyReject = reject;
  });
  // 旧内核可能没有 Promise.finally，这里不依赖它。
  Local.readyPromise.catch(function () {});

  var idSeq = 1;
  var sockets = Local.sockets;

  function $(id) { return document.getElementById(id); }
  function status(text, ok) {
    Local.state = text;
    try {
      var dot = $("statusDot"), label = $("statusText");
      if (dot) dot.className = ok === true ? "ok" : (ok === false ? "bad" : "wait");
      if (label) label.textContent = text;
      var tip = $("loadingTip");
      if (tip && !Local.ready) tip.textContent = text;
    } catch (e) {}
    try {
      if (typeof Local.onstatus === "function") Local.onstatus(text, ok);
    } catch (e) {}
  }

  var BOOT_TEXT = {
    db: "正在准备本地存档…",
    transport: "正在建立单机通信…",
    database: "正在初始化本地数据库…",
    config: "正在加载精灵/技能数据…",
    effects: "正在加载技能效果…",
    gameserver: "正在启动单机游戏服务…"
  };

  var DEBUG_WORKER = false;
  try { DEBUG_WORKER = new URLSearchParams(location.search).get("debug") === "1"; } catch (eD) {}
  function reportWorkerError(kind, msg) {
    try {
      if (window.__seerLog) window.__seerLog(kind, String(msg || ""), "worker", true);
    } catch (e) {}
  }
  function workerLog(text) {
    // 手机上每条包日志都要跨线程转发再写一次页面 console，开销很大；
    // 生产模式只保留错误，需要排查时在页面地址加 ?debug=1。
    if (!DEBUG_WORKER) return;
    try { console.log("[seer-local] " + text); } catch (e) {}
  }

  var worker;
  var starterSeq = 1;
  var starterPending = {};
  var DEBUG_PAGE = /(?:[?&])debug=1(?:&|$)/.test(location.search);
  try {
    worker = new Worker("/mobile/server/worker.js?v=70" + (DEBUG_PAGE ? "&debug=1" : ""));
  } catch (e) {
    Local.error = String(e);
    status("单机引擎无法启动：" + e, false);
    readyReject(e);
    return;
  }
  Local.worker = worker;
  Local.saveNow = function () {
    try {
      if (worker) worker.postMessage({ type: "save" });
    } catch (e) {
    }
  };
  Local.getStarterState = function () {
    return new Promise(function (resolve) {
      var id = starterSeq++;
      var timer = setTimeout(function () {
        if (starterPending[id]) {
          delete starterPending[id];
          resolve({ ready: false });
        }
      }, 5000);
      starterPending[id] = {
        resolve: function (v) { clearTimeout(timer); resolve(v); },
        reject: function () { clearTimeout(timer); resolve({ ready: false }); }
      };
      try {
        worker.postMessage({ type: "starterState", requestId: id });
      } catch (e) {
        clearTimeout(timer);
        delete starterPending[id];
        resolve({ ready: false });
      }
    });
  };
  Local.chooseStarter = function (petId) {
    return new Promise(function (resolve, reject) {
      var id = starterSeq++;
      var timer = setTimeout(function () {
        if (starterPending[id]) {
          delete starterPending[id];
          reject(new Error("九选一请求超时"));
        }
      }, 15000);
      starterPending[id] = {
        resolve: function (v) { clearTimeout(timer); resolve(v); },
        reject: function (e) { clearTimeout(timer); reject(e); }
      };
      try {
        worker.postMessage({ type: "starterChoose", requestId: id, petId: petId });
      } catch (e) {
        clearTimeout(timer);
        delete starterPending[id];
        reject(e);
      }
    });
  };
  Local.safeReset = function () {
    return new Promise(function (resolve, reject) {
      var id = starterSeq++;
      var timer = setTimeout(function () {
        if (starterPending[id]) {
          delete starterPending[id];
          reject(new Error("安全修复请求超时"));
        }
      }, 20000);
      starterPending[id] = {
        resolve: function (v) { clearTimeout(timer); resolve(v); },
        reject: function (e) { clearTimeout(timer); reject(e); }
      };
      try {
        worker.postMessage({ type: "safeReset", requestId: id });
      } catch (e) {
        clearTimeout(timer);
        delete starterPending[id];
        reject(e);
      }
    });
  };
  Local.testBattle = function () {
    return new Promise(function (resolve, reject) {
      var id = starterSeq++;
      var timer = setTimeout(function () {
        if (starterPending[id]) { delete starterPending[id]; reject(new Error("对战请求超时")); }
      }, 20000);
      starterPending[id] = {
        resolve: function (v) { clearTimeout(timer); resolve(v); },
        reject: function (e) { clearTimeout(timer); reject(e); }
      };
      try {
        worker.postMessage({ type: "testBattle", requestId: id });
      } catch (e) {
        clearTimeout(timer); delete starterPending[id]; reject(e);
      }
    });
  };
  Local.testArena = function () {
    return new Promise(function (resolve, reject) {
      var id = starterSeq++;
      var timer = setTimeout(function () {
        if (starterPending[id]) { delete starterPending[id]; reject(new Error("擂台请求超时")); }
      }, 20000);
      starterPending[id] = {
        resolve: function (v) { clearTimeout(timer); resolve(v); },
        reject: function (e) { clearTimeout(timer); reject(e); }
      };
      try {
        worker.postMessage({ type: "testArena", requestId: id });
      } catch (e) {
        clearTimeout(timer); delete starterPending[id]; reject(e);
      }
    });
  };
  function simpleTest(type, resultType, extra, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var id = starterSeq++;
      var timer = setTimeout(function () {
        if (starterPending[id]) { delete starterPending[id]; reject(new Error(type + " 请求超时")); }
      }, timeoutMs || 30000);
      starterPending[id] = {
        resolve: function (v) { clearTimeout(timer); resolve(v); },
        reject: function (e) { clearTimeout(timer); reject(e); }
      };
      var msg = { type: type, requestId: id };
      if (extra) { for (var k in extra) { if (Object.prototype.hasOwnProperty.call(extra, k)) msg[k] = extra[k]; } }
      try {
        worker.postMessage(msg);
      } catch (e) {
        clearTimeout(timer); delete starterPending[id]; reject(e);
      }
    });
  }
  Local.testStats = function () { return simpleTest("testStats", "testStatsResult", null, 10000); };
  Local.testWinPetKing = function (mode) { return simpleTest("testWinPetKing", "testWinPetKingResult", { mode: Number(mode) || 5 }); };
  Local.testWinArena = function () { return simpleTest("testWinArena", "testWinArenaResult"); };
  Local.testWinBoss = function (mapId, param2) {
    return new Promise(function (resolve, reject) {
      var id = starterSeq++;
      var timer = setTimeout(function () {
        if (starterPending[id]) { delete starterPending[id]; reject(new Error("BOSS胜利请求超时")); }
      }, 30000);
      starterPending[id] = {
        resolve: function (v) { clearTimeout(timer); resolve(v); },
        reject: function (e) { clearTimeout(timer); reject(e); }
      };
      try {
        worker.postMessage({ type: "testWinBoss", requestId: id, mapId: Number(mapId) || 0, param2: Number(param2) || 0 });
      } catch (e) {
        clearTimeout(timer); delete starterPending[id]; reject(e);
      }
    });
  };
  Local.testChallengeBoss = function (mapId, param2) {
    return new Promise(function (resolve, reject) {
      var id = starterSeq++;
      var timer = setTimeout(function () {
        if (starterPending[id]) { delete starterPending[id]; reject(new Error("BOSS请求超时")); }
      }, 20000);
      starterPending[id] = {
        resolve: function (v) { clearTimeout(timer); resolve(v); },
        reject: function (e) { clearTimeout(timer); reject(e); }
      };
      try {
        worker.postMessage({ type: "testChallengeBoss", requestId: id, mapId: Number(mapId) || 0, param2: Number(param2) || 0 });
      } catch (e) {
        clearTimeout(timer); delete starterPending[id]; reject(e);
      }
    });
  };
  Local.testPetKing = function (mode) {
    return new Promise(function (resolve, reject) {
      var id = starterSeq++;
      var timer = setTimeout(function () {
        if (starterPending[id]) { delete starterPending[id]; reject(new Error("精灵王请求超时")); }
      }, 20000);
      starterPending[id] = {
        resolve: function (v) { clearTimeout(timer); resolve(v); },
        reject: function (e) { clearTimeout(timer); reject(e); }
      };
      try {
        worker.postMessage({ type: "testPetKing", requestId: id, mode: Number(mode) || 5 });
      } catch (e) {
        clearTimeout(timer); delete starterPending[id]; reject(e);
      }
    });
  };
  status("单机引擎启动中…");

  worker.onerror = function (ev) {
    var msg = (ev && (ev.message || ev.filename)) || "Worker 运行错误";
    reportWorkerError("worker-error", msg);
    workerLog("worker error " + msg);
    Local.error = msg;
    if (!Local.ready) {
      status("单机引擎启动失败", false);
      try { readyReject(new Error(msg)); } catch (e) {}
      var err = $("errbar"), text = $("errtext");
      if (err && text) { text.textContent = "单机引擎启动失败：" + msg; err.hidden = false; }
      var loading = $("loading");
      if (loading) loading.classList.remove("show");
    }
  };

  worker.onmessage = function (ev) {
    var m = ev.data;
    if (!m || typeof m.type !== "string") return;

    if (m.type === "starterStateResult" || m.type === "starterChooseResult" || m.type === "safeResetResult" || m.type === "testBattleResult" || m.type === "testPetKingResult" || m.type === "testArenaResult" || m.type === "testChallengeBossResult" || m.type === "testWinBossResult" || m.type === "testWinPetKingResult" || m.type === "testWinArenaResult" || m.type === "testStatsResult") {
      var pending = starterPending[m.requestId];
      if (pending) {
        delete starterPending[m.requestId];
        if (m.type !== "starterStateResult" && m.ok === false) {
          pending.reject(new Error(m.error || "请求失败"));
        } else {
          pending.resolve(m);
        }
      }
      return;
    }
    if (m.type === "booting") {
      status(BOOT_TEXT[m.step] || ("正在启动单机服务：" + m.step));
      return;
    }
    if (m.type === "log") {
      var lv = String(m.level || "");
      if (lv === "error" || lv === "warn") reportWorkerError("worker-" + lv, m.text || "");
      workerLog(m.text || "");
      return;
    }
    if (m.type === "ready") {
      Local.ready = true;
      status("单机引擎已就绪（无需联网）", true);
      try { readyResolve(Local); } catch (e) {}
      // Worker 就绪前创建的连接在这里统一放行。
      for (var id in sockets) {
        if (Object.prototype.hasOwnProperty.call(sockets, id)) sockets[id]._open();
      }
      return;
    }
    if (m.type === "error") {
      var message = m.message || "单机服务启动失败";
      Local.error = message;
      reportWorkerError("worker-boot", message);
      workerLog("boot error " + message);
      status("单机服务启动失败", false);
      try { readyReject(new Error(message)); } catch (e) {}
      var bar = $("errbar"), barText = $("errtext");
      if (bar && barText) { barText.textContent = "单机服务启动失败：" + message; bar.hidden = false; }
      var load = $("loading");
      if (load) load.classList.remove("show");
      return;
    }
    if (m.type === "data") {
      var sock = sockets[m.id];
      if (sock) sock._receive(m.data);
      return;
    }
    if (m.type === "close") {
      var closed = sockets[m.id];
      if (closed) closed._remoteClose(m.code, m.reason);
    }
  };

  // 只接管发往本机 8082 的代理地址；其它 WebSocket 保持原生行为。
  function isProxyUrl(url) {
    try {
      var u = new URL(String(url), location.href);
      if (u.protocol !== "ws:" && u.protocol !== "wss:") return false;
      var host = u.hostname;
      var localHost = host === "127.0.0.1" || host === "localhost" || host === location.hostname;
      return localHost && (u.port === "8082" || u.port === "");
    } catch (e) {
      return false;
    }
  }

  function FakeWebSocket(url, protocols) {
    if (!(this instanceof FakeWebSocket)) return new FakeWebSocket(url, protocols);
    if (!isProxyUrl(url)) return new NativeWebSocket(url, protocols);

    this.url = String(url);
    this.protocol = "";
    this.extensions = "";
    this.bufferedAmount = 0;
    this.binaryType = "blob";
    this.readyState = 0; // CONNECTING
    this.onopen = null;
    this.onmessage = null;
    this.onerror = null;
    this.onclose = null;

    this._id = idSeq++;
    this._listeners = {};
    this._queue = [];
    this._closed = false;
    this._connSent = false;
    sockets[this._id] = this;
    workerLog("socket #" + this._id + " connecting " + this.url);
    // Worker 已就绪时，构造后立刻排队打开；异步是为了让 Ruffle 先挂上 onopen。
    if (Local.ready) {
      var self = this;
      setTimeout(function () { self._open(); }, 0);
    }
  }
  FakeWebSocket.CONNECTING = 0;
  FakeWebSocket.OPEN = 1;
  FakeWebSocket.CLOSING = 2;
  FakeWebSocket.CLOSED = 3;
  FakeWebSocket.prototype.CONNECTING = 0;
  FakeWebSocket.prototype.OPEN = 1;
  FakeWebSocket.prototype.CLOSING = 2;
  FakeWebSocket.prototype.CLOSED = 3;

  FakeWebSocket.prototype.addEventListener = function (type, fn) {
    if (!fn) return;
    (this._listeners[type] || (this._listeners[type] = [])).push(fn);
  };
  FakeWebSocket.prototype.removeEventListener = function (type, fn) {
    var list = this._listeners[type];
    if (!list) return;
    this._listeners[type] = list.filter(function (x) { return x !== fn; });
  };
  FakeWebSocket.prototype.dispatchEvent = function (ev) {
    this._emit(ev.type, ev);
    return true;
  };
  FakeWebSocket.prototype._emit = function (type, ev) {
    var handler = this["on" + type];
    if (typeof handler === "function") {
      try { handler.call(this, ev); } catch (e) { workerLog("on" + type + " error " + e); }
    }
    var list = this._listeners[type] || [];
    for (var i = 0; i < list.length; i++) {
      try { list[i].call(this, ev); } catch (e) { workerLog(type + " listener error " + e); }
    }
  };
  FakeWebSocket.prototype._event = function (type, extra) {
    var ev = {
      type: type,
      target: this,
      currentTarget: this,
      bubbles: false,
      cancelable: false,
      defaultPrevented: false,
      preventDefault: function () {},
      stopPropagation: function () {}
    };
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) ev[k] = extra[k];
    return ev;
  };

  FakeWebSocket.prototype._open = function () {
    if (this._closed || this.readyState !== 0) return;
    if (!this._connSent) {
      this._connSent = true;
      worker.postMessage({ type: "connect", id: this._id });
    }
    this.readyState = 1;
    // 先排空连接后立刻发出的数据，再通知 open。
    var q = this._queue; this._queue = [];
    for (var i = 0; i < q.length; i++) worker.postMessage({ type: "data", id: this._id, data: q[i] });
    this._emit("open", this._event("open"));
    workerLog("socket #" + this._id + " open");
  };

  FakeWebSocket.prototype._receive = function (data) {
    if (this.readyState !== 1) return;
    var size = (data instanceof ArrayBuffer) ? data.byteLength : (data && data.byteLength) || 0;
    Local.rxBytes = (Local.rxBytes || 0) + size;
    workerLog("socket #" + this._id + " rx " + size);
    var payload = data;
    if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
      if (this.binaryType !== "blob") {
        payload = (data instanceof ArrayBuffer) ? data :
          data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
      } else {
        payload = new Blob([data]);
      }
    }
    this._emit("message", this._event("message", { data: payload }));
  };

  // Ruffle 的 WebSocket.send 可能传 Blob（默认 binaryType=blob）。
  // 先转成 ArrayBuffer 再交给 Worker，绝不能 String(Blob) 变成 "[object Blob]"。
  FakeWebSocket.prototype._sendPayload = function (data) {
    if (data && typeof data.arrayBuffer === "function") {
      var self = this;
      data.arrayBuffer().then(function (buf) { self._sendBuffer(buf); }).catch(function (e) {
        workerLog("blob read error " + e);
      });
      return;
    }
    this._sendBuffer(data);
  };

  FakeWebSocket.prototype._sendBuffer = function (data) {
    if (this._closed || this.readyState === 2 || this.readyState === 3) return;
    var bytes;
    if (typeof data === "string") {
      bytes = new TextEncoder().encode(data).buffer;
    } else if (data instanceof ArrayBuffer) {
      bytes = data.slice(0);
    } else if (ArrayBuffer.isView(data)) {
      bytes = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    } else {
      bytes = new TextEncoder().encode(String(data)).buffer;
    }
    if (this.readyState === 0) { this._queue.push(bytes); return; }
    Local.txBytes = (Local.txBytes || 0) + bytes.byteLength;
    workerLog("socket #" + this._id + " tx " + bytes.byteLength);
    worker.postMessage({ type: "data", id: this._id, data: bytes });
  };

  FakeWebSocket.prototype.send = function (data) {
    if (this._closed || this.readyState === 2 || this.readyState === 3) {
      throw new Error("InvalidStateError: WebSocket is already in CLOSING or CLOSED state.");
    }
    this._sendPayload(data);
  };

  FakeWebSocket.prototype.close = function (code, reason) {
    if (this._closed) return;
    this._closed = true;
    this.readyState = 2;
    try { worker.postMessage({ type: "close", id: this._id, code: code || 1000, reason: reason || "" }); } catch (e) {}
    var self = this;
    setTimeout(function () {
      self.readyState = 3;
      delete sockets[self._id];
      self._emit("close", self._event("close", { code: code || 1000, reason: reason || "", wasClean: true }));
    }, 0);
  };

  FakeWebSocket.prototype._remoteClose = function (code, reason) {
    if (this._closed) return;
    this._closed = true;
    this.readyState = 3;
    delete sockets[this._id];
    this._emit("close", this._event("close", { code: code || 1006, reason: reason || "", wasClean: code === 1000 }));
  };

  try {
    window.WebSocket = FakeWebSocket;
  } catch (e) {
    // 极少数 WebView 不允许覆盖构造器，退回原生 WS（即需要 8082 联机）。
    Local.enabled = false;
    Local.error = "无法接管 WebSocket：" + e;
  }
})();
