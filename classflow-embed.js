/* ===========================================================
   classflow-embed.js · 数字教材内嵌 ClassFlow 悬浮条与五个独立弹窗
   还原教师线上版形态：右下角绿色「CF ClassFlow ›」→ 点击向左展开
   「名单 / 互动 / 弹幕 / 练习 / 云上传」五项菜单 → 点击在教材页上弹出
   对应模态框（不跳转页面），并接入局域网教师端 REST + SSE 能力。
   身份模型：教师 / 学生 / 访客三选一，互斥且全板块统一同步；
   互动板块按身份分「教师端」与「学生端」两套界面。
   兼容性：独立命名空间 ClassFlowEmbed，不修改教材 app.js 的
   isad_dt_chNN_read 等进度契约，不覆盖全局变量。
   =========================================================== */
(function (global) {
  "use strict";

  var CFG = {
    server: "", open: false, active: null, syncStarted: false,
    dmLive: true, dmReady: false, dmMinId: 0, dmPending: [],
    authIntent: "", pendingIntent: "", authBound: false, flash: null
  };
  var IGNORE_HEADER = /^序号$|^no\.?$|^#$|^index$/i;
  var HEADER_HINTS = {
    studentId: /学号|编号|student.?id|sid/i,
    name: /姓名|名字|name/i,
    major: /专业|院系|major|dept/i,
    note: /备注|说明|note|remark/i
  };

  var ITEMS = [
    { ico: "名", label: "名单", modal: "roster", title: "导入选课名单", tip: "名单导入与考勤标记" },
    { ico: "互", label: "互动", modal: "interact", title: "课堂互动", tip: "教师端发布与统计 / 学生端作答" },
    { ico: "弹", label: "弹幕", modal: "danmaku", title: "课堂弹幕", tip: "课堂弹幕实时同步" },
    { ico: "练", label: "练习", modal: "practice", title: "练习入口", tip: "九章练习与实验入口" },
    { ico: "云", label: "云上传", modal: "upload", title: "上传到线上仓库", tip: "过程化课堂数据归档入仓" }
  ];

  function C() { return global.ClassFlowCloud; }
  function roleOf() { return C() && C().getRole ? C().getRole() : "guest"; }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function serverBase() {
    if (CFG.server) return CFG.server.replace(/\/$/, "");
    var q = new URLSearchParams(global.location.search).get("server");
    if (q) return q.replace(/\/$/, "");
    return C() ? C().getBase() : global.location.origin;
  }
  function withAccessQuery(path) {
    var m = /[?&]sharecode=([^&#]+)/.exec(global.location.search || "");
    if (!m) return path;
    var hash = path.indexOf("#");
    var base = hash < 0 ? path : path.slice(0, hash);
    var suffix = hash < 0 ? "" : path.slice(hash);
    return base + (base.indexOf("?") >= 0 ? "&" : "?") + "sharecode=" + encodeURIComponent(m[1]) + suffix;
  }
  function urlOf(path) { return serverBase() + withAccessQuery(path); }
  function msg(text, kind) {
    var el = document.getElementById("cf-modal-msg");
    if (!el) return;
    el.textContent = text || "";
    el.className = "cf-msg " + (kind || "");
  }
  function flash(text, kind) { CFG.flash = { text: text || "", kind: kind || "" }; }
  function flushFlash() {
    var f = CFG.flash;
    CFG.flash = null;
    if (f) msg(f.text, f.kind);
  }
  function needCloud() {
    if (!C()) { msg("通信层未加载，请通过教师端服务器同源打开教材页。", "err"); return false; }
    return true;
  }
  function myAnswers(sessionId) {
    var key = "cf_my_answers_" + String(sessionId || "default");
    try { return JSON.parse(sessionStorage.getItem(key) || "{}"); } catch (e) { return {}; }
  }
  function saveMyAnswer(sessionId, qid, option) {
    var key = "cf_my_answers_" + String(sessionId || "default");
    try {
      var all = myAnswers(sessionId);
      all[String(qid)] = option;
      sessionStorage.setItem(key, JSON.stringify(all));
    } catch (e) { /* 存储受限 */ }
  }

  /* ---------------- 样式：青蓝渐变标题栏 + 浅米色内容区 ---------------- */
  function ensureStyle() {
    if (document.getElementById("cf-embed-style")) return;
    var style = document.createElement("style");
    style.id = "cf-embed-style";
    style.textContent =
      '#cf-embed-root{position:fixed;right:14px;bottom:14px;z-index:9999;display:flex;align-items:center;' +
      'justify-content:flex-end;gap:8px;flex-wrap:wrap;max-width:calc(100vw - 28px);font-family:inherit}' +
      '#cf-embed-menu{display:none;align-items:center;gap:6px;padding:6px 10px;border-radius:999px;' +
      'background:rgba(255,255,255,.86);border:1px solid rgba(203,213,225,.85);' +
      'box-shadow:0 6px 20px rgba(15,23,42,.14);backdrop-filter:blur(8px)}' +
      '#cf-embed-menu.cf-open{display:flex}' +
      '#cf-embed-menu .cf-item{display:inline-flex;align-items:center;gap:6px;padding:5px 9px 5px 5px;' +
      'border:0;border-radius:999px;background:transparent;color:#334155;font:inherit;' +
      'font-size:13px;font-weight:600;white-space:nowrap;cursor:pointer}' +
      '#cf-embed-menu .cf-item:hover{background:#f1f5f9;color:#0f766e}' +
      '#cf-embed-menu .cf-ico{display:inline-flex;align-items:center;justify-content:center;' +
      'width:26px;height:26px;border-radius:50%;background:#e2e8f0;color:#0f766e;font-size:12px;font-weight:800}' +
      '#cf-embed-toggle{display:inline-flex;align-items:center;gap:10px;min-height:48px;padding:0 18px 0 10px;' +
      'border:0;border-radius:999px;background:linear-gradient(135deg,#0d9488,#047857);color:#fff;' +
      'font-weight:700;font-size:15px;cursor:pointer;box-shadow:0 6px 18px rgba(13,148,136,.38)}' +
      '#cf-embed-toggle .cf-badge{display:inline-flex;align-items:center;justify-content:center;' +
      'width:30px;height:30px;border-radius:50%;background:rgba(255,255,255,.22);font-size:12px;font-weight:800;letter-spacing:.5px}' +
      '#cf-embed-toggle .cf-arrow{font-size:19px;line-height:1;opacity:.9}' +
      '#cf-modal-mask{position:fixed;inset:0;z-index:9998;background:rgba(8,24,38,.45);backdrop-filter:blur(2px)}' +
      '#cf-modal{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:9999;' +
      'width:min(760px,calc(100vw - 28px));max-height:calc(100vh - 40px);display:flex;flex-direction:column;' +
      'background:#fff8f1;border:1px solid #f0d9c8;border-radius:14px;overflow:hidden;' +
      'box-shadow:0 20px 64px rgba(0,0,0,.38);font-family:inherit;color:#2b3a4a}' +
      '#cf-modal .cf-head{display:flex;align-items:center;justify-content:space-between;gap:12px;' +
      'padding:12px 18px;background:linear-gradient(100deg,#0b4d6c 0%,#0e8390 100%);color:#fff;font-size:16px;font-weight:700}' +
      '#cf-modal .cf-head.role-teacher{background:linear-gradient(100deg,#0b4d6c 0%,#0e8390 100%)}' +
      '#cf-modal .cf-head.role-student{background:linear-gradient(100deg,#1d4ed8 0%,#0e7490 100%)}' +
      '#cf-modal .cf-head.role-guest{background:linear-gradient(100deg,#475569 0%,#64748b 100%)}' +
      '#cf-modal .cf-x{width:28px;height:28px;border:0;border-radius:50%;background:rgba(255,255,255,.24);' +
      'color:#fff;font-size:18px;line-height:1;cursor:pointer;flex:none}' +
      '#cf-modal .cf-body{padding:16px 20px 18px;overflow:auto;font-size:13px;line-height:1.6}' +
      '#cf-modal .cf-body h3{font-size:14px;margin:14px 0 8px;padding-left:8px;border-left:3px solid #0e8390}' +
      '#cf-modal .cf-body p{margin:6px 0}' +
      '#cf-modal .cf-muted{color:#7b8794;font-size:12px}' +
      '#cf-modal textarea,#cf-modal input[type=text],#cf-modal input[type=password],#cf-modal input[type=number],#cf-modal select{' +
      'font:inherit;color:#243447;background:#fff;border:1px solid #e8b48f;border-radius:6px;padding:7px 10px;width:100%;box-sizing:border-box}' +
      '#cf-modal textarea:focus,#cf-modal input:focus,#cf-modal select:focus{outline:2px solid rgba(224,122,63,.35);border-color:#e07a3f}' +
      '#cf-modal .cf-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:8px 0}' +
      '#cf-modal .cf-row>label{flex:1;min-width:150px;font-weight:600;font-size:12px}' +
      '#cf-modal .cf-row input,#cf-modal .cf-row select{margin-top:4px}' +
      '#cf-modal .cf-btn{padding:7px 15px;border:0;border-radius:6px;background:#0e8a9a;color:#fff;' +
      'font:inherit;font-weight:600;cursor:pointer}' +
      '#cf-modal .cf-btn:hover{background:#0b7482}' +
      '#cf-modal .cf-btn.ghost{background:#fff;border:1px solid #d4dce4;color:#475569}' +
      '#cf-modal .cf-btn.sm{padding:4px 10px;font-size:12px}' +
      '#cf-modal .cf-btn:disabled{opacity:.55;cursor:not-allowed}' +
      '#cf-modal .cf-msg{min-height:20px;margin:8px 0;font-size:12px;color:#0f766e}' +
      '#cf-modal .cf-msg.err{color:#c0392b}' +
      '#cf-modal .cf-msg.warn{color:#b45309}' +
      '#cf-modal .cf-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;' +
      'margin-top:12px;padding-top:10px;border-top:1px solid #f0dfd2}' +
      '#cf-modal .cf-bar.left{justify-content:flex-start}' +
      '#cf-modal .cf-table{width:100%;border-collapse:collapse;margin-top:8px;font-size:12px;background:#fff}' +
      '#cf-modal .cf-table th,#cf-modal .cf-table td{border:1px solid #e8ded6;padding:5px 7px;text-align:left}' +
      '#cf-modal .cf-table th{background:#f4f8fa;color:#334155}' +
      '#cf-modal .cf-table tr.bad{background:#fdecea;color:#b91c1c}' +
      '#cf-modal .cf-table tr.fill{background:#fffbeb}' +
      '#cf-modal .cf-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px;margin:10px 0}' +
      '#cf-modal .cf-card{display:block;padding:10px 12px;background:#fff;border:1px solid #f0d9c8;' +
      'border-radius:8px;text-decoration:none;color:#243447}' +
      '#cf-modal .cf-card:hover{border-color:#0e8a9a;background:#f0fafb}' +
      '#cf-modal .cf-card small{display:block;color:#0e8a9a;font-weight:700;font-size:11px}' +
      '#cf-modal .cf-badge{display:inline-block;padding:2px 8px;border-radius:999px;background:#e0f2f1;' +
      'color:#0f766e;font-size:11px;font-weight:700}' +
      '#cf-modal .cf-dm{display:flex;justify-content:space-between;gap:8px;padding:6px 8px;margin:4px 0;' +
      'background:#fff;border:1px solid #f0dfd2;border-radius:6px}' +
      /* 统一身份条（五个板块共用，状态同源） */
      '#cf-modal .cf-idbar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;' +
      'padding:8px 10px;margin-bottom:8px;background:#f0f8fa;border:1px solid #d5e9ee;border-radius:8px;font-size:12px}' +
      '#cf-modal .cf-idbar-tips{color:#7b8794;font-size:11px;margin-left:6px}' +
      '#cf-modal .cf-idbar-actions{display:inline-flex;gap:6px;flex-wrap:wrap}' +
      '#cf-modal .cf-role-tag{display:inline-block;padding:2px 9px;border-radius:999px;font-weight:700;font-size:11px}' +
      '#cf-modal .cf-role-tag.t{background:#ccfbf1;color:#0f766e}' +
      '#cf-modal .cf-role-tag.s{background:#dbeafe;color:#1d4ed8}' +
      '#cf-modal .cf-role-tag.g{background:#e2e8f0;color:#475569}' +
      '#cf-modal .cf-role-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin:10px 0}' +
      '#cf-modal .cf-role-card{display:block;text-align:left;padding:12px 14px;background:#fff;' +
      'border:1.5px solid #e8ded6;border-radius:8px;cursor:pointer;font:inherit;color:#243447}' +
      '#cf-modal .cf-role-card strong{display:block;font-size:14px;margin-bottom:4px;color:#0e7490}' +
      '#cf-modal .cf-role-card small{display:block;color:#7b8794;font-size:12px;line-height:1.5}' +
      '#cf-modal .cf-role-card:hover,#cf-modal .cf-role-card.sel{border-color:#0e8a9a;background:#f0fafb}' +
      '#cf-modal .cf-auth-box{margin-top:10px;padding:10px 12px;background:#fff;border:1px dashed #e8b48f;border-radius:8px}' +
      '#cf-modal .cf-auth-box h3{margin-top:0}' +
      '#cf-modal .cf-view-tag{display:inline-block;padding:1px 7px;border-radius:4px;background:#e0f2f1;' +
      'color:#0f766e;font-size:11px;font-weight:700;margin-left:6px}' +
      '#cf-modal .cf-view-tag.student{background:#dbeafe;color:#1d4ed8}' +
      /* 新习题弹出提醒（学生端实时接收） */
      '#cf-newq-layer{position:fixed;right:18px;top:18px;z-index:10001;display:flex;flex-direction:column;' +
      'gap:10px;width:min(360px,calc(100vw - 36px));pointer-events:none}' +
      '#cf-newq-layer .cf-nq{pointer-events:auto;background:#fff;border:1.5px solid #f59e0b;' +
      'border-left:5px solid #f59e0b;border-radius:10px;box-shadow:0 10px 34px rgba(15,23,42,.28);' +
      'padding:12px 14px;font-family:inherit;color:#243447;animation:cf-nq-in .28s ease-out}' +
      '#cf-newq-layer .cf-nq h4{margin:0 0 6px;font-size:14px;color:#b45309;display:flex;align-items:center;gap:6px}' +
      '#cf-newq-layer .cf-nq p{margin:4px 0;font-size:12px;line-height:1.55}' +
      '#cf-newq-layer .cf-nq .cf-nq-title{font-weight:700;color:#1e293b;display:-webkit-box;' +
      '-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}' +
      '#cf-newq-layer .cf-nq .cf-nq-bar{display:flex;gap:8px;justify-content:flex-end;margin-top:8px}' +
      '@keyframes cf-nq-in{from{opacity:0;transform:translateY(-12px) scale(.97)}to{opacity:1;transform:none}}' +
      /* 教师端完成情况图表与数据 */
      '#cf-modal .cf-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin:8px 0 12px}' +
      '#cf-modal .cf-kpi{padding:8px 10px;background:#fff;border:1px solid #f0d9c8;border-radius:8px}' +
      '#cf-modal .cf-kpi small{display:block;color:#7b8794;font-size:11px}' +
      '#cf-modal .cf-kpi strong{display:block;font-size:19px;color:#0e7490;margin-top:2px}' +
      '#cf-modal .cf-chart{background:#fff;border:1px solid #f0d9c8;border-radius:8px;padding:10px 12px;margin:8px 0}' +
      '#cf-modal .cf-chart-row{margin:8px 0}' +
      '#cf-modal .cf-chart-row .cf-chart-top{display:flex;justify-content:space-between;gap:8px;' +
      'font-size:12px;margin-bottom:4px}' +
      '#cf-modal .cf-chart-bar{height:12px;border-radius:999px;background:#e8eef2;overflow:hidden}' +
      '#cf-modal .cf-chart-bar>i{display:block;height:100%;border-radius:999px;' +
      'background:linear-gradient(90deg,#0e8a9a,#34d399);transition:width .35s ease}' +
      '#cf-modal .cf-chart-bar.acc>i{background:linear-gradient(90deg,#f59e0b,#f97316)}' +
      '#cf-modal .cf-dist{display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;font-size:11px;color:#64748b}' +
      '#cf-modal .cf-dist span{padding:1px 6px;background:#f1f5f9;border-radius:4px}' +
      '#cf-dm-screen{position:fixed;inset:0;z-index:9990;pointer-events:none;overflow:hidden}' +
      '#cf-dm-screen.cf-off{display:none}' +
      '#cf-dm-screen .cf-fly{position:absolute;left:100%;white-space:nowrap;' +
      'font:700 20px/1.5 "PingFang SC","Microsoft YaHei",system-ui,sans-serif;color:#fff;' +
      'text-shadow:1px 0 1px rgba(0,0,0,.92),-1px 0 1px rgba(0,0,0,.92),0 1px 1px rgba(0,0,0,.92),' +
      '0 -1px 1px rgba(0,0,0,.92),0 3px 8px rgba(0,0,0,.55);' +
      'will-change:transform;animation:cf-fly-move linear forwards}' +
      '#cf-dm-screen .cf-fly.c1{color:#fff}#cf-dm-screen .cf-fly.c2{color:#fef08a}' +
      '#cf-dm-screen .cf-fly.c3{color:#a5f3fc}#cf-dm-screen .cf-fly.c4{color:#fbcfe8}' +
      '#cf-dm-screen .cf-fly.c5{color:#bbf7d0}#cf-dm-screen .cf-fly.c6{color:#fed7aa}' +
      '@keyframes cf-fly-move{from{transform:translateX(0)}to{transform:translateX(calc(-100vw - 100%))}}' +
      '@media(max-width:640px){#cf-dm-screen .cf-fly{font-size:15px}}' +
      '@media(max-width:375px){#cf-embed-toggle{min-height:48px;font-size:14px}' +
      '#cf-embed-menu .cf-item{font-size:12px;padding:4px 7px 4px 4px}' +
      '#cf-embed-menu .cf-ico{width:24px;height:24px}' +
      '#cf-modal .cf-body{padding:12px 14px}}';
    document.head.appendChild(style);
  }

  function ensureUI() {
    ensureStyle();
    if (document.getElementById("cf-embed-root")) return;
    var root = document.createElement("div");
    root.id = "cf-embed-root";

    var menu = document.createElement("div");
    menu.id = "cf-embed-menu";
    menu.setAttribute("role", "menu");
    ITEMS.forEach(function (it) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "cf-item";
      b.setAttribute("data-modal", it.modal);
      b.title = it.tip;
      b.setAttribute("role", "menuitem");
      b.innerHTML = '<span class="cf-ico">' + it.ico + '</span><span class="cf-txt">' + it.label + '</span>';
      b.addEventListener("click", function () { openModal(it.modal); });
      menu.appendChild(b);
    });

    var btn = document.createElement("button");
    btn.type = "button";
    btn.id = "cf-embed-toggle";
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-label", "打开 ClassFlow 课堂互动菜单");
    btn.innerHTML = '<span class="cf-badge">CF</span><span class="cf-label">ClassFlow</span>' +
      '<span class="cf-arrow" aria-hidden="true">›</span>';

    root.appendChild(menu);
    root.appendChild(btn);
    document.body.appendChild(root);

    btn.addEventListener("click", function () {
      CFG.open = !CFG.open;
      menu.classList.toggle("cf-open", CFG.open);
      btn.setAttribute("aria-expanded", CFG.open ? "true" : "false");
      var arrow = btn.querySelector(".cf-arrow");
      if (arrow) arrow.textContent = CFG.open ? "‹" : "›";
    });

    var qs = new URLSearchParams(global.location.search);
    if (qs.get("cf_open") === "1") btn.click();
    var autoModal = qs.get("cf_modal");
    if (autoModal && ITEMS.some(function (i) { return i.modal === autoModal; })) openModal(autoModal);
    ensureSync(); // 不打开弹窗也在教材页实时接收弹幕并飘屏
  }

  /* ---------------- 弹窗框架 ---------------- */
  function closeModal() {
    CFG.active = null;
    var mask = document.getElementById("cf-modal-mask");
    var box = document.getElementById("cf-modal");
    if (mask) mask.remove();
    if (box) box.remove();
    document.removeEventListener("keydown", onKey);
  }
  function onKey(e) { if (e.key === "Escape") closeModal(); }
  function modalTitle(key) {
    var item = ITEMS.filter(function (i) { return i.modal === key; })[0];
    if (!item) return "";
    if (key !== "interact") return item.title;
    var role = roleOf();
    return role === "teacher" ? "课堂互动 · 教师端" : role === "student" ? "课堂互动 · 学生端" : "课堂互动 · 请选择身份";
  }
  function rerenderCurrent() {
    if (CFG.active) openModal(CFG.active);
  }

  function openModal(key) {
    closeModal();
    var item = ITEMS.filter(function (i) { return i.modal === key; })[0];
    if (!item) return;
    CFG.active = key;

    var mask = document.createElement("div");
    mask.id = "cf-modal-mask";
    mask.addEventListener("click", closeModal);
    var box = document.createElement("div");
    box.id = "cf-modal";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("data-modal", key);
    var role = roleOf();
    box.innerHTML = '<div class="cf-head role-' + role + '"><span>' + esc(modalTitle(key)) + '</span>' +
      '<button type="button" class="cf-x" aria-label="关闭">×</button></div>' +
      '<div class="cf-body"><div id="cf-modal-msg" class="cf-msg"></div>' +
      '<div id="cf-idbar-slot"></div><div id="cf-modal-content"></div></div>';
    box.querySelector(".cf-x").addEventListener("click", closeModal);
    document.body.appendChild(mask);
    document.body.appendChild(box);
    document.addEventListener("keydown", onKey);

    ensureSync();
    var slot = document.getElementById("cf-idbar-slot");
    if (slot) slot.innerHTML = identityBarHtml();
    bindIdentityBar();
    var render = {
      roster: renderRoster, interact: renderInteract, danmaku: renderDanmaku,
      practice: renderPractice, upload: renderUpload
    }[key];
    if (render) render();
    flushFlash();
  }

  /* ---------------- 统一身份条与身份选择（全板块共用） ---------------- */
  function identityBarHtml() {
    var role = roleOf();
    var auth = role === "student" && C() ? C().getStudentAuth() : {};
    var text = role === "teacher" ? "教师端" :
      role === "student" ? ("学生端 · " + esc(auth.studentId || "") + (auth.name ? " " + esc(auth.name) : "")) :
        "未验证身份";
    var actions = role === "teacher"
      ? '<button type="button" class="cf-btn ghost sm" id="cf-role-to-student">切换为学生</button>' +
        '<button type="button" class="cf-btn ghost sm" id="cf-role-logout">退出</button>'
      : role === "student"
        ? '<button type="button" class="cf-btn ghost sm" id="cf-role-to-teacher">切换为教师</button>' +
          '<button type="button" class="cf-btn ghost sm" id="cf-role-logout">退出</button>'
        : '<button type="button" class="cf-btn ghost sm" id="cf-role-verify">验证身份</button>';
    return '<div class="cf-idbar" id="cf-idbar" data-role="' + role + '">' +
      '<span><span class="cf-role-tag ' + (role === "teacher" ? "t" : role === "student" ? "s" : "g") + '">' +
      text + '</span><span class="cf-idbar-tips">身份全板块统一同步</span></span>' +
      '<span class="cf-idbar-actions">' + actions + '</span></div>';
  }
  function switchRole(target) {
    var cur = roleOf();
    CFG.pendingIntent = target;
    if (cur === "teacher") C().setToken("");
    else if (cur === "student") C().setStudentAuth(null);
    else { CFG.authIntent = target; CFG.pendingIntent = ""; rerenderCurrent(); }
  }
  function bindIdentityBar() {
    var toS = document.getElementById("cf-role-to-student");
    if (toS) toS.addEventListener("click", function () { switchRole("student"); });
    var toT = document.getElementById("cf-role-to-teacher");
    if (toT) toT.addEventListener("click", function () { switchRole("teacher"); });
    var ver = document.getElementById("cf-role-verify");
    if (ver) ver.addEventListener("click", function () { CFG.authIntent = CFG.authIntent || "choose"; rerenderCurrent(); });
    var out = document.getElementById("cf-role-logout");
    if (out) out.addEventListener("click", function () {
      CFG.pendingIntent = "";
      C().logout();
      flash("已退出当前身份，其他板块已同步。", "warn");
    });
  }
  function teacherAuthFormHtml() {
    return '<div class="cf-auth-box"><h3>教师身份验证</h3>' +
      '<div class="cf-row"><label>教师课堂码（仅教师本人可见，勿投影）' +
      '<input id="cf-teacher-code" type="password" inputmode="numeric" maxlength="6" placeholder="6 位数字"></label>' +
      '<button type="button" class="cf-btn" id="cf-teacher-login" style="margin-top:18px">进入教师面板</button></div></div>';
  }
  function studentAuthFormHtml() {
    return '<div class="cf-auth-box"><h3>学生加入课堂</h3>' +
      '<div class="cf-row"><label>学号<input id="cf-student-sid" type="text" inputmode="numeric" maxlength="12" placeholder="8–12 位数字"></label>' +
      '<label>姓名<input id="cf-student-name" type="text" maxlength="30" placeholder="姓名"></label>' +
      '<label>入课堂码<input id="cf-student-share" type="text" maxlength="6" placeholder="教师公布"></label>' +
      '<button type="button" class="cf-btn" id="cf-student-join" style="margin-top:18px">加入课堂</button></div></div>';
  }
  function authChooseHtml(intro, defaultIntent) {
    var intent = CFG.authIntent || defaultIntent || "";
    return '<p class="cf-muted">' + esc(intro || "验证一次身份，名单 / 互动 / 弹幕 / 云上传全部同步生效。") + '</p>' +
      '<div class="cf-role-grid">' +
      '<button type="button" class="cf-role-card' + (intent === "teacher" ? " sel" : "") + '" data-auth-intent="teacher">' +
      '<strong>教师端</strong><small>6 位教师课堂码 · 发布随堂题、统计与弹幕管理、名单导入、归档</small></button>' +
      '<button type="button" class="cf-role-card' + (intent === "student" ? " sel" : "") + '" data-auth-intent="student">' +
      '<strong>学生端</strong><small>学号 + 姓名 + 入课堂码 · 随堂题作答与发送弹幕</small></button>' +
      '</div><div id="cf-auth-form">' +
      (intent === "teacher" ? teacherAuthFormHtml() : intent === "student" ? studentAuthFormHtml() :
        '<p class="cf-muted">请选择上方一种身份并验证。</p>') + '</div>';
  }
  function bindAuthChoose() {
    document.querySelectorAll('#cf-modal [data-auth-intent]').forEach(function (c) {
      c.addEventListener("click", function () {
        CFG.authIntent = c.getAttribute("data-auth-intent");
        rerenderCurrent();
      });
    });
    var tl = document.getElementById("cf-teacher-login");
    if (tl) tl.addEventListener("click", function () {
      var code = (document.getElementById("cf-teacher-code").value || "").trim();
      if (!code) { msg("请输入 6 位教师课堂码。", "warn"); return; }
      C().teacherLogin(code).catch(function (e) { msg("教师身份校验失败：" + e.message, "err"); });
    });
    var sj = document.getElementById("cf-student-join");
    if (sj) sj.addEventListener("click", function () {
      var sid = (document.getElementById("cf-student-sid").value || "").trim();
      var name = (document.getElementById("cf-student-name").value || "").trim();
      var share = (document.getElementById("cf-student-share").value || "").trim().toUpperCase();
      C().joinClassroom(sid, name, share).catch(function (e) { msg("加入失败：" + e.message, "err"); });
    });
  }
  function teacherOnlyHtml(tip) {
    return '<p class="cf-muted">' + esc(tip || "该功能仅教师身份可操作。") + '</p>' +
      (CFG.authIntent === "teacher" ? teacherAuthFormHtml() :
        '<div class="cf-bar left"><button type="button" class="cf-btn" id="cf-only-teacher-auth">验证教师身份</button></div>');
  }
  function bindTeacherOnly() {
    var b = document.getElementById("cf-only-teacher-auth");
    if (b) b.addEventListener("click", function () { CFG.authIntent = "teacher"; rerenderCurrent(); });
    var tl = document.getElementById("cf-teacher-login");
    if (tl) tl.addEventListener("click", function () {
      var code = (document.getElementById("cf-teacher-code").value || "").trim();
      if (!code) { msg("请输入 6 位教师课堂码。", "warn"); return; }
      C().teacherLogin(code).catch(function (e) { msg("教师身份校验失败：" + e.message, "err"); });
    });
  }

  /* ---------------- 实时飘屏弹幕 ---------------- */
  function ensureDmScreen() {
    var layer = document.getElementById("cf-dm-screen");
    if (!layer) {
      if (!document.body) return null;
      layer = document.createElement("div");
      layer.id = "cf-dm-screen";
      layer.setAttribute("aria-hidden", "true");
      document.body.appendChild(layer);
    }
    layer.classList.toggle("cf-off", !CFG.dmLive);
    return layer;
  }
  function flyDanmaku(ev) {
    if (!CFG.dmLive) return;
    var layer = ensureDmScreen();
    if (!layer) return;
    var text = String(ev.text || "").replace(/\s+/g, " ").trim();
    if (!text) return;
    while (layer.children.length > 24) layer.removeChild(layer.firstChild);
    var el = document.createElement("div");
    el.className = "cf-fly c" + (1 + Math.floor(Math.random() * 6));
    if (ev.danmakuId != null) el.setAttribute("data-dm-id", String(ev.danmakuId));
    el.textContent = (ev.name ? ev.name + "：" : "") + text.slice(0, 80);
    var vh = global.innerHeight || 800;
    var lanes = vh < 560 ? 3 : 5;
    var lane = Math.floor(Math.random() * lanes);
    el.style.top = Math.max(70, Math.round(vh * 0.1)) + lane * (vh < 560 ? 36 : 48) + "px";
    var dur = Math.max(9, Math.min(18, 9 + el.textContent.length * 0.22));
    el.style.animationDuration = dur.toFixed(1) + "s";
    el.addEventListener("animationend", function () { el.remove(); });
    layer.appendChild(el);
  }
  function dropFly(danmakuId) {
    var layer = document.getElementById("cf-dm-screen");
    if (!layer || danmakuId == null) return;
    var nodes = layer.querySelectorAll('[data-dm-id="' + String(danmakuId) + '"]');
    for (var i = 0; i < nodes.length; i++) nodes[i].remove();
  }
  /* ---------------- 新习题弹出提醒（学生端实时接收） ---------------- */
  function clearNewQuestionLayer() {
    var layer = document.getElementById("cf-newq-layer");
    if (layer) layer.remove();
  }
  function dismissNewQuestion(qid) {
    var card = document.querySelector('#cf-newq-layer .cf-nq[data-qid="' + String(qid) + '"]');
    if (card) card.remove();
  }
  function notifyNewQuestion(q) {
    if (!q || !q.id || !C() || roleOf() !== "student") return;
    var auth = C().getStudentAuth();
    var key = "cf_newq_" + String(auth.studentId || "guest") + "_" + String(q.id);
    try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, "1"); } catch (e) { /* 存储受限 */ }
    var layer = document.getElementById("cf-newq-layer");
    if (!layer) {
      layer = document.createElement("div");
      layer.id = "cf-newq-layer";
      layer.setAttribute("role", "status");
      document.body.appendChild(layer);
    }
    while (layer.children.length >= 3) layer.removeChild(layer.firstChild);
    var card = document.createElement("div");
    card.className = "cf-nq";
    card.setAttribute("data-qid", String(q.id));
    card.innerHTML = '<h4>有新的习题要完成 · #' + esc(q.id) + '</h4>' +
      '<p class="cf-nq-title">' + esc(q.title || "新随堂题") + '</p>' +
      '<p class="cf-muted">' + (q.options || []).length + ' 个选项' +
      (q.points ? ' · ' + esc(q.points) + ' 分' : '') + '，请尽快作答</p>' +
      '<div class="cf-nq-bar"><button type="button" class="cf-btn ghost sm" data-nq-later>稍后</button>' +
      '<button type="button" class="cf-btn sm" data-nq-go>立即作答</button></div>';
    card.querySelector("[data-nq-later]").addEventListener("click", function () { card.remove(); });
    card.querySelector("[data-nq-go]").addEventListener("click", function () {
      card.remove();
      openModal("interact");
    });
    layer.appendChild(card);
    setTimeout(function () { if (card.parentNode) card.remove(); }, 20000);
    if (CFG.active === "interact") renderInteractStudentBody();
  }
  function checkPendingQuestions(state) {
    if (roleOf() !== "student" || !state || !(state.questions || []).length) return;
    var mine = myAnswers(state.sessionId);
    state.questions.slice(-3).forEach(function (q) {
      if (!mine[String(q.id)]) notifyNewQuestion(q);
    });
  }
  function onSyncEvent(ev) {
    if (!ev || typeof ev !== "object") return;
    if (ev.type === "danmaku") {
      if (!CFG.dmReady) { CFG.dmPending.push(ev); return; }
      if (ev.id > CFG.dmMinId) flyDanmaku(ev); // 历史补发不重复飘屏
    } else if (ev.type === "danmaku_hidden") {
      dropFly(ev.targetId);
    } else if (ev.type === "question_published") {
      if (roleOf() === "student") notifyNewQuestion(ev.question);
    }
    if (!CFG.active) return;
    if (CFG.active === "danmaku" && (ev.type === "danmaku" || ev.type === "danmaku_hidden")) {
      var box = document.getElementById("cf-dm-list");
      if (box) C().getState().then(function (s) {
        box.innerHTML = dmListHtml(s.danmaku || [], roleOf() === "teacher");
        if (roleOf() === "teacher") bindDmHide(box, renderDanmaku);
      }).catch(function () {});
    } else if (CFG.active === "interact") {
      if (roleOf() === "teacher" && /question|answer/.test(ev.type)) {
        loadTeacherStats(); // 局部刷新，不打断教师输入草稿
        loadCompletion();
      } else if (roleOf() === "student" && /question/.test(ev.type)) {
        renderInteractStudentBody();
      } else if (/danmaku/.test(ev.type)) {
        var auto = document.getElementById("cf-interact-auto");
        if (auto && auto.checked) refreshInteractBody();
      }
    }
  }
  function ensureSync() {
    if (CFG.syncStarted || !C()) return;
    CFG.syncStarted = true;
    ensureDmScreen();
    // 身份统一监听：任一板块验证/切换身份，当前打开的板块即刻按同一身份重渲染
    if (!CFG.authBound && C().onAuthChange) {
      CFG.authBound = true;
      C().onAuthChange(function () {
        CFG.authIntent = CFG.pendingIntent || "";
        CFG.pendingIntent = "";
        if (roleOf() !== "student") clearNewQuestionLayer();
        if (CFG.active) openModal(CFG.active);
        else if (roleOf() === "student") C().getState().then(checkPendingQuestions).catch(function () {});
      });
    }
    // 先记录当前最大事件号，保证进入页面后只飘新弹幕，不重播历史
    C().getState().then(function (s) {
      CFG.dmMinId = s.latestEventId || 0;
      CFG.dmReady = true;
      checkPendingQuestions(s); // 学生进入页面时若有未作答题，同样弹出提醒
      var pending = CFG.dmPending || [];
      CFG.dmPending = [];
      pending.forEach(function (ev) { if (ev.id > CFG.dmMinId) onSyncEvent(ev); });
    }).catch(function () { CFG.dmReady = true; });
    C().startLiveSync(onSyncEvent, function () {});
  }

  /* ---------------- 1. 导入选课名单（教师专属） ---------------- */
  function parseRoster(text) {
    var raw = String(text || "").replace(/^\uFEFF/, "").trim();
    var valid = [], skipped = [];
    if (!raw) return { valid: valid, skipped: skipped };
    function add(sid, name, major, note, line) {
      sid = String(sid == null ? "" : sid).trim();
      name = String(name == null ? "" : name).trim();
      major = String(major == null ? "" : major).trim();
      note = String(note == null ? "" : note).trim();
      if (!/^[0-9]{8,12}$/.test(sid)) { skipped.push({ line: line, reason: "学号格式非法（须为 8–12 位数字）" }); return; }
      if (!name) { skipped.push({ line: line, reason: "姓名为空" }); return; }
      if (valid.some(function (r) { return r.studentId === sid; })) {
        skipped.push({ line: line, reason: "重复学号（与前面行冲突）" }); return;
      }
      valid.push({ studentId: sid, name: name, major: major || "未填写", majorFilled: !major, note: note, line: line });
    }
    if (raw[0] === "[" || raw[0] === "{") {
      var obj;
      try { obj = JSON.parse(raw); } catch (e) {
        skipped.push({ line: 1, reason: "JSON 语法错误：" + e.message }); return { valid: valid, skipped: skipped };
      }
      var list = Array.isArray(obj) ? obj : (obj.学生 || obj.students || obj.rows || []);
      list.forEach(function (r, i) { add(r["学号"], r["姓名"], r["专业"], r["备注"], i + 1); });
      return { valid: valid, skipped: skipped };
    }
    var lines = raw.split(/\r?\n/).filter(function (l) { return l.trim(); });
    var sep = lines[0].indexOf("\t") >= 0 ? "\t" : (lines[0].indexOf(",") >= 0 ? "," : (lines[0].indexOf("，") >= 0 ? "，" : null));
    function split(line) {
      if (!sep) return line.split(/\s+/);
      var out = [], cur = "", quoted = false;
      for (var i = 0; i < line.length; i++) {
        var ch = line[i];
        if (ch === '"') { if (quoted && line[i + 1] === '"') { cur += '"'; i++; } else quoted = !quoted; }
        else if (ch === sep && !quoted) { out.push(cur.trim()); cur = ""; }
        else cur += ch;
      }
      out.push(cur.trim());
      return out;
    }
    var first = split(lines[0] || "");
    var hits = 0;
    first.forEach(function (h) {
      if (!IGNORE_HEADER.test(h) && Object.keys(HEADER_HINTS).some(function (k) { return HEADER_HINTS[k].test(h); })) hits++;
    });
    var hasHeader = hits >= 2 || HEADER_HINTS.studentId.test(first[0] || "") || HEADER_HINTS.name.test(first[1] || "");
    var m = { studentId: -1, name: -1, major: -1, note: -1 };
    if (hasHeader) {
      first.forEach(function (h, i) {
        if (IGNORE_HEADER.test(h)) return;
        Object.keys(HEADER_HINTS).forEach(function (k) {
          if (m[k] < 0 && HEADER_HINTS[k].test(h)) m[k] = i;
        });
      });
    }
    if (m.studentId < 0) m.studentId = 0;
    if (m.name < 0) m.name = 1;
    if (m.major < 0) m.major = 2;
    for (var i = hasHeader ? 1 : 0; i < lines.length; i++) {
      var c = split(lines[i]);
      add(c[m.studentId], c[m.name], c[m.major], c[m.note], i + 1);
    }
    return { valid: valid, skipped: skipped };
  }

  function renderRoster() {
    msg("");
    var content = document.getElementById("cf-modal-content");
    if (roleOf() !== "teacher") {
      content.innerHTML = teacherOnlyHtml("选课名单导入与考勤标记仅教师身份可操作；身份与互动、弹幕、云上传板块统一同步。");
      bindTeacherOnly();
      return;
    }
    content.innerHTML =
      '<p class="cf-muted">支持 Excel 复制粘贴（制表符分隔）、.xls / .xlsx 工作簿、CSV / TSV / TXT / JSON 文件，首行可以是表头。导入后生成 <code>选课名单.json</code>。</p>' +
      '<h3>粘贴名单</h3>' +
      '<textarea id="cf-roster-text" rows="7" placeholder="序号,学号,姓名,专业&#10;1,2503408001,张三,信息资源管理&#10;2,2503408002,李四,图书馆学"></textarea>' +
      '<h3>或选择文件（.xls / .xlsx / .csv / .tsv / .txt / .json）</h3>' +
      '<input id="cf-roster-file" type="file" accept=".csv,.tsv,.txt,.json,.xls,.xlsx">' +
      '<p class="cf-muted">本地目录：教师端 <code>data/</code> 过程化文件仓（局域网同源导入，无需绑定本地目录）。</p>' +
      '<div class="cf-row"><label><input type="radio" name="cf-mode" value="replace" checked style="width:auto"> 替换现有名单</label>' +
      '<label><input type="radio" name="cf-mode" value="append" style="width:auto"> 追加到现有名单</label></div>' +
      '<div class="cf-bar left"><button type="button" class="cf-btn ghost" id="cf-roster-cancel">取消</button>' +
      '<button type="button" class="cf-btn" id="cf-roster-parse">解析并预览</button></div>' +
      '<div id="cf-roster-preview"></div>';
    var $ = function (id) { return document.getElementById(id); };
    $("cf-roster-cancel").addEventListener("click", closeModal);
    $("cf-roster-file").addEventListener("change", function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var r = new FileReader();
      r.onload = function () {
        $("cf-roster-text").value = String(r.result || "");
        $("cf-roster-parse").click();
      };
      r.readAsText(f, "utf-8");
    });
    $("cf-roster-parse").addEventListener("click", function () {
      var res = parseRoster($("cf-roster-text").value);
      var h = '<h3>解析预览</h3><p>成功 <strong>' + res.valid.length + '</strong> 条 / 跳过 <strong>' +
        res.skipped.length + '</strong> 条' + (res.skipped.length ? '（异常行高亮标出行号）' : '') + '</p>';
      if (res.valid.length || res.skipped.length) {
        h += '<table class="cf-table"><thead><tr><th>行号</th><th>学号</th><th>姓名</th><th>专业</th><th>校验</th></tr></thead><tbody>';
        res.valid.forEach(function (r) {
          h += '<tr' + (r.majorFilled ? ' class="fill"' : '') + '><td>' + r.line + '</td><td>' + esc(r.studentId) +
            '</td><td>' + esc(r.name) + '</td><td>' + esc(r.major) + '</td><td>' +
            (r.majorFilled ? '专业缺省，自动补「未填写」' : '通过') + '</td></tr>';
        });
        res.skipped.forEach(function (r) {
          h += '<tr class="bad"><td>' + r.line + '</td><td colspan="3">跳过</td><td>' + esc(r.reason) + '</td></tr>';
        });
        h += '</tbody></table>';
      }
      h += '<div class="cf-bar"><button type="button" class="cf-btn ghost" id="cf-roster-back">返回修改</button>' +
        '<button type="button" class="cf-btn" id="cf-roster-confirm">确认导入教师端数据仓</button></div>';
      $("cf-roster-preview").innerHTML = h;
      $("cf-roster-back").addEventListener("click", function () { $("cf-roster-preview").innerHTML = ""; });
      $("cf-roster-confirm").addEventListener("click", function () {
        if (!res.valid.length) { msg("没有可导入的有效行。", "warn"); return; }
        var mode = document.querySelector('input[name="cf-mode"]:checked').value;
        var rows = res.valid.map(function (r) {
          return { studentId: r.studentId, name: r.name, major: r.major, note: r.note };
        });
        var task = mode === "append"
          ? C().fetchRoster().then(function (d) {
              var seen = {}, all = (d.roster || []).slice();
              all.forEach(function (r) { seen[r.studentId] = true; });
              rows.forEach(function (r) { if (!seen[r.studentId]) { all.push(r); seen[r.studentId] = true; } });
              return C().syncRoster(all);
            })
          : C().syncRoster(rows);
        task.then(function () { msg("已导入 " + res.valid.length + " 条有效记录到教师端数据仓。", "ok"); })
          .catch(function (e) { msg("导入失败：" + e.message, "err"); });
      });
    });
  }

  /* ---------------- 2. 课堂互动（教师端 / 学生端分界面） ---------------- */
  function interactToolbarHtml() {
    return '<div class="cf-row cf-muted"><label style="flex:none"><input type="checkbox" id="cf-interact-auto" style="width:auto"> 实时自动刷新</label>' +
      '<button type="button" class="cf-btn ghost sm" id="cf-interact-refresh">刷新</button></div>';
  }
  function bindInteractToolbar() {
    var r = document.getElementById("cf-interact-refresh");
    if (r) r.addEventListener("click", refreshInteractBody);
  }
  function refreshInteractBody() {
    var role = roleOf();
    if (role === "teacher") renderInteractTeacherBody();
    else if (role === "student") renderInteractStudentBody();
  }
  function renderInteract() {
    msg("");
    var role = roleOf();
    if (role === "teacher") renderInteractTeacherBody();
    else if (role === "student") renderInteractStudentBody();
    else {
      document.getElementById("cf-modal-content").innerHTML =
        authChooseHtml("互动板块按身份分开：教师端负责发题、统计与弹幕管理；学生端负责加入课堂与作答。验证一次身份，其他板块自动同步。", "teacher");
      bindAuthChoose();
    }
  }

  function renderInteractTeacherBody() {
    var wrap = document.getElementById("cf-modal-content");
    if (!wrap) return;
    wrap.innerHTML = interactToolbarHtml() +
      '<h3>发布随堂题<span class="cf-view-tag">教师端</span></h3>' +
      '<label class="cf-muted">题干</label><textarea id="cf-i-title" rows="3" placeholder="例如：需求分析阶段的核心产出是什么？"></textarea>' +
      '<label class="cf-muted" style="display:block;margin-top:8px">选项（每行一个，A/B/C/D）</label>' +
      '<textarea id="cf-i-options" rows="4" placeholder="需求规格说明书&#10;项目计划&#10;测试报告&#10;用户手册"></textarea>' +
      '<div class="cf-row"><label>正确答案<select id="cf-i-answer"><option>A</option><option>B</option><option>C</option><option>D</option></select></label>' +
      '<label>分值<input id="cf-i-points" type="number" min="1" max="100" value="1"></label></div>' +
      '<div class="cf-bar left"><button type="button" class="cf-btn" id="cf-i-publish">发布题目</button></div>' +
      '<h3>完成情况总览（图表 + 数据）<span class="cf-view-tag">实时</span></h3><div id="cf-i-completion" class="cf-muted">加载中…</div>' +
      '<h3>答题统计（选项人数 / 占比 · 正确率 · 空状态）</h3><div id="cf-i-stats" class="cf-muted">加载中…</div>' +
      '<div class="cf-bar left"><button type="button" class="cf-btn ghost sm" id="cf-i-export">导出统计 CSV</button></div>' +
      '<h3>弹幕管理</h3><div id="cf-i-dm" class="cf-muted">加载中…</div>' +
      '<h3>已发布题目（教师只读）</h3><div id="cf-i-questions" class="cf-muted">加载中…</div>';
    bindInteractToolbar();
    var $ = function (id) { return document.getElementById(id); };
    $("cf-i-publish").addEventListener("click", function () {
      var title = $("cf-i-title").value.trim();
      var options = $("cf-i-options").value.split("\n").map(function (x) { return x.trim(); }).filter(Boolean);
      if (!title || options.length < 2) { msg("请填写题干与至少两个选项。", "warn"); return; }
      C().publishQuestion({ title: title, options: options, answer: $("cf-i-answer").value, points: Number($("cf-i-points").value) || 1 })
        .then(function (r) { msg("题目 #" + r.question.id + " 已发布到全班。", "ok"); $("cf-i-title").value = ""; $("cf-i-options").value = ""; renderInteractTeacherBody(); })
        .catch(function (e) { msg("发布失败：" + e.message, "err"); });
    });
    $("cf-i-export").addEventListener("click", function () {
      C().exportStatsCsv().then(function (csv) {
        var a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
        a.download = "classflow-stats.csv";
        a.click();
      }).catch(function (e) { msg("导出失败：" + e.message, "err"); });
    });
    C().getState().then(function (s) {
      var qbox = $("cf-i-questions");
      if (qbox) {
        var qs = s.questions || [];
        qbox.innerHTML = qs.length ? qs.map(function (q) {
          return '<div style="margin:8px 0;padding:8px;background:#fff;border:1px solid #f0dfd2;border-radius:6px">' +
            '<strong>#' + q.id + ' ' + esc(q.title) + '</strong>' +
            '<div class="cf-muted">标准答案：' + esc(q.answer || "—") + ' · ' + (q.options || []).join(" / ") + '</div></div>';
        }).join("") : '暂无随堂题（在上方发布）';
      }
      var list = (s.danmaku || []).filter(function (d) { return !d.hidden; });
      var el = $("cf-i-dm");
      if (el) {
        el.innerHTML = list.length ? list.map(function (d) {
          return '<div class="cf-dm"><span><strong>' + esc(d.name) + '</strong> ' + esc(d.text) + '</span>' +
            '<button type="button" class="cf-btn ghost sm" data-hide="' + d.id + '">隐藏</button></div>';
        }).join("") : '暂无弹幕（由学生实时发送）';
        el.querySelectorAll("[data-hide]").forEach(function (b) {
          b.addEventListener("click", function () {
            C().hideDanmaku(b.getAttribute("data-hide")).then(renderInteractTeacherBody).catch(function (e) { msg(e.message, "err"); });
          });
        });
      }
    }).catch(function () {});
    loadTeacherStats();
    loadCompletion();
  }

  function loadTeacherStats() {
    C().fetchStats().then(function (r) {
      var el = document.getElementById("cf-i-stats");
      if (!el) return;
      var stats = r.stats || [];
      el.innerHTML = stats.length ? stats.map(function (s) {
        if (s.empty) return '<div class="cf-dm"><strong>#' + s.questionId + ' ' + esc(s.title) + '</strong><span>尚无人作答 · 空状态</span></div>';
        return '<div class="cf-dm"><span><strong>#' + s.questionId + ' ' + esc(s.title) + '</strong> · 正确率 ' +
          (s.accuracy != null ? s.accuracy + "%" : "—") + ' · 平均分 ' + (s.avgScore != null ? s.avgScore : "—") +
          '</span><span>' + (s.distribution || []).map(function (o) {
            return esc(o.option) + " " + (o.count || 0) + "人(" + (o.ratio || 0) + "%)";
          }).join(" / ") + '</span></div>';
      }).join("") : '暂无题目统计（发布题目并作答后显示）';
    }).catch(function (e) { msg("统计加载失败：" + e.message, "err"); });
  }

  function loadCompletion() {
    var el = document.getElementById("cf-i-completion");
    if (!el || !C().fetchCompletion) return;
    C().fetchCompletion().then(function (d) {
      el = document.getElementById("cf-i-completion");
      if (!el) return;
      var qs = d.questions || [], stus = d.students || [];
      var h = '<div class="cf-kpis">' +
        '<div class="cf-kpi"><small>已发布题目</small><strong>' + d.questionCount + '</strong></div>' +
        '<div class="cf-kpi"><small>应参与人数</small><strong>' + d.baseCount + '</strong></div>' +
        '<div class="cf-kpi"><small>累计完成人次</small><strong>' + d.totalCompleted + '</strong></div>' +
        '<div class="cf-kpi"><small>总体完成率</small><strong>' + d.overallRate + '%</strong></div>' +
        '<div class="cf-kpi"><small>全部完成人数</small><strong>' + d.allDone + '</strong></div>' +
        '</div>';
      if (!qs.length) {
        h += '<p class="cf-muted">暂无已发布习题；发布后这里实时显示每题完成率与学生完成情况。</p>';
      } else {
        h += '<div class="cf-chart"><strong>各题完成情况（已完成 / 应完成）</strong>';
        qs.forEach(function (q) {
          h += '<div class="cf-chart-row"><div class="cf-chart-top">' +
            '<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">#' + q.questionId + ' ' + esc(q.title) + '</span>' +
            '<span style="flex:none;white-space:nowrap">' + q.completed + '/' + q.expected + ' 人 · ' + q.rate + '%' +
            (q.accuracy != null ? ' · 正确率 ' + q.accuracy + '%' : '') + '</span></div>' +
            '<div class="cf-chart-bar"><i style="width:' + Math.min(100, q.rate) + '%"></i></div>' +
            '<div class="cf-dist">' + (q.distribution || []).map(function (o) {
              return '<span>' + esc(o.option) + ' ' + o.count + '人(' + o.ratio + '%)</span>';
            }).join("") + '</div></div>';
        });
        h += '</div>';
        h += '<h3>学生完成明细（已完成题号 / 共 ' + qs.length + ' 题）</h3>' +
          '<table class="cf-table"><thead><tr><th>学号</th><th>姓名</th><th>已完成</th><th>进度</th><th>完成题号</th></tr></thead><tbody>';
        stus.forEach(function (s) {
          h += '<tr><td>' + esc(s.studentId) + '</td><td>' + esc(s.name) + (s.inRoster ? '' : '（名单外）') + '</td>' +
            '<td>' + s.completed + '/' + s.total + '</td>' +
            '<td><div class="cf-chart-bar" style="height:8px;min-width:70px"><i style="width:' + Math.min(100, s.rate) + '%"></i></div>' +
            '<small>' + s.rate + '%</small></td><td>' + (s.doneIds.length ? '#' + s.doneIds.join(' #') : '—') + '</td></tr>';
        });
        h += '</tbody></table>';
      }
      el.innerHTML = h;
    }).catch(function (e) { el.textContent = "完成情况加载失败：" + e.message; });
  }

  function renderInteractStudentBody() {
    var wrap = document.getElementById("cf-modal-content");
    if (!wrap) return;
    var auth = C().getStudentAuth();
    wrap.innerHTML = interactToolbarHtml() +
      '<h3>我的课堂状态<span class="cf-view-tag student">学生端</span></h3>' +
      '<p>已加入课堂：<strong>' + esc(auth.studentId) + '</strong>' + (auth.name ? '（' + esc(auth.name) + '）' : '') +
      '</p><p class="cf-muted">切换身份可进入教师端（发布题目、查看统计与弹幕管理）。</p>' +
      '<div class="cf-bar left"><button type="button" class="cf-btn ghost sm" id="cf-s-quick-dm">去发送弹幕</button></div>' +
      '<h3>随堂题作答</h3><div id="cf-s-questions" class="cf-muted">加载中…</div>';
    bindInteractToolbar();
    var qd = document.getElementById("cf-s-quick-dm");
    if (qd) qd.addEventListener("click", function () { openModal("danmaku"); });
    C().getState().then(function (s) {
      var qbox = document.getElementById("cf-s-questions");
      if (!qbox) return;
      var mine = myAnswers(s.sessionId);
      var qs = s.questions || [];
      qbox.innerHTML = qs.length ? qs.map(function (q) {
        var picked = mine[String(q.id)] || "";
        return '<div style="margin:8px 0;padding:8px;background:#fff;border:1px solid #f0dfd2;border-radius:6px">' +
          '<strong>#' + q.id + ' ' + esc(q.title) + '</strong>' +
          (picked ? '<span class="cf-badge" style="margin-left:8px">已提交 ' + esc(picked) + '</span>' : '') +
          '<div class="cf-row">' + (q.options || []).map(function (o, i) {
            var L = String.fromCharCode(65 + i);
            return '<button type="button" class="cf-btn ' + (picked ? "ghost" : "") + ' sm" data-q="' + q.id +
              '" data-o="' + L + '"' + (picked ? ' disabled' : '') + '>' + L + '. ' + esc(o) + '</button>';
          }).join("") + '</div></div>';
      }).join("") : '暂无随堂题（等待教师发布）';
      qbox.querySelectorAll("[data-o]").forEach(function (b) {
        b.addEventListener("click", function () {
          C().submitAnswer(b.getAttribute("data-q"), b.getAttribute("data-o"))
            .then(function () {
              var qid = b.getAttribute("data-q");
              saveMyAnswer(s.sessionId, qid, b.getAttribute("data-o"));
              dismissNewQuestion(qid);
              msg("作答已提交，教师端完成情况实时更新。", "ok");
              renderInteractStudentBody();
            })
            .catch(function (e) { msg("作答失败：" + e.message, "err"); });
        });
      });
    }).catch(function (e) { msg("加载题目失败：" + e.message, "err"); });
  }

  /* ---------------- 3. 课堂弹幕（教师管理 / 学生发送） ---------------- */
  function dmListHtml(list, withHide) {
    var visible = (list || []).filter(function (d) { return !d.hidden; });
    if (!visible.length) return '<p class="cf-muted">暂无弹幕，输入内容后点击发送。</p>';
    return visible.slice(-30).map(function (d) {
      return '<div class="cf-dm"><span><strong>' + esc(d.name) + '</strong> ' + esc(d.text) + '</span>' +
        (withHide ? '<button type="button" class="cf-btn ghost sm" data-hide="' + d.id + '">隐藏</button>' : '') + '</div>';
    }).join("");
  }
  function bindDmHide(el, rerender) {
    el.querySelectorAll("[data-hide]").forEach(function (b) {
      b.addEventListener("click", function () {
        C().hideDanmaku(b.getAttribute("data-hide")).then(rerender).catch(function (e) { msg(e.message, "err"); });
      });
    });
  }
  function renderDanmaku() {
    msg("");
    var content = document.getElementById("cf-modal-content");
    var role = roleOf();
    var isTeacher = role === "teacher";
    var auth = role === "student" ? C().getStudentAuth() : {};
    content.innerHTML =
      '<p class="cf-muted">弹幕实时同步到局域网课堂，并在教材页飘过；输入内容后点击发送。</p>' +
      (isTeacher
        ? '<p><span class="cf-view-tag">教师管理</span> 教师身份可隐藏违规弹幕；如需发送弹幕，请点上方「切换为学生」。</p>'
        : role === "student"
          ? '<p><span class="cf-view-tag student">学生发言</span> 已加入课堂：' + esc(auth.studentId || "") + (auth.name ? ' ' + esc(auth.name) : '') + '</p>'
          : authChooseHtml("发送弹幕需学生身份，管理弹幕需教师身份；验证后各板块统一生效。", "student")) +
      (role !== "guest"
        ? '<h3>' + (isTeacher ? '弹幕管理' : '弹幕内容') + '</h3>' +
          (isTeacher ? '' : '<input id="cf-d-text" type="text" maxlength="140" placeholder="例如：这道题我选 B，对吗？">') +
          '<div class="cf-bar left">' +
          (isTeacher ? '' : '<button type="button" class="cf-btn" id="cf-d-send">发送弹幕</button>') +
          '<button type="button" class="cf-btn ghost" id="cf-d-toggle">关闭弹幕</button>' +
          '<button type="button" class="cf-btn ghost" id="cf-d-close">关闭面板</button></div>' +
          '<h3>实时弹幕</h3><div id="cf-dm-list">加载中…</div>'
        : '');
    if (role === "guest") { bindAuthChoose(); return; }
    var $ = function (id) { return document.getElementById(id); };
    var dmOn = CFG.dmLive !== false;
    $("cf-d-toggle").textContent = dmOn ? "关闭弹幕" : "显示弹幕";
    $("cf-dm-list").hidden = !dmOn;
    $("cf-d-close").addEventListener("click", closeModal);
    $("cf-d-toggle").addEventListener("click", function () {
      dmOn = !dmOn;
      CFG.dmLive = dmOn;
      ensureDmScreen();
      $("cf-d-toggle").textContent = dmOn ? "关闭弹幕" : "显示弹幕";
      $("cf-dm-list").hidden = !dmOn;
    });
    function loadList() {
      C().getState().then(function (s) {
        var el = $("cf-dm-list");
        if (el) {
          el.innerHTML = dmListHtml(s.danmaku || [], isTeacher);
          if (isTeacher) bindDmHide(el, renderDanmaku);
        }
      }).catch(function (e) { msg("无法连接教师端：" + e.message, "err"); });
    }
    if ($("cf-d-send")) $("cf-d-send").addEventListener("click", function () {
      var text = $("cf-d-text").value.trim();
      if (!text) { msg("请输入弹幕内容。", "warn"); return; }
      C().sendDanmaku(text).then(function () {
        $("cf-d-text").value = "";
        msg("弹幕已发送。", "ok");
        loadList();
      }).catch(function (e) { msg("发送失败：" + e.message, "err"); });
    });
    loadList();
  }

  /* ---------------- 4. 练习入口 ---------------- */
  var PRACTICE = [
    ["第 01 章", "信息系统与智能体概述", "/html教材/ch01.html"],
    ["第 02 章", "规划与可行性", "/html教材/ch02.html"],
    ["第 03 章", "需求分析", "/html教材/ch03.html"],
    ["第 04 章", "总体设计与架构", "/html教材/ch04.html"],
    ["第 05 章", "知识库与提示词", "/html教材/ch05.html"],
    ["第 06 章", "记忆与多模态", "/html教材/ch06.html"],
    ["第 07 章", "工作流与多智能体", "/html教材/ch07.html"],
    ["第 08 章", "低代码与 AI 编程", "/html教材/ch08.html"],
    ["第 09 章", "实施测试与项目管理", "/html教材/ch09.html"],
    ["实验体系", "抗 AI 代做四机制", "/html教材/lab-redesign.html"],
    ["场景项目包", "三套贯穿式项目", "/html教材/project-packs.html"],
    ["实验环境", "平台与工具说明", "/html教材/课程实验环境.html"]
  ];
  function renderPractice() {
    msg("");
    document.getElementById("cf-modal-content").innerHTML =
      '<p class="cf-muted">九章练习与实验入口均来自教材现有页面，点击即可打开。</p>' +
      '<div class="cf-grid">' + PRACTICE.map(function (p) {
        return '<a class="cf-card" href="' + esc(urlOf(p[2])) + '"><small>' + esc(p[0]) + '</small>' + esc(p[1]) + '</a>';
      }).join("") + '</div>' +
      '<div class="cf-bar left"><button type="button" class="cf-btn ghost" id="cf-p-close">关闭</button></div>';
    document.getElementById("cf-p-close").addEventListener("click", closeModal);
  }

  /* ---------------- 5. 上传到线上仓库（教师专属） ---------------- */
  function renderUpload() {
    msg("");
    var content = document.getElementById("cf-modal-content");
    if (roleOf() !== "teacher") {
      content.innerHTML = teacherOnlyHtml("过程化课堂数据归档入仓仅教师身份可操作；身份与互动、名单、弹幕板块统一同步。");
      bindTeacherOnly();
      return;
    }
    content.innerHTML =
      '<p>将当前课堂数据以过程化文本归档到教师端 <code>data/archives/&lt;场次&gt;/</code>，由教师本地 Git 提交（无需 GitHub PAT）。</p>' +
      '<div id="cf-u-info" class="cf-muted">读取课堂信息…</div>' +
      '<div class="cf-bar left"><button type="button" class="cf-btn ghost" id="cf-u-cancel">取消</button>' +
      '<button type="button" class="cf-btn" id="cf-u-submit">上传并提交（归档入仓）</button></div>' +
      '<div id="cf-u-result"></div>';
    var $ = function (id) { return document.getElementById(id); };
    $("cf-u-cancel").addEventListener("click", closeModal);
    C().getConfig().then(function (cfg) {
      $("cf-u-info").innerHTML = '场次 <code>' + esc(cfg.sessionId) + '</code> · 学生入课堂码 <code>' +
        esc(cfg.sharecode) + '</code> · 事件序号 ' + (cfg.latestEventId || 0);
    }).catch(function (e) { $("cf-u-info").textContent = "读取失败：" + e.message; });
    $("cf-u-submit").addEventListener("click", function () {
      C().archive().then(function (r) {
        var m = r.manifest || {};
        $("cf-u-result").innerHTML = '<h3>归档完成</h3><p>目录：<code>data/archives/' + esc(m.sessionId || "") + '/</code></p>' +
          '<p class="cf-muted">文本文件已生成，明文学号名单与标准答案不进入公共仓库。</p>';
        msg("归档入仓成功，可本地 Git 提交。", "ok");
      }).catch(function (e) { msg("归档失败：" + e.message, "err"); });
    });
  }

  function init() {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ensureUI);
    else ensureUI();
  }

  global.ClassFlowEmbed = {
    setServer: function (url) { CFG.server = url || ""; },
    getServer: serverBase,
    openModal: openModal,
    closeModal: closeModal,
    parseRoster: parseRoster,
    init: init
  };
  init();
})(typeof window !== "undefined" ? window : globalThis);
