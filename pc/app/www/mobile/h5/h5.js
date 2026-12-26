/*
 * 赛洛奥号 · 新客户端（H5 逻辑层，直连原版协议）
 *
 * 不加载 Ruffle / 不跑 SWF。页面通过 local-server-shim.js 连接 Worker 里的
 * GameServer，按原版 SocketImpl 协议（17 字节头 + 大端序）收发数据包：
 *   104 主登录 → 108 建角色（仅新号）→ 1001 游戏登录
 *   2004 野怪列表 / 2101 走路 / 2301 精灵详情 / 2306 治疗 / 2308 设首发
 *   2408 打野怪 → 2503 准备 → 2404 确认 → 2504 开战
 *   2405 使用技能 → 2505 结算 → 2506 战斗结束
 */
(function () {
  "use strict";

  try {
    var qs = new URLSearchParams(location.search);
    if (qs.get("local") !== "1") {
      var path = location.pathname;
      if (!/index\.html$/i.test(path)) {
        path = path.replace(/\/?$/, "/") + "index.html";
      }
      location.replace(path + "?local=1&app=1");
      return;
    }
  } catch (e0) {}

  /* ================= 常量 ================= */
  var CMD = {
    MAIN_LOGIN: 104,
    CREATE_ROLE: 108,
    LOGIN: 1001,
    MAP_OGRE_LIST: 2004,
    PEOPLE_WALK: 2101,
    GET_PET_INFO: 2301,
    PET_CURE: 2306,
    PET_DEFAULT: 2308,
    FIGHT_NPC_MONSTER: 2408,
    READY_TO_FIGHT: 2404,
    USE_SKILL: 2405,
    CHANGE_PET: 2407,
    ESCAPE_FIGHT: 2410,
    NOTE_READY: 2503,
    NOTE_START: 2504,
    NOTE_USE_SKILL: 2505,
    FIGHT_OVER: 2506
  };

  var PET_NAMES = {
    1: "布布种子", 4: "小火猴", 7: "伊优",
    4000001: "兔小子", 4000004: "吉拉", 4000007: "滴滴",
    5000001: "喵喵", 5000004: "火花", 5000007: "水蓝蓝",
    124: "英卡洛斯"
  };
  var MAP_NAMES = { 1: "赛尔号飞船", 8: "机械室", 515: "新手飞船" };

  var $ = function (id) { return document.getElementById(id); };
  var utf8Enc = new TextEncoder();
  var utf8Dec = new TextDecoder("utf-8");

  /* ================= 基础工具 ================= */
  function toast(msg, ms) {
    var el = $("toast");
    if (!el) return;
    el.textContent = String(msg || "");
    el.hidden = false;
    if (el.__timer) clearTimeout(el.__timer);
    el.__timer = setTimeout(function () { el.hidden = true; }, ms || 2600);
  }
  function showErr(msg) {
    var bar = $("errbar"), text = $("errtext");
    if (!bar || !text) { toast(msg); return; }
    text.textContent = String(msg || "未知错误");
    bar.hidden = false;
    if (bar.__timer) clearTimeout(bar.__timer);
    bar.__timer = setTimeout(function () { bar.hidden = true; }, 8000);
  }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function readFixed(bytes, off, len) {
    var end = off, limit = Math.min(off + len, bytes.length);
    while (end < limit && bytes[end] !== 0) end++;
    try { return utf8Dec.decode(bytes.subarray(off, end)); } catch (e) { return ""; }
  }
  function fixedStrToBytes(s, len) {
    var src = utf8Enc.encode(String(s == null ? "" : s));
    var out = new Uint8Array(len);
    out.set(src.subarray(0, Math.min(src.length, len)));
    return out;
  }
  function petName(id, fallback) {
    return (fallback && String(fallback).trim()) || PET_NAMES[id] || ("精灵 #" + id);
  }
  function initialOf(name) { return String(name || "?").slice(0, 1); }

  /* ================= MD5（登录密码摘要） ================= */
  function md5hex(input) {
    var bytes = utf8Enc.encode(String(input == null ? "" : input));
    var len = bytes.length;
    var total = (((len + 9) + 63) >> 6) << 6;
    var buf = new Uint8Array(total);
    buf.set(bytes);
    buf[len] = 0x80;
    var dv = new DataView(buf.buffer);
    dv.setUint32(total - 8, (len * 8) >>> 0, true);
    dv.setUint32(total - 4, Math.floor((len * 8) / 4294967296), true);

    var a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    var S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    var K = new Int32Array(64);
    for (var k = 0; k < 64; k++) {
      K[k] = (Math.floor(Math.abs(Math.sin(k + 1)) * 4294967296)) | 0;
    }
    var M = new Int32Array(16);
    for (var off = 0; off < total; off += 64) {
      for (var i = 0; i < 16; i++) M[i] = dv.getInt32(off + i * 4, true);
      var A = a0, B = b0, C = c0, D = d0;
      for (var j = 0; j < 64; j++) {
        var F, g;
        if (j < 16) { F = (B & C) | (~B & D); g = j; }
        else if (j < 32) { F = (D & B) | (~D & C); g = (5 * j + 1) % 16; }
        else if (j < 48) { F = B ^ C ^ D; g = (3 * j + 5) % 16; }
        else { F = C ^ (B | ~D); g = (7 * j) % 16; }
        var s = S[(j >> 4) * 4 + (j % 4)];
        var sum = (A + F + K[j] + M[g]) | 0;
        var rot = (sum << s) | (sum >>> (32 - s));
        var tmp = D;
        D = C; C = B;
        B = (B + rot) | 0;
        A = tmp;
      }
      a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
    }
    var out = new Uint8Array(16);
    var odv = new DataView(out.buffer);
    odv.setInt32(0, a0, true); odv.setInt32(4, b0, true);
    odv.setInt32(8, c0, true); odv.setInt32(12, d0, true);
    var hex = "";
    for (var q = 0; q < 16; q++) hex += (out[q] < 16 ? "0" : "") + out[q].toString(16);
    return hex;
  }

  /* ================= 二进制读写（大端序，和 AS3 ByteArray 一致） ================= */
  function Writer(cap) {
    this.buf = new Uint8Array(cap || 64);
    this.len = 0;
  }
  Writer.prototype._need = function (n) {
    if (this.len + n <= this.buf.length) return;
    var size = Math.max(this.buf.length * 2, this.len + n + 32);
    var next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  };
  Writer.prototype.u8 = function (v) { this._need(1); this.buf[this.len++] = v & 255; return this; };
  Writer.prototype.u16 = function (v) {
    this._need(2);
    this.buf[this.len++] = (v >>> 8) & 255;
    this.buf[this.len++] = v & 255;
    return this;
  };
  Writer.prototype.u32 = function (v) {
    var n = v >>> 0;
    this._need(4);
    this.buf[this.len++] = (n >>> 24) & 255;
    this.buf[this.len++] = (n >>> 16) & 255;
    this.buf[this.len++] = (n >>> 8) & 255;
    this.buf[this.len++] = n & 255;
    return this;
  };
  Writer.prototype.i32 = function (v) { return this.u32(v >>> 0); };
  Writer.prototype.bytes = function (arr) {
    this._need(arr.length);
    this.buf.set(arr, this.len);
    this.len += arr.length;
    return this;
  };
  Writer.prototype.cstr = function (s, n) { return this.bytes(fixedStrToBytes(s, n)); };
  Writer.prototype.out = function () { return this.buf.slice(0, this.len); };

  function Reader(bytes, off) {
    this.u8 = bytes || new Uint8Array(0);
    this.dv = new DataView(this.u8.buffer, this.u8.byteOffset, this.u8.byteLength);
    this.off = off || 0;
  }
  Reader.prototype.need = function (n) {
    if (this.off + n > this.u8.length) throw new Error("数据包长度不足");
  };
  Reader.prototype.u8 = function () { this.need(1); return this.u8[this.off++]; };
  Reader.prototype.u16 = function () {
    this.need(2);
    var v = (this.u8[this.off] << 8) | this.u8[this.off + 1];
    this.off += 2;
    return v;
  };
  Reader.prototype.u32 = function () { this.need(4); var v = this.dv.getUint32(this.off); this.off += 4; return v; };
  Reader.prototype.i32 = function () { this.need(4); var v = this.dv.getInt32(this.off); this.off += 4; return v; };
  Reader.prototype.str = function (n) {
    this.need(n);
    var s = readFixed(this.u8, this.off, n);
    this.off += n;
    return s;
  };
  Reader.prototype.skip = function (n) { this.need(n); this.off += n; };
  Reader.prototype.bytes = function (n) { this.need(n); var v = this.u8.slice(this.off, this.off + n); this.off += n; return v; };

  /* ================= 网络 ================= */
  var Net = {
    ws: null,
    rx: new Uint8Array(0),
    userID: 0,
    connected: false,
    closing: false,
    waiters: {},
    handlers: {},

    connect: function () {
      var self = this;
      return new Promise(function (resolve, reject) {
        var ws;
        try {
          ws = new WebSocket("ws://127.0.0.1:8082/");
        } catch (e) {
          reject(new Error("无法创建本地连接：" + e.message));
          return;
        }
        ws.binaryType = "arraybuffer";
        var settled = false;
        var timer = setTimeout(function () {
          if (settled) return;
          settled = true;
          try { ws.close(); } catch (e) {}
          reject(new Error("连接单机引擎超时"));
        }, 20000);
        ws.onopen = function () {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          self.ws = ws;
          self.connected = true;
          self.rx = new Uint8Array(0);
          resolve();
        };
        ws.onerror = function () {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(new Error("连接单机引擎失败"));
        };
        ws.onclose = function () {
          self.connected = false;
          if (!self.closing) onDisconnect();
        };
        ws.onmessage = function (ev) { self._onData(ev.data); };
      });
    },

    _onData: function (data) {
      var self = this;
      if (data instanceof ArrayBuffer) {
        self._append(new Uint8Array(data));
      } else if (data && typeof data.arrayBuffer === "function") {
        data.arrayBuffer().then(function (b) { self._append(new Uint8Array(b)); }).catch(function () {});
      }
    },

    _append: function (chunk) {
      if (!chunk || !chunk.length) return;
      var next = new Uint8Array(this.rx.length + chunk.length);
      next.set(this.rx);
      next.set(chunk, this.rx.length);
      this.rx = next;
      this._parse();
    },

    _parse: function () {
      while (this.rx.length >= 4) {
        var dv = new DataView(this.rx.buffer, this.rx.byteOffset, this.rx.byteLength);
        var total = dv.getUint32(0);
        if (total < 17 || total > 20 * 1024 * 1024) {
          this.rx = new Uint8Array(0);
          return;
        }
        if (this.rx.length < total) return;
        var cmd = dv.getUint32(5);
        var result = dv.getInt32(13);
        var body = this.rx.slice(17, total);
        this.rx = this.rx.slice(total);
        this._dispatch(cmd, result, body);
      }
    },

    _dispatch: function (cmd, result, body) {
      var waiter = this.waiters[cmd];
      if (waiter) {
        delete this.waiters[cmd];
        clearTimeout(waiter.timer);
        waiter.resolve({ result: result, body: body });
        return;
      }
      var handler = this.handlers[cmd];
      if (handler) {
        try { handler(result, body); }
        catch (e) { console.error("[h5] handler " + cmd + " 出错", e); }
      }
    },

    on: function (cmd, fn) { this.handlers[cmd] = fn; },

    request: function (cmd, body, timeout) {
      var self = this;
      return new Promise(function (resolve, reject) {
        var timer = setTimeout(function () {
          if (self.waiters[cmd]) {
            delete self.waiters[cmd];
            reject(new Error("请求超时（" + cmd + "）"));
          }
        }, timeout || 12000);
        self.waiters[cmd] = { resolve: resolve, timer: timer };
        try {
          self.send(cmd, body);
        } catch (e) {
          clearTimeout(timer);
          delete self.waiters[cmd];
          reject(e);
        }
      });
    },

    send: function (cmd, body) {
      if (!this.ws || !this.connected) throw new Error("尚未连接单机引擎");
      var payload = body || new Uint8Array(0);
      var total = 17 + payload.length;
      var packet = new Uint8Array(total);
      var dv = new DataView(packet.buffer);
      dv.setUint32(0, total);
      packet[4] = 0x31; // 协议版本 "1"
      dv.setUint32(5, cmd);
      dv.setUint32(9, this.userID >>> 0);
      dv.setInt32(13, 0);
      packet.set(payload, 17);
      this.ws.send(packet.buffer);
    },

    close: function () {
      this.closing = true;
      try { if (this.ws) this.ws.close(); } catch (e) {}
      this.connected = false;
    }
  };

  /* ================= 状态 ================= */
  var state = {
    creds: null,
    player: null,
    pets: [],
    ogres: [],
    mapID: 1,
    battle: null,
    auto: false,
    pendingFight: false,
    lastWalk: 0,
    lastRefresh: 0,
    booted: false
  };

  /* ================= 屏幕切换 ================= */
  function showScreen(id) {
    ["login", "map"].forEach(function (name) {
      var el = $(name);
      if (el) el.hidden = (name !== id);
    });
  }
  function hideModals() {
    var bag = $("bagModal"); if (bag) bag.hidden = true;
    var battle = $("battleModal"); if (battle) battle.hidden = true;
  }

  /* ================= 登录 ================= */
  function loginErrorText(code) {
    switch (Number(code)) {
      case 5001: return "账号不存在或系统错误";
      case 5003: return "密码错误，请检查密码";
      case 5006: return "账号已被永久封停";
      case 5007: return "账号封停 24 小时";
      case 5015: return "账号封停 7 天";
      case 5016: return "账号封停 14 天";
      default: return "登录失败（" + code + "）";
    }
  }

  function createRole(account, nick) {
    var w = new Writer(24);
    w.u32(Number(account));
    w.cstr(nick, 16);
    w.u32(0);
    return Net.request(CMD.CREATE_ROLE, w.out(), 15000);
  }

  function doLogin(account, pwd, nick) {
    state.creds = { account: account, pwd: pwd, nick: nick };
    return new Promise(function (resolve, reject) {
      var md5 = md5hex(pwd);
      var body = new Uint8Array(32);
      for (var i = 0; i < 32; i++) body[i] = md5.charCodeAt(i);
      Net.userID = Number(account);
      Net.request(CMD.MAIN_LOGIN, body, 15000).then(function (r) {
        if (r.result !== 0) throw new Error(loginErrorText(r.result));
        if (!r.body || r.body.length < 16) throw new Error("主登录响应异常");
        var dv = new DataView(r.body.buffer, r.body.byteOffset, r.body.byteLength);
        var roleCreated = r.body.length >= 20 ? dv.getUint32(16) : 0;
        var session = r.body.slice(0, 16);
        if (roleCreated) return session;
        return createRole(account, nick).then(function (cr) {
          if (cr.result !== 0) throw new Error("创建角色失败（" + cr.result + "）");
          if (!cr.body || cr.body.length < 16) throw new Error("创建角色响应异常");
          return cr.body.slice(0, 16);
        });
      }).then(function (session) {
        var w = new Writer(16);
        w.bytes(session);
        return Net.request(CMD.LOGIN, w.out(), 25000);
      }).then(function (r) {
        if (r.result !== 0) throw new Error(loginErrorText(r.result));
        applyLogin(r.body);
        resolve();
      }).catch(reject);
    });
  }

  function applyLogin(body) {
    if (!body || body.length < 934) throw new Error("登录数据不完整");
    var dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
    var player = {
      userID: dv.getUint32(0),
      nick: readFixed(body, 8, 16) || "赛尔",
      color: dv.getUint32(32),
      energy: dv.getUint32(40),
      coins: dv.getUint32(44),
      mapID: dv.getUint32(52) || 1,
      x: dv.getUint32(56) || 500,
      y: dv.getUint32(60) || 300
    };
    if (!player.userID) throw new Error("登录返回的账号无效");
    state.player = player;
    state.mapID = player.mapID;
    Net.userID = player.userID;
    applySceneArt();

    var off = 934; // 434 基础信息 + 500 任务状态
    var r = new Reader(body, off);
    var count = r.u32();
    if (count > 200) throw new Error("精灵数量异常");
    var pets = [];
    for (var i = 0; i < count; i++) {
      var pet = parsePet(r);
      pet.isDefault = (i === 0);
      pets.push(pet);
    }
    state.pets = pets;
    if (state.battle) closeBattleUi();
    renderHud();
    renderAvatar();
    renderOgres();
    renderBag();
    showScreen("map");
    $("loginMsg").textContent = "";
    saveCreds();
    toast("欢迎回来，" + player.nick, 1800);
    try {
      if (new URLSearchParams(location.search).get("from") === "classic") {
        setTimeout(function () {
          toast("经典版已崩溃，已切到新客户端；存档已保存", 5000);
        }, 1000);
      }
    } catch (eFrom) {}
    refreshPets();
  }

  function parsePet(r) {
    var id = r.u32();
    var name = r.str(16);
    r.u32();            // dv
    r.u32();            // nature
    var level = r.u32();
    r.u32();            // exp
    r.u32();            // lvExp
    r.u32();            // nextLvExp
    var hp = r.u32();
    var maxHp = r.u32();
    r.u32();            // attack
    r.u32();            // defence
    r.u32();            // s_a
    r.u32();            // s_d
    r.u32();            // speed
    r.skip(6 * 4);      // ev hp/atk/def/sa/sd/sp
    var skillCount = r.u32();
    var skills = [];
    for (var i = 0; i < 4; i++) {
      var sid = r.u32();
      r.u32();          // pp
      if (i < skillCount) skills.push(sid);
    }
    var catchTime = r.u32();
    r.u32();            // catchMap
    r.u32();            // catchRect
    r.u32();            // catchLevel
    var effectCount = r.u16();
    if (effectCount > 0) r.skip(effectCount * 24);
    return {
      id: id,
      name: petName(id, name),
      level: level,
      hp: hp,
      maxHp: maxHp,
      catchTime: catchTime,
      skills: skills,
      isDefault: false
    };
  }

  /* ================= HUD / 地图 ================= */
  function applySceneArt() {
    var scene = $("scene");
    if (!scene) return;
    if (state.mapID === 1) scene.classList.add("art1");
    else scene.classList.remove("art1");
  }

  function renderHud() {
    var p = state.player;
    if (!p) return;
    $("hudNick").textContent = p.nick;
    $("hudCoins").textContent = "赛尔豆 " + p.coins;
    $("hudEnergy").textContent = "能源 " + p.energy;
    $("hudMap").textContent = MAP_NAMES[state.mapID] || ("地图 " + state.mapID);
    $("avatarName").textContent = p.nick;
    $("avatarFace").textContent = initialOf(p.nick);
  }

  function positionAvatar() {
    var p = state.player;
    if (!p) return;
    var el = $("playerAvatar");
    el.style.left = (Math.max(0, Math.min(960, p.x)) / 960 * 100) + "%";
    el.style.top = (Math.max(0, Math.min(560, p.y)) / 560 * 100) + "%";
  }

  function renderAvatar() {
    var p = state.player;
    if (!p) return;
    $("avatarName").textContent = p.nick;
    $("avatarFace").textContent = initialOf(p.nick);
    positionAvatar();
  }

  function emptyOgres() {
    var arr = [];
    for (var i = 0; i < 9; i++) arr.push({ petId: 0, shiny: 0 });
    return arr;
  }

  function renderOgres() {
    var wrap = $("ogres");
    if (!wrap) return;
    wrap.innerHTML = "";
    for (var i = 0; i < 9; i++) {
      var ogre = state.ogres[i] || { petId: 0, shiny: 0 };
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ogre" + (ogre.petId ? "" : " empty");
      btn.setAttribute("data-index", String(i));
      var orb = document.createElement("span");
      orb.className = "orb";
      if (ogre.petId >= 2000000) {
        var pic = document.createElement("img");
        pic.className = "ogre-pic";
        pic.alt = "";
        pic.src = "/aola/" + ogre.petId + ".png";
        pic.onerror = function () { this.style.display = "none"; };
        orb.appendChild(pic);
      }
      if (ogre.shiny) {
        orb.style.background = "radial-gradient(circle at 35% 30%,#fff4c2,#ffd35c 45%,#c98a12 75%)";
        orb.style.boxShadow = "0 0 12px rgba(255,210,90,.8)";
      }
      var label = document.createElement("span");
      var kind = state.mapID === 1 ? "训练" : "野生";
      label.textContent = ogre.petId ? (kind + " · " + (PET_NAMES[ogre.petId] || ("#" + ogre.petId))) : "空";
      btn.appendChild(orb);
      btn.appendChild(label);
      btn.addEventListener("click", (function (index) {
        return function (ev) {
          ev.stopPropagation();
          startFight(index);
        };
      })(i));
      wrap.appendChild(btn);
    }
  }

  function onOgreList(body) {
    var r = new Reader(body);
    var ids = [], shinyArr = [];
    for (var i = 0; i < 9; i++) ids.push(r.u32());
    for (var j = 0; j < 9; j++) shinyArr.push(r.u32());
    state.ogres = ids.map(function (id, idx) { return { petId: id, shiny: shinyArr[idx] || 0 }; });
    renderOgres();
  }

  function walkTo(x, y) {
    var now = Date.now();
    if (now - state.lastWalk < 280) return;
    state.lastWalk = now;
    var p = state.player;
    if (!p) return;
    p.x = Math.max(20, Math.min(940, Math.round(x)));
    p.y = Math.max(30, Math.min(520, Math.round(y)));
    positionAvatar();
    var w = new Writer(16);
    w.u32(0);          // walkType
    w.u32(p.x);
    w.u32(p.y);
    w.u32(0);          // amf 数据长度
    try { Net.send(CMD.PEOPLE_WALK, w.out()); } catch (e) { console.warn(e); }
  }

  function onWalk(body) {
    var r = new Reader(body);
    var walkType = r.u32();
    var userID = r.u32();
    var x = r.u32();
    var y = r.u32();
    r.u32(); // amf 长度
    if (state.player && userID === state.player.userID) {
      state.player.x = x;
      state.player.y = y;
      positionAvatar();
    }
  }

  /* ================= 精灵包 ================= */
  function petFaceNode(pet) {
    if (pet.id >= 2000000) {
      var img = document.createElement("img");
      img.alt = "";
      img.src = "/aola/" + pet.id + ".png";
      img.onerror = function () {
        var span = document.createElement("span");
        span.textContent = initialOf(pet.name);
        if (this.parentNode) this.parentNode.appendChild(span);
        if (this.parentNode) this.parentNode.removeChild(this);
      };
      return img;
    }
    var fallback = document.createElement("span");
    fallback.textContent = initialOf(pet.name);
    return fallback;
  }

  function fillFace(el, pet) {
    if (!el) return;
    el.innerHTML = "";
    el.appendChild(petFaceNode(pet));
  }

  function hpClass(hp, maxHp) {
    var pct = maxHp > 0 ? hp / maxHp : 0;
    if (pct <= 0.25) return "low";
    if (pct <= 0.55) return "mid";
    return "";
  }

  function renderBag() {
    var grid = $("bagGrid");
    if (!grid) return;
    grid.innerHTML = "";
    if (!state.pets.length) {
      grid.innerHTML = '<div class="hint" style="grid-column:1/-1;text-align:center;padding:20px">背包里还没有精灵</div>';
      return;
    }
    state.pets.slice(0, 6).forEach(function (pet) {
      var card = document.createElement("div");
      card.className = "pet" + (pet.isDefault ? " isdefault" : "");
      var pct = pet.maxHp > 0 ? Math.max(0, Math.min(100, pet.hp / pet.maxHp * 100)) : 0;
      card.innerHTML =
        '<div class="pet-top">' +
          '<div class="pet-face"></div>' +
          '<div class="pet-info">' +
            '<div class="pet-name">' + esc(pet.name) + (pet.isDefault ? ' <span style="color:#5fe0a0;font-size:10px">首发</span>' : '') + '</div>' +
            '<div class="pet-meta">Lv.' + pet.level + ' · HP ' + pet.hp + '/' + pet.maxHp + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="hpbar"><div class="hpfill ' + hpClass(pet.hp, pet.maxHp) + '" style="width:' + pct + '%"></div></div>' +
        '<div class="pet-bottom">' +
          '<span class="hp-text">' + pet.hp + '/' + pet.maxHp + '</span>' +
          '<button class="small" type="button" data-ct="' + pet.catchTime + '"' + (pet.isDefault ? ' disabled' : '') + '>' + (pet.isDefault ? '出战中' : '设为首发') + '</button>' +
        '</div>';
      var face = card.querySelector(".pet-face");
      if (face) fillFace(face, pet);
      var btn = card.querySelector("button[data-ct]");
      if (btn && !pet.isDefault) {
        btn.addEventListener("click", function () { setDefaultPet(pet); });
      }
      grid.appendChild(card);
    });
  }

  function refreshPets() {
    if (!state.player) return;
    state.lastRefresh = Date.now();
    state.pets.forEach(function (pet) {
      var w = new Writer(4);
      w.u32(pet.catchTime);
      try { Net.send(CMD.GET_PET_INFO, w.out()); } catch (e) {}
    });
  }

  function onPetInfo(body) {
    if (!body || body.length < 24) return;
    try {
      var r = new Reader(body);
      var fresh = parsePet(r);
      var replaced = false;
      for (var i = 0; i < state.pets.length; i++) {
        if (state.pets[i].catchTime === fresh.catchTime) {
          fresh.isDefault = state.pets[i].isDefault;
          state.pets[i] = fresh;
          replaced = true;
          break;
        }
      }
      if (!replaced && state.pets.length < 6) {
        fresh.isDefault = false;
        state.pets.push(fresh);
      }
      sortPets();
      if (!$("bagModal").hidden) renderBag();
    } catch (e) {
      console.warn("[h5] 解析精灵详情失败", e);
    }
  }

  function sortPets() {
    state.pets.sort(function (a, b) {
      if (a.isDefault && !b.isDefault) return -1;
      if (!a.isDefault && b.isDefault) return 1;
      return a.catchTime - b.catchTime;
    });
  }

  function setDefaultPet(pet) {
    var w = new Writer(4);
    w.u32(pet.catchTime);
    Net.request(CMD.PET_DEFAULT, w.out(), 8000).then(function (r) {
      if (r.result !== 0) throw new Error("结果码 " + r.result);
      state.pets.forEach(function (p) { p.isDefault = (p.catchTime === pet.catchTime); });
      sortPets();
      renderBag();
      toast("已设为首发：" + pet.name, 1600);
    }).catch(function (e) {
      toast("设置首发失败：" + e.message);
    });
  }

  function cureAll() {
    var w = new Writer(8);
    w.u32(0); // 0 = 全部治疗
    w.u32(0);
    Net.request(CMD.PET_CURE, w.out(), 8000).then(function (r) {
      if (r.result !== 0) throw new Error("结果码 " + r.result);
      state.pets.forEach(function (p) { p.hp = p.maxHp; });
      renderBag();
      toast("全体治疗完成", 1600);
    }).catch(function (e) {
      toast("治疗失败：" + e.message);
    });
  }

  /* ================= 战斗 ================= */
  function readFighter(r) {
    var userID = r.u32();
    var nick = r.str(16);
    var count = r.u32();
    if (count > 12) throw new Error("战斗精灵数量异常");
    var pets = [];
    for (var i = 0; i < count; i++) {
      var petId = r.u32();
      var skillCount = r.u32();
      if (skillCount > 16) throw new Error("技能数量异常");
      var skills = [];
      for (var j = 0; j < skillCount; j++) skills.push(r.u32());
      pets.push({ petId: petId, skills: skills });
    }
    return { userID: userID, nick: nick, pets: pets };
  }

  function readFightPet(r) {
    var userID = r.u32();
    var petID = r.u32();
    var name = r.str(16);
    var catchTime = r.u32();
    var hp = r.u32();
    var maxHp = r.u32();
    var level = r.u32();
    var catchable = r.u32();
    return { userID: userID, petID: petID, name: name, catchTime: catchTime, hp: hp, maxHp: maxHp, level: level, catchable: catchable };
  }

  function readAttack(r) {
    var a = {};
    a.userId = r.u32();
    a.skillId = r.u32();
    a.atkTimes = r.u32();
    a.lostHP = r.u32();
    a.gainHP = r.i32();
    a.remainHp = r.i32();
    a.maxHp = r.u32();
    a.state = r.u32();
    var n = r.u32();
    if (n > 16) throw new Error("攻击技能数量异常");
    a.skills = [];
    for (var i = 0; i < n; i++) {
      a.skills.push({ id: r.u32(), pp: r.u32() });
    }
    a.isCrit = r.u32();
    r.skip(20);
    return a;
  }

  function onNoteReady(body) {
    var r = new Reader(body);
    r.u32(); // 预留位
    var player = readFighter(r);
    var enemy = readFighter(r);
    if (state.battle) closeBattleUi();
    var lead = player.pets.length ? player.pets[0] : null;
    state.battle = {
      phase: "ready", started: false, over: false, busy: true,
      playerNick: player.nick, enemyNick: enemy.nick || "野生精灵",
      playerPetId: lead ? lead.petId : 0,
      playerSkills: lead && lead.skills.length ? lead.skills : [10001],
      enemyPetId: enemy.pets.length ? enemy.pets[0].petId : 0,
      playerHP: 0, playerMaxHP: 0, enemyHP: 0, enemyMaxHP: 0,
      playerLevel: 0, enemyLevel: 0,
      playerPetName: "", enemyPetName: "",
      auto: state.auto
    };
    state.pendingFight = false;
    $("battleModal").hidden = false;
    $("battleBack").hidden = true;
    $("autoBtn").className = "small" + (state.auto ? " on" : "");
    $("autoBtn").textContent = state.auto ? "自动：开" : "自动战斗";
    $("battleLog").innerHTML = "";
    $("playerPetName").textContent = "准备中…";
    $("enemyName").textContent = state.battle.enemyNick;
    $("playerHpText").textContent = "--/--";
    $("enemyHpText").textContent = "--/--";
    $("playerHpFill").style.width = "0%";
    $("enemyHpFill").style.width = "0%";
    fillFace($("playerFace"), { id: 0, name: "?" });
    fillFace($("enemyFace"), { id: state.battle.enemyPetId, name: state.battle.enemyNick });
    clearSkillButtons();
    var enemyKind = state.mapID === 1 ? "训练精灵" : "野生精灵";
    addBattleLog("sys", "遇到 " + enemyKind + "，准备战斗…");
    try { Net.send(CMD.READY_TO_FIGHT, new Uint8Array(0)); }
    catch (e) { toast("准备战斗失败：" + e.message); }
  }

  function onNoteStart(body) {
    var r = new Reader(body);
    var canAuto = r.u32();
    var p = readFightPet(r);
    var e = readFightPet(r);
    var b = state.battle;
    if (!b) return;
    b.started = true;
    b.canAuto = canAuto;
    b.playerPetName = petName(p.petID, p.name);
    b.playerPetId = p.petID;
    b.playerCatchTime = p.catchTime;
    b.playerHP = p.hp;
    b.playerMaxHP = p.maxHp;
    b.playerLevel = p.level;
    b.enemyPetName = petName(e.petID, e.name);
    b.enemyPetId = e.petID;
    b.enemyHP = e.hp;
    b.enemyMaxHP = e.maxHp;
    b.enemyLevel = e.level;
    b.over = false;
    b.busy = false;
    renderBattle();
    enableSkills(true);
    setBattleStatus("请选择技能");
    addBattleLog("sys", "战斗开始！对手：" + b.enemyPetName + " Lv." + b.enemyLevel);
    syncLocalHp(b.playerCatchTime, b.playerHP);
    if (b.auto) scheduleAuto(700);
  }

  function onNoteUseSkill(body) {
    var r = new Reader(body);
    var first = readAttack(r);
    var second = readAttack(r);
    var b = state.battle;
    if (!b) return;
    b.busy = true;
    enableSkills(false);
    var playerUID = state.player ? state.player.userID : 0;
    var attacks = [first, second];
    var lines = [];
    attacks.forEach(function (a) {
      if (!a) return;
      // 服务器用全 0 的 AttackValue 占位“这一方本回合没有行动”，maxHp 为 0 时跳过
      if (a.maxHp === 0) return;
      var isPlayer = (a.userId === playerUID) && playerUID !== 0;
      var dmg = (a.state === 1) ? 0 : Math.max(0, a.lostHP | 0);
      var who = isPlayer ? "我方" : "敌方";
      var cls = isPlayer ? "player" : "enemy";
      if (a.skillId !== 0 || dmg > 0 || a.state === 1) {
        var text;
        if (a.state === 1) text = who + " 使用技能 " + a.skillId + "，没有命中";
        else text = who + " 使用技能 " + a.skillId + "，造成 " + dmg + " 点伤害" + (a.isCrit ? "（暴击）" : "");
        if (a.gainHP > 0) text += "，回复 " + a.gainHP + " 点 HP";
        lines.push({ cls: cls, text: text });
      }
      if (isPlayer) {
        b.enemyHP = Math.max(0, b.enemyHP - dmg);
        if (a.maxHp > 0) b.playerMaxHP = a.maxHp;
        if (a.remainHp >= 0) b.playerHP = Math.max(0, Math.min(b.playerMaxHP, a.remainHp | 0));
      } else {
        b.playerHP = Math.max(0, b.playerHP - dmg);
        if (a.maxHp > 0) b.enemyMaxHP = a.maxHp;
        if (a.remainHp >= 0) b.enemyHP = Math.max(0, Math.min(b.enemyMaxHP, a.remainHp | 0));
      }
    });
    renderBattleHp();
    lines.forEach(function (line) { addBattleLog(line.cls, line.text); });
    syncLocalHp(b.playerCatchTime, b.playerHP);
    setBattleStatus("结算中…");
    setTimeout(function () {
      var bb = state.battle;
      if (!bb || bb.over) return;
      bb.busy = false;
      if (bb.playerHP <= 0) {
        if (tryChangePet()) return;
        setBattleStatus("所有精灵已阵亡…");
        return;
      }
      if (bb.enemyHP <= 0) {
        setBattleStatus("战斗结束…");
        return;
      }
      if (bb.auto) scheduleAuto(500);
      else { enableSkills(true); setBattleStatus("请选择技能"); }
    }, 900);
  }

  function syncLocalHp(catchTime, hp) {
    for (var i = 0; i < state.pets.length; i++) {
      if (state.pets[i].catchTime === catchTime) state.pets[i].hp = Math.max(0, hp | 0);
    }
  }

  function findLocalPet(catchTime) {
    for (var i = 0; i < state.pets.length; i++) {
      if (state.pets[i].catchTime === catchTime) return state.pets[i];
    }
    return null;
  }

  function tryChangePet() {
    var b = state.battle;
    if (!b || b.over) return false;
    var next = null;
    for (var i = 0; i < state.pets.length; i++) {
      var p = state.pets[i];
      if (p.catchTime !== b.playerCatchTime && p.hp > 0) { next = p; break; }
    }
    if (!next) return false;
    b.busy = true;
    enableSkills(false);
    clearAutoTimer();
    b.__lastChangeCt = next.catchTime;
    var w = new Writer(4);
    w.u32(next.catchTime);
    try {
      Net.send(CMD.CHANGE_PET, w.out());
      setBattleStatus("切换精灵：" + next.name + "…");
      addBattleLog("sys", "切换精灵：" + next.name);
      return true;
    } catch (e) {
      b.busy = false;
      enableSkills(true);
      toast("切换精灵失败：" + e.message);
      return false;
    }
  }

  function onChangePet(body) {
    var r = new Reader(body);
    r.u32();                 // userId
    var petId = r.u32();
    var name = r.str(16);
    var level = r.u32();
    var hp = r.u32();
    var maxHp = r.u32();
    var catchTime = r.u32();
    var b = state.battle;
    if (!b) return;
    b.playerPetId = petId;
    b.playerPetName = petName(petId, name);
    b.playerLevel = level;
    b.playerHP = hp;
    b.playerMaxHP = maxHp;
    b.playerCatchTime = catchTime;
    b.busy = true;
    var local = findLocalPet(catchTime);
    if (local) {
      local.hp = hp;
      b.playerSkills = (local.skills && local.skills.length) ? local.skills.slice(0, 4) : [10001];
    }
    renderBattle();
    setBattleStatus("切换精灵：" + b.playerPetName + "，等待对方行动…");
  }

  function onFightOver(body) {
    var b = state.battle;
    if (!b) return;
    var r = new Reader(body);
    var reason = r.u32();
    var winner = r.u32();
    b.over = true;
    b.busy = true;
    clearAutoTimer();
    enableSkills(false);
    var playerUID = state.player ? state.player.userID : 0;
    var isWin = winner !== 0 && winner === playerUID;
    var resultText;
    if (reason === 1) resultText = "已离开战斗";
    else if (isWin) resultText = "战斗胜利！";
    else resultText = "战斗失败…";
    setBattleStatus(resultText);
    addBattleLog("sys", resultText);
    $("battleBack").hidden = false;
    $("autoBtn").className = "small";
    $("autoBtn").textContent = "自动战斗";
    state.auto = false;
    setTimeout(refreshPets, 500);
  }

  function renderBattle() {
    var b = state.battle;
    if (!b) return;
    $("battleModal").hidden = false;
    $("enemyName").textContent = b.enemyPetName || b.enemyNick;
    $("enemyLv").textContent = "Lv." + (b.enemyLevel || "?");
    $("playerPetName").textContent = b.playerPetName || "我的精灵";
    $("playerPetLv").textContent = "Lv." + (b.playerLevel || "?");
    fillFace($("enemyFace"), { id: b.enemyPetId, name: b.enemyPetName || "野生精灵" });
    fillFace($("playerFace"), { id: b.playerPetId, name: b.playerPetName || "精灵" });
    renderBattleHp();
    renderSkillButtons();
  }

  function renderBattleHp() {
    var b = state.battle;
    if (!b) return;
    var pp = b.playerMaxHP > 0 ? Math.max(0, Math.min(100, b.playerHP / b.playerMaxHP * 100)) : 0;
    var ep = b.enemyMaxHP > 0 ? Math.max(0, Math.min(100, b.enemyHP / b.enemyMaxHP * 100)) : 0;
    $("playerHpFill").style.width = pp + "%";
    $("enemyHpFill").style.width = ep + "%";
    $("playerHpFill").className = "hpfill " + hpClass(b.playerHP, b.playerMaxHP);
    $("enemyHpFill").className = "hpfill " + hpClass(b.enemyHP, b.enemyMaxHP);
    $("playerHpText").textContent = b.playerHP + "/" + b.playerMaxHP;
    $("enemyHpText").textContent = b.enemyHP + "/" + b.enemyMaxHP;
  }

  function renderSkillButtons() {
    var bar = $("skillBar");
    if (!bar) return;
    bar.innerHTML = "";
    var b = state.battle;
    if (!b) return;
    var skills = (b.playerSkills && b.playerSkills.length) ? b.playerSkills.slice(0, 4) : [10001];
    skills.forEach(function (sid, idx) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "skill";
      btn.innerHTML = "技能 " + (idx + 1) + '<span class="sid">#' + sid + '</span>';
      btn.addEventListener("click", function () { sendSkill(sid); });
      bar.appendChild(btn);
    });
    enableSkills(!b.busy && b.started && !b.over);
  }

  function clearSkillButtons() {
    var bar = $("skillBar");
    if (bar) bar.innerHTML = "";
  }

  function enableSkills(on) {
    var bar = $("skillBar");
    if (!bar) return;
    var buttons = bar.querySelectorAll("button");
    for (var i = 0; i < buttons.length; i++) buttons[i].disabled = !on;
  }

  function sendSkill(skillId) {
    var b = state.battle;
    if (!b || !b.started || b.over || b.busy) return;
    b.busy = true;
    enableSkills(false);
    setBattleStatus("等待对方…");
    var w = new Writer(4);
    w.u32(skillId || 10001);
    try {
      Net.send(CMD.USE_SKILL, w.out());
      if (b.__watchdog) clearTimeout(b.__watchdog);
      b.__watchdog = setTimeout(function () {
        var bb = state.battle;
        if (!bb || bb.over || !bb.busy) return;
        bb.busy = false;
        enableSkills(true);
        setBattleStatus("等待超时，请重试");
      }, 12000);
    } catch (e) {
      b.busy = false;
      enableSkills(true);
      toast("发送技能失败：" + e.message);
    }
  }

  var autoTimer = null;
  function clearAutoTimer() {
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
  }
  function scheduleAuto(delay) {
    var b = state.battle;
    if (!b || !b.auto || b.over) return;
    clearAutoTimer();
    autoTimer = setTimeout(function () {
      var bb = state.battle;
      if (!bb || !bb.auto || bb.over || bb.busy) return;
      sendSkill(bb.playerSkills && bb.playerSkills.length ? bb.playerSkills[0] : 10001);
    }, delay || 700);
  }

  function setBattleStatus(text) {
    var el = $("battleStatus");
    if (el) el.textContent = text;
  }

  function addBattleLog(cls, text) {
    var log = $("battleLog");
    if (!log) return;
    var row = document.createElement("div");
    row.className = "row " + (cls || "sys");
    row.textContent = text;
    log.appendChild(row);
    log.scrollTop = log.scrollHeight;
  }

  function closeBattleUi() {
    clearAutoTimer();
    var b = state.battle;
    if (b && b.__watchdog) clearTimeout(b.__watchdog);
    state.battle = null;
    $("battleModal").hidden = true;
    $("battleBack").hidden = true;
    clearSkillButtons();
  }

  function startFight(index) {
    if (!state.player) return;
    if (state.battle || state.pendingFight) { toast("战斗进行中"); return; }
    var ogre = state.ogres[index];
    if (!ogre || !ogre.petId) { toast("这个槽位没有野生精灵"); return; }
    state.pendingFight = true;
    var w = new Writer(4);
    w.u32(index);
    try {
      Net.send(CMD.FIGHT_NPC_MONSTER, w.out());
      toast("正在寻找对手…", 1500);
    } catch (e) {
      state.pendingFight = false;
      toast("进入战斗失败：" + e.message);
    }
    setTimeout(function () {
      if (state.pendingFight && !state.battle) {
        state.pendingFight = false;
      }
    }, 8000);
  }

  function fightErrorText(code) {
    switch (Number(code)) {
      case 10017: return "所有精灵已经阵亡，先去治疗吧";
      case 5001: return "无法进入战斗（结果码 5001）";
      case 5002: return "战斗状态异常，请重试";
      default: return "无法进入战斗（结果码 " + code + "）";
    }
  }

  /* ================= 事件绑定 ================= */
  function bindEvents() {
    $("loginBtn").addEventListener("click", onLoginClick);
    $("newAcctBtn").addEventListener("click", function () {
      var id = generateAccount();
      $("acct").value = id;
      localStorage.setItem("seer_cap_account", id);
      localStorage.setItem("seer_mobile_account_v1", id);
    });
    $("classicBtn").addEventListener("click", goClassic);
    $("classicBtn2").addEventListener("click", goClassic);

    $("bagBtn").addEventListener("click", openBag);
    $("bagBtn2").addEventListener("click", openBag);
    $("bagClose").addEventListener("click", function () { $("bagModal").hidden = true; });
    $("bagCure").addEventListener("click", cureAll);
    $("saveBtn").addEventListener("click", saveNow);
    $("saveBtn2").addEventListener("click", saveNow);
    $("cureBtn").addEventListener("click", cureAll);

    $("autoBtn").addEventListener("click", function () {
      state.auto = !state.auto;
      if (state.battle) state.battle.auto = state.auto;
      $("autoBtn").className = "small" + (state.auto ? " on" : "");
      $("autoBtn").textContent = state.auto ? "自动：开" : "自动战斗";
      if (state.auto && state.battle && state.battle.started && !state.battle.over && !state.battle.busy) {
        scheduleAuto(200);
      } else if (!state.auto) {
        clearAutoTimer();
        if (state.battle && !state.battle.busy && !state.battle.over) enableSkills(true);
      }
    });
    $("escapeBtn").addEventListener("click", function () {
      var b = state.battle;
      if (!b || !b.started || b.over) { toast("现在不能逃跑"); return; }
      b.busy = true;
      enableSkills(false);
      clearAutoTimer();
      try { Net.send(CMD.ESCAPE_FIGHT, new Uint8Array(0)); }
      catch (e) { toast("逃跑失败：" + e.message); }
    });
    $("battleBack").addEventListener("click", function () {
      closeBattleUi();
      refreshPets();
    });

    var scene = $("scene");
    scene.addEventListener("click", function (ev) {
      var target = ev.target;
      while (target && target !== scene) {
        if (target.id === "ogres" || target.className === "ogre" || (target.tagName && target.tagName.toLowerCase() === "button")) return;
        target = target.parentNode;
      }
      var rect = scene.getBoundingClientRect();
      var x = (ev.clientX - rect.left) / Math.max(1, rect.width) * 960;
      var y = (ev.clientY - rect.top) / Math.max(1, rect.height) * 560;
      walkTo(x, y);
    });

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) saveSilent();
    });
    window.addEventListener("pagehide", saveSilent);

    window.onerror = function (msg, src, line, col, err) {
      console.error("[h5] JS 错误:", msg, src, line, err && err.stack);
      return true;
    };
    window.addEventListener("unhandledrejection", function (ev) {
      var reason = ev.reason || {};
      console.error("[h5] Promise 错误:", reason && reason.message || reason);
    });
  }

  function onLoginClick() {
    var account = String($("acct").value || "").trim();
    var pwd = String($("pwd").value || "");
    var nick = String($("nick").value || "").trim() || ("赛尔" + account.slice(-4));
    var msg = $("loginMsg");
    if (!/^\d{9,10}$/.test(account) || Number(account) < 100000000) {
      msg.textContent = "米米号请输入 9~10 位数字（100000000 起）";
      return;
    }
    if (pwd.length < 4 || pwd.indexOf("|") >= 0) {
      msg.textContent = "密码至少 4 位，且不能包含 | 字符";
      return;
    }
    if (!nick || utf8Enc.encode(nick).length > 16) {
      msg.textContent = "昵称太长（最多 5 个汉字）";
      return;
    }
    $("loginBtn").disabled = true;
    msg.textContent = "正在登录…";
    doLogin(account, pwd, nick).then(function () {
      $("loginBtn").disabled = false;
      $("loginMsg").textContent = "";
      toast("登录成功", 1500);
      refreshPets();
    }).catch(function (e) {
      $("loginBtn").disabled = false;
      msg.textContent = e && e.message ? e.message : "登录失败";
      console.error("[h5] 登录失败", e);
    });
  }

  function openBag() {
    if (!state.player) return;
    renderBag();
    $("bagModal").hidden = false;
    if (Date.now() - state.lastRefresh > 1500) refreshPets();
  }

  function saveCreds() {
    var c = state.creds;
    if (!c) return;
    try {
      localStorage.setItem("seer_mobile_account_v1", c.account);
      localStorage.setItem("seer_cap_account", c.account);
      localStorage.setItem("seer_mobile_pwd_v1", c.pwd);
      localStorage.setItem("seer_h5_nick_v1", c.nick);
    } catch (e) {}
  }

  function saveSilent() {
    try { if (window.seerLocal && window.seerLocal.saveNow) window.seerLocal.saveNow(); } catch (e) {}
  }
  function saveNow() {
    saveSilent();
    toast("已保存", 1200);
  }

  function goClassic() {
    saveSilent();
    var acct = "";
    try { acct = localStorage.getItem("seer_mobile_account_v1") || localStorage.getItem("seer_cap_account") || ""; } catch (e) {}
    setTimeout(function () {
      location.href = "/mobile/index.html?app=1&local=1&auto=1" +
        (acct ? "&account=" + encodeURIComponent(acct) : "");
    }, 200);
  }

  function generateAccount() {
    return String(100000000 + Math.floor(Math.random() * 1900000000));
  }

  function loadCreds() {
    var account = "", pwd = "", nick = "";
    try {
      account = localStorage.getItem("seer_mobile_account_v1") || localStorage.getItem("seer_cap_account") || "";
      pwd = localStorage.getItem("seer_mobile_pwd_v1") || "123456";
      nick = localStorage.getItem("seer_h5_nick_v1") || "";
    } catch (e) {}
    if (!/^\d{9,10}$/.test(account)) account = generateAccount();
    if (!nick) nick = "赛尔" + account.slice(-4);
    $("acct").value = account;
    $("pwd").value = pwd;
    $("nick").value = nick;
    try {
      localStorage.setItem("seer_cap_account", account);
      localStorage.setItem("seer_mobile_account_v1", account);
    } catch (e) {}
  }

  /* ================= 连接 / 启动 ================= */
  function setStatus(text, ok) {
    var dot = $("statusDot"), label = $("statusText");
    if (dot) dot.className = ok === true ? "ok" : (ok === false ? "bad" : "wait");
    if (label) label.textContent = text;
  }

  function showFatal(msg) {
    var boot = $("boot");
    if (!boot) return;
    boot.hidden = false;
    $("boot").querySelector(".boot-card").innerHTML =
      '<div class="boot-logo">赛洛奥号</div>' +
      '<div class="boot-sub">启动失败</div>' +
      '<div style="font-size:13px;line-height:1.7;color:#ffc2ad;white-space:pre-wrap;max-width:520px">' + esc(msg) + '</div>' +
      '<button id="bootRetry" class="primary" type="button">重试</button>';
    $("bootRetry").addEventListener("click", function () { location.reload(); });
  }

  function onDisconnect() {
    toast("与单机引擎的连接断开了", 4000);
    var c = state.creds;
    if (!c) { showFatal("与单机引擎的连接已断开，请重试。"); return; }
    setStatus("连接断开，正在重连…", false);
    setTimeout(function () {
      Net.connect().then(function () {
        return doLogin(c.account, c.pwd, c.nick);
      }).then(function () {
        toast("已重新连接", 1600);
      }).catch(function (e) {
        setStatus("重连失败：" + e.message, false);
        toast("重连失败，请点“重试”", 4000);
      });
    }, 900);
  }

  function boot() {
    bindEvents();
    loadCreds();
    setStatus("正在启动单机引擎…", null);
    setTimeout(function () {
      if (state.booted) return;
      var boot = $("boot");
      var card = boot && boot.querySelector(".boot-card");
      if (!card || card.querySelector(".boot-slow")) return;
      var acct = "";
      try { acct = localStorage.getItem("seer_mobile_account_v1") || localStorage.getItem("seer_cap_account") || ""; } catch (e0) {}
      var classic = "/mobile/index.html?app=1&local=1&auto=1" +
        (acct ? "&account=" + encodeURIComponent(acct) : "");
      var tip = document.createElement("div");
      tip.className = "boot-slow";
      tip.style.cssText = "font-size:12px;line-height:1.8;color:#ffc2ad;max-width:520px;";
      var span = document.createElement("span");
      span.textContent = "启动时间较长。可以继续等待，或 ";
      var a1 = document.createElement("a");
      a1.href = classic; a1.textContent = "进入经典版"; a1.style.color = "#8fc8f2";
      var sep = document.createTextNode(" / ");
      var a2 = document.createElement("a");
      a2.href = "#"; a2.textContent = "重试"; a2.style.color = "#8fc8f2";
      a2.onclick = function (ev) { ev.preventDefault(); location.reload(); };
      tip.appendChild(span); tip.appendChild(a1); tip.appendChild(sep); tip.appendChild(a2);
      card.appendChild(tip);
    }, 60000);
    var local = window.seerLocal;
    if (!local || !local.readyPromise) {
      showFatal("单机引擎脚本未加载（/mobile/local-server-shim.js）");
      return;
    }
    local.onstatus = function (text, ok) { setStatus(text, ok); };
    local.readyPromise.then(function () {
      setStatus("单机引擎已就绪，正在连接…", true);
      return Net.connect();
    }).then(function () {
      setStatus("已连接", true);
      setTimeout(function () {
        $("boot").hidden = true;
        showScreen("login");
        state.booted = true;
      }, 220);
    }).catch(function (e) {
      showFatal("启动失败：" + (e && e.message ? e.message : e));
    });
  }

  /* ================= 数据包处理器 ================= */
  function registerHandlers() {
    Net.on(CMD.MAP_OGRE_LIST, function (result, body) {
      if (result !== 0 || !body || body.length < 72) return;
      try { onOgreList(body); } catch (e) { console.warn(e); }
    });
    Net.on(CMD.PEOPLE_WALK, function (result, body) {
      if (result !== 0 || !body || body.length < 16) return;
      try { onWalk(body); } catch (e) { console.warn(e); }
    });
    Net.on(CMD.GET_PET_INFO, function (result, body) {
      if (result !== 0) return;
      onPetInfo(body);
    });
    Net.on(CMD.NOTE_READY, function (result, body) {
      if (result !== 0) return;
      try { onNoteReady(body); } catch (e) { console.error("[h5] 战斗准备包解析失败", e); toast("战斗准备失败"); }
    });
    Net.on(CMD.NOTE_START, function (result, body) {
      if (result !== 0) return;
      try { onNoteStart(body); } catch (e) { console.error("[h5] 开战包解析失败", e); toast("开战失败"); }
    });
    Net.on(CMD.NOTE_USE_SKILL, function (result, body) {
      if (result !== 0) return;
      try { onNoteUseSkill(body); } catch (e) { console.error("[h5] 回合包解析失败", e); }
    });
    Net.on(CMD.FIGHT_OVER, function (result, body) {
      if (result !== 0) return;
      try { onFightOver(body); } catch (e) { console.error("[h5] 结算包解析失败", e); }
    });
    Net.on(CMD.FIGHT_NPC_MONSTER, function (result) {
      if (result !== 0) {
        state.pendingFight = false;
        toast(fightErrorText(result));
      }
    });
    Net.on(CMD.READY_TO_FIGHT, function (result) {
      if (result !== 0) toast("准备战斗失败（" + result + "）");
    });
    Net.on(CMD.USE_SKILL, function (result) {
      if (result !== 0) {
        var b = state.battle;
        if (b) { b.busy = false; enableSkills(true); }
        toast("使用技能失败（" + result + "）");
      }
    });
    Net.on(CMD.CHANGE_PET, function (result, body) {
      if (result !== 0) {
        var b = state.battle;
        if (b) {
          // 5003 = 该精灵已阵亡/不能在战斗中切换；本地数据可能过期，标记后再试下一只
          if (result === 5003 && b.__lastChangeCt != null) {
            syncLocalHp(b.__lastChangeCt, 0);
            if (tryChangePet()) return;
          }
          b.busy = false;
          enableSkills(true);
        }
        toast("切换精灵失败（" + result + "）");
        return;
      }
      if (body && body.length >= 36) {
        try { onChangePet(body); } catch (e) { console.warn("[h5] 换宠包解析失败", e); }
      }
    });
    Net.on(CMD.ESCAPE_FIGHT, function (result) {
      if (result !== 0) {
        var b = state.battle;
        if (b) { b.busy = false; enableSkills(true); }
        toast("逃跑失败（" + result + "）");
      }
    });
  }

  /* ================= 启动 ================= */
  try {
    // MD5 自检：错误的话登录会全部失败，宁可直接报出来
    if (md5hex("123456") !== "e10adc3949ba59abbe56e057f20f883e" ||
        md5hex("abc") !== "900150983cd24fb0d6963f7d28e17f72") {
      throw new Error("MD5 自检失败");
    }
    registerHandlers();
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", boot);
    } else {
      boot();
    }
  } catch (e) {
    showFatal("客户端初始化失败：" + (e && e.message ? e.message : e));
  }

  // 方便排查 / 自动化验证
  window.__h5 = {
    state: state,
    Net: Net,
    login: doLogin,
    walk: walkTo,
    fight: startFight,
    skill: sendSkill,
    refresh: refreshPets
  };
})();
