/* ===========================================================
   classflow-cloud.js · v1.0 云端方法兼容层 → 局域网教师端服务器
   保留 v1.0 的 8 个方法签名（sendDanmaku / fetchDanmaku / hideDanmaku /
   publishQuestion / fetchQuestions / withdrawQuestion / submitAnswer /
   fetchAnswers），底层改由教师端局域网服务提供 REST + SSE 实时同步。
   可靠性（A2）：
   - 以已见最大 eventId 做消息去重；
   - 连续失败 3 次进入降级提示，停止 SSE 空转（仅低频健康探测）；
   - 窗口重新可见时补拉一次增量事件；
   - 严格单实例连接，杜绝定时器叠加。
   =========================================================== */
(function (global) {
  "use strict";

  var state = {
    base: "",
    maxSeenId: 0,
    source: null,
    reconnectTimer: null,
    healthTimer: null,
    failCount: 0,
    running: false,
    degradable: true,
    onEvent: null,
    onStatus: null,
    visibilityBound: false
  };

  function getBase() {
    if (state.base) return state.base.replace(/\/$/, "");
    var q = new URLSearchParams(global.location.search).get("server");
    if (q) return q.replace(/\/$/, "");
    return global.location.origin;
  }
  function withAccessQuery(path) {
    // 部署平台会在页面 URL 注入访问码；透传至 API 请求，避免网关拦截
    var m = /[?&]sharecode=([^&#]+)/.exec(global.location.search || "");
    if (!m) return path;
    var hash = path.indexOf("#");
    var base = hash < 0 ? path : path.slice(0, hash);
    var suffix = hash < 0 ? "" : path.slice(hash);
    if (/[?&]sharecode=/.test(base)) return path;
    return base + (base.indexOf("?") >= 0 ? "&" : "?") + "sharecode=" + encodeURIComponent(m[1]) + suffix;
  }
  function setBase(url) {
    state.base = url || "";
    stopLiveSync();
  }
  /* 统一身份状态：教师 / 学生 / 访客三选一，互斥且全板块同步 */
  function emitAuthChange(reason) {
    try {
      global.dispatchEvent(new CustomEvent("classflow:authchange", {
        detail: { role: getRole(), reason: reason || "" }
      }));
    } catch (e) { /* 环境不支持 CustomEvent */ }
  }
  function setToken(token) {
    var t = token || "";
    try {
      if (t) sessionStorage.removeItem("cf_student_auth"); // 教师身份与学生身份互斥
      sessionStorage.setItem("cf_teacher_token", t);
    } catch (e) { /* 存储受限 */ }
    emitAuthChange("teacher");
  }
  function getToken() {
    try { return sessionStorage.getItem("cf_teacher_token") || ""; } catch (e) { return ""; }
  }
  function setStudentAuth(authObj) {
    var a = authObj || {};
    try {
      if (a && a.studentId && a.token) sessionStorage.removeItem("cf_teacher_token");
      sessionStorage.setItem("cf_student_auth", JSON.stringify(a));
    } catch (e) { /* ignore */ }
    emitAuthChange("student");
  }
  function getStudentAuth() {
    try { return JSON.parse(sessionStorage.getItem("cf_student_auth") || "{}"); } catch (e) { return {}; }
  }
  function getRole() {
    if (getToken()) return "teacher";
    var a = getStudentAuth();
    if (a && a.studentId && a.token) return "student";
    return "guest";
  }
  function logout() {
    try {
      sessionStorage.removeItem("cf_teacher_token");
      sessionStorage.removeItem("cf_student_auth");
    } catch (e) { /* ignore */ }
    emitAuthChange("logout");
  }
  function onAuthChange(fn) {
    if (typeof fn !== "function") return function () {};
    global.addEventListener("classflow:authchange", fn);
    return function () { global.removeEventListener("classflow:authchange", fn); };
  }
  try {
    global.addEventListener("storage", function (e) {
      if (e.key === "cf_teacher_token" || e.key === "cf_student_auth") emitAuthChange("storage");
    });
  } catch (e) { /* ignore */ }

  function teacherHeaders() {
    var token = getToken();
    return { "Authorization": "Bearer " + token, "X-ClassFlow-Token": token };
  }
  function withTeacherQuery(path) {
    var sep = path.indexOf("?") >= 0 ? "&" : "?";
    return path + sep + "teacherToken=" + encodeURIComponent(getToken());
  }

  async function api(method, path, body, withTeacherAuth) {
    path = withAccessQuery(path);
    var headers = { "Content-Type": "application/json" };
    if (withTeacherAuth) {
      var h = teacherHeaders();
      headers.Authorization = h.Authorization;
      headers["X-ClassFlow-Token"] = h["X-ClassFlow-Token"];
      path = withTeacherQuery(path);
    }
    var res = await fetch(getBase() + path, {
      method: method,
      headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    var data = null;
    try { data = await res.json(); } catch (e) { data = { error: "服务器返回非 JSON 响应" }; }
    if (!res.ok) {
      var message = (data && data.error) || ("HTTP " + res.status);
      if (withTeacherAuth && res.status === 401) {
        // 令牌失效或场次到期：清除本地失效身份并广播，避免界面仍显示「教师端」却处处失败
        logout();
        message = "教师身份已过期或未验证，请重新输入教师课堂码";
      }
      var err = new Error(message);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function emitStatus(status, detail) {
    if (typeof state.onStatus === "function") state.onStatus(status, detail || "");
  }
  function dispatch(ev) {
    if (!ev || typeof ev.id !== "number") return;
    if (ev.id <= state.maxSeenId) return; // 去重：已见最大 id
    state.maxSeenId = ev.id;
    if (typeof state.onEvent === "function") state.onEvent(ev);
  }

  function clearTimers() {
    if (state.reconnectTimer) { clearTimeout(state.reconnectTimer); state.reconnectTimer = null; }
    if (state.healthTimer) { clearInterval(state.healthTimer); state.healthTimer = null; }
  }

  function closeSource() {
    if (state.source) {
      try { state.source.close(); } catch (e) { /* ignore */ }
      state.source = null;
    }
  }

  /** 启动实时同步：单实例 SSE + 去重 + 失败降级 + 可见性补拉 */
  function startLiveSync(onEvent, onStatus) {
    // 先彻底停止旧实例，避免定时器叠加
    stopLiveSync(true);
    state.onEvent = onEvent || null;
    state.onStatus = onStatus || null;
    state.running = true;
    state.failCount = 0;
    state.degradable = true;
    bindVisibility();
    connectSSE();
  }

  function connectSSE() {
    if (!state.running) return;
    closeSource();
    emitStatus("connecting", "正在连接教师端局域网服务…");
    try {
      var src = new EventSource(getBase() + withAccessQuery("/api/events?since=" + state.maxSeenId));
      state.source = src;
      src.addEventListener("sync", function (e) {
        state.failCount = 0;
        emitStatus("connected", "实时同步正常");
        try { dispatch(JSON.parse(e.data)); } catch (err) { /* 忽略坏帧 */ }
      });
      src.onopen = function () {
        state.failCount = 0;
        emitStatus("connected", "实时同步正常");
        pullSince(); // 连接建立后补拉一次，防止事件缝隙
      };
      src.onerror = function () {
        closeSource();
        state.failCount += 1;
        if (state.failCount >= 3) {
          emitStatus("degraded", "局域网连接中断，已暂停自动同步；请确认教师端服务器与同一 Wi-Fi，再点击「重连」");
          startHealthProbe();
        } else {
          emitStatus("reconnecting", "连接波动，第 " + state.failCount + " 次重试…");
          state.reconnectTimer = setTimeout(connectSSE, 800 * state.failCount);
        }
      };
    } catch (e) {
      emitStatus("degraded", "当前浏览器不支持实时推送，已切换为手动刷新");
      state.degradable = false;
    }
  }

  /** 降级态低频健康探测（不空转拉取事件，恢复后自动重连补齐） */
  function startHealthProbe() {
    if (state.healthTimer) return;
    state.healthTimer = setInterval(async function () {
      try {
        await api("GET", "/api/health");
        clearTimers();
        state.failCount = 0;
        emitStatus("reconnecting", "检测到教师端恢复，正在重连…");
        connectSSE();
      } catch (e) { /* 保持降级提示 */ }
    }, 15000);
  }

  function stopLiveSync(silent) {
    state.running = false;
    clearTimers();
    closeSource();
    if (!silent) emitStatus("stopped", "已停止实时同步");
  }

  async function pullSince() {
    try {
      var data = await api("GET", "/api/sync?since=" + state.maxSeenId);
      (data.events || []).forEach(dispatch);
      return data;
    } catch (e) {
      return null;
    }
  }

  function bindVisibility() {
    if (state.visibilityBound) return;
    state.visibilityBound = true;
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && state.running) pullSince(); // 窗口重新可见时补拉一次
    });
  }

  /* ---------- v1.0 兼容的 8 个云端方法 ---------- */
  function fetchDanmaku() {
    return api("GET", "/api/state").then(function (s) {
      return s.danmaku || [];
    });
  }
  function sendDanmaku(text) {
    var auth = getStudentAuth();
    return api("POST", "/api/danmaku", { studentId: auth.studentId, text: text, token: auth.token });
  }
  function hideDanmaku(id) {
    return api("POST", "/api/danmaku/hide", { id: Number(id) }, true);
  }
  function fetchQuestions() {
    return api("GET", "/api/state").then(function (s) {
      return s.questions || [];
    });
  }
  function publishQuestion(q) {
    return api("POST", "/api/questions", q, true);
  }
  function withdrawQuestion(id) {
    return api("DELETE", "/api/questions/" + Number(id), undefined, true);
  }
  function submitAnswer(questionId, option) {
    var auth = getStudentAuth();
    return api("POST", "/api/answers", {
      questionId: Number(questionId), studentId: auth.studentId, option: option, token: auth.token
    });
  }
  function fetchAnswers() {
    // 保持 v1.0 答案列列级权限语义：客户端不直接读取原始答卷（原云端报 42501），
    // 教师端统计统一走 fetchStats() 的聚合结果，避免个体作答明细泄露。
    return Promise.reject(new Error("答案明细受列级权限保护（对标 42501），请使用 fetchStats() 获取聚合统计"));
  }

  /* ---------- 新增局域网能力接口 ---------- */
  function getConfig() { return api("GET", "/api/config"); }
  function getState() { return api("GET", "/api/state"); }
  function joinClassroom(studentId, name, sharecode) {
    return api("POST", "/api/join", { studentId: studentId, name: name, sharecode: sharecode })
      .then(function (res) { setStudentAuth(res); return res; });
  }
  function teacherLogin(teacherCode) {
    return api("POST", "/api/auth/teacher", { teacherCode: teacherCode }).then(function (res) {
      setToken(res.token);
      return res;
    });
  }
  function fetchRoster() { return api("GET", "/api/roster", undefined, true); }
  function syncRoster(rows) { return api("POST", "/api/roster", { rows: rows }, true); }
  function markAttendance(studentId, status, note) {
    return api("PATCH", "/api/attendance", { studentId: studentId, status: status, note: note }, true);
  }
  function fetchStats() { return api("GET", "/api/stats", undefined, true); }
  function fetchCompletion() { return api("GET", "/api/completion", undefined, true); }
  function exportStatsCsv() {
    return fetch(getBase() + withTeacherQuery(withAccessQuery("/api/stats/export.csv")), {
      headers: teacherHeaders()
    }).then(function (r) {
      if (!r.ok) throw new Error("导出失败 HTTP " + r.status);
      return r.text();
    });
  }
  function rollcall(count, seed) {
    return api("POST", "/api/rollcall", { count: Number(count) || 1, seed: seed || "" }, true);
  }
  function archive() { return api("POST", "/api/archive", {}, true); }
  function reconnect() {
    state.failCount = 0;
    clearTimers();
    emitStatus("reconnecting", "正在重连…");
    connectSSE();
  }

  global.ClassFlowCloud = {
    getBase: getBase, setBase: setBase, setToken: setToken, getToken: getToken,
    setStudentAuth: setStudentAuth, getStudentAuth: getStudentAuth,
    getRole: getRole, logout: logout, onAuthChange: onAuthChange,
    startLiveSync: startLiveSync, stopLiveSync: stopLiveSync, reconnect: reconnect, pullSince: pullSince,
    sendDanmaku: sendDanmaku, fetchDanmaku: fetchDanmaku, hideDanmaku: hideDanmaku,
    publishQuestion: publishQuestion, fetchQuestions: fetchQuestions, withdrawQuestion: withdrawQuestion,
    submitAnswer: submitAnswer, fetchAnswers: fetchAnswers,
    getConfig: getConfig, getState: getState, joinClassroom: joinClassroom, teacherLogin: teacherLogin,
    fetchRoster: fetchRoster, syncRoster: syncRoster, markAttendance: markAttendance,
    fetchStats: fetchStats, fetchCompletion: fetchCompletion,
    exportStatsCsv: exportStatsCsv, rollcall: rollcall, archive: archive
  };
})(typeof window !== "undefined" ? window : globalThis);
