/* ===========================================================
   ClassFlow LAN Server · 教师端电脑模拟服务器
   零第三方依赖（Node.js 原生 http + fs + crypto），教师端运行：
     node server/server.js [--port 8080] [--fresh]
   同时承担：静态页面托管 + REST API + SSE 实时推送 + 过程化数据入仓。
   学生端只需在同局域网浏览器访问 http://<教师端IP>:8080，
   不依赖公网、Supabase 或 GitHub PAT，从根源解决课堂通信问题。
   =========================================================== */
"use strict";

const http = require("http");
const os = require("os");
const fs = require("fs");
const path = require("path");
const auth = require("./auth");
const fairness = require("./fairness");
const { ClassroomStore } = require("./store");

const ROOT = path.resolve(__dirname, "..");
const WEB_DIR = path.join(ROOT, "web");
const EMBED_DIR = path.join(ROOT, "textbook-embed");
const BASE_DIR = path.resolve(ROOT, ".."); // 教师基线仓库根目录（DSDH-ar/ISAD）
const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8"));

function parseArgs(argv) {
  const out = { freshSession: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--port" && argv[i + 1]) { out.port = Number(argv[++i]); }
    else if (argv[i] === "--host" && argv[i + 1]) { out.host = argv[++i]; }
    else if (argv[i] === "--data-dir" && argv[i + 1]) { out.dataDir = path.resolve(argv[++i]); }
    else if (argv[i] === "--fresh") { out.freshSession = true; }
  }
  return out;
}

function lanAddresses() {
  const ips = [];
  const ifaces = os.networkInterfaces();
  Object.keys(ifaces).forEach(name => {
    (ifaces[name] || []).forEach(info => {
      if (info.family === "IPv4" && !info.internal) ips.push({ iface: name, address: info.address });
    });
  });
  return ips;
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS"
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", chunk => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error("请求体超过 1MB 限制"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (_) { reject(new Error("JSON 格式错误")); }
    });
    req.on("error", reject);
  });
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon"
};

function serveStatic(res, baseDir, relPath) {
  const full = path.resolve(baseDir, "." + relPath);
  if (!full.startsWith(path.resolve(baseDir))) return sendJson(res, 403, { error: "禁止路径穿越" });
  const file = fs.existsSync(full) && fs.statSync(full).isFile() ? full : path.join(baseDir, "index.html");
  if (!fs.existsSync(file)) return sendJson(res, 404, { error: "页面不存在" });
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  fs.createReadStream(file).pipe(res);
}

function createServer(options) {
  const opts = Object.assign({}, CFG, options || {});
  const store = new ClassroomStore(opts.dataDir, {
    classroomName: opts.classroomName,
    ttlHours: opts.sessionTtlHours,
    teacherCode: process.env.CF_TEACHER_CODE || opts.teacherCode,
    sharecode: process.env.CF_SHARECODE || opts.sharecode,
    freshSession: opts.freshSession
  });
  const sseClients = new Set();
  const lastDanmakuAt = new Map();

  function teacherAuth(req, u) {
    // 优先读取可透传的自定义头与查询参数；部分部署网关会重写 Authorization 头
    let token = req.headers["x-classflow-token"] ? String(req.headers["x-classflow-token"]).trim() : "";
    if (!token && u && typeof u.searchParams.get === "function") token = (u.searchParams.get("teacherToken") || "").trim();
    if (!token) {
      const h = req.headers.authorization || "";
      if (h.startsWith("Bearer ")) token = h.slice(7).trim();
    }
    return auth.verifyTeacherToken(store.session, token);
  }

  function broadcast(ev) {
    const chunk = "id: " + ev.id + "\nevent: sync\ndata: " + JSON.stringify(ev) + "\n\n";
    sseClients.forEach(client => {
      try { client.res.write(chunk); } catch (_) { sseClients.delete(client); }
    });
  }

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://localhost");
    const pathname = decodeURIComponent(u.pathname);

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS"
      });
      return res.end();
    }

    /* ---------------- 静态页面（同源，规避混合内容拦截） ---------------- */
    // 首页 = 教师基线数字教材门户；教师端控制台位于 /classflow
    if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      return serveStatic(res, BASE_DIR, "/index.html");
    }
    if (req.method === "GET" && (pathname === "/classflow" || pathname === "/classflow/")) {
      return serveStatic(res, WEB_DIR, "/index.html");
    }
    if (req.method === "GET" && (pathname === "/embed" || pathname === "/embed/")) {
      return serveStatic(res, EMBED_DIR, "/ch-demo.html");
    }
    // 教师基线资源（app.js / style.css / 选课名单.json / html教材 / pages）
    if (req.method === "GET" && /^\/(app\.js|style\.css|选课名单\.json|html教材\/.*|pages\/.*)$/.test(pathname)) {
      return serveStatic(res, BASE_DIR, pathname);
    }
    // ClassFlow 增量资源
    if (req.method === "GET" && /^\/(classflow-style\.css|classflow\.js|classflow-cloud\.js|classflow-embed\.js|xlsx-lite\.js)$/.test(pathname)) {
      const dir = pathname === "/classflow-embed.js" ? EMBED_DIR
        : (pathname === "/classflow-style.css" ? WEB_DIR : BASE_DIR);
      const file = path.join(dir, pathname === "/classflow-style.css" ? "style.css" : path.basename(pathname));
      if (fs.existsSync(file)) {
        res.writeHead(200, { "Content-Type": MIME[path.extname(file)], "Cache-Control": "no-store" });
        return fs.createReadStream(file).pipe(res);
      }
    }

    /* ---------------- 公开配置与健康检查 ---------------- */
    if (req.method === "GET" && pathname === "/api/health") {
      return sendJson(res, 200, { ok: true, serverTime: new Date().toISOString(), lanIps: lanAddresses() });
    }
    if (req.method === "GET" && pathname === "/api/config") {
      return sendJson(res, 200, {
        sessionId: store.session.sessionId,
        classroomName: store.session.classroomName,
        sharecode: store.session.sharecode,
        expiresAt: store.session.expiresAt,
        studentIdPattern: CFG.studentIdPattern,
        latestEventId: store.nextEventId - 1
      });
    }

    /* ---------------- 教师身份校验（仅返回令牌，不泄露口令） ---------------- */
    if (req.method === "POST" && pathname === "/api/auth/teacher") {
      const body = await readBody(req);
      if (!auth.verifyTeacherCode(store.session, body.teacherCode || "")) {
        store.appendAudit("teacher_auth_fail", "unknown", {});
        return sendJson(res, 401, { error: "教师课堂码错误或已失效" });
      }
      // 会话到期后凭正确教师码自动续期：保留场次、名单、题目与入课堂码，仅轮换教师令牌
      if (Date.now() >= Date.parse(store.session.expiresAt)) {
        auth.renewSession(store.session, store.options.ttlHours || 4);
        store.saveSession();
        store.appendAudit("teacher_session_renewed", "teacher", { expiresAt: store.session.expiresAt });
      }
      store.appendAudit("teacher_auth_ok", "teacher", {});
      return sendJson(res, 200, {
        token: store.session.teacherToken,
        expiresAt: store.session.expiresAt,
        scope: "teacher"
      });
    }

    /* ---------------- 学生加入课堂 ---------------- */
    if (req.method === "POST" && pathname === "/api/join") {
      const body = await readBody(req);
      const studentId = String(body.studentId || "").trim();
      const name = String(body.name || "").trim();
      if (!new RegExp(CFG.studentIdPattern).test(studentId)) {
        return sendJson(res, 400, { error: "学号须为 8–12 位数字" });
      }
      if (!name || name.length > 30) return sendJson(res, 400, { error: "姓名须为 1–30 个字符" });
      if (!auth.verifySharecode(store.session, body.sharecode || "")) {
        return sendJson(res, 403, { error: "课堂码（sharecode）不正确" });
      }
      const token = auth.issueStudentToken(store.session, studentId);
      const existing = store.state.students[studentId];
      if (!existing) {
        store.state.students[studentId] = { name, joinedAt: new Date().toISOString() };
        store.save();
      }
      const ev = store.appendEvent("student_joined", {
        pseudoId: auth.pseudonymizeStudentId(store.session, studentId), name
      });
      broadcast(ev);
      store.appendAudit("student_join", auth.pseudonymizeStudentId(store.session, studentId), {});
      return sendJson(res, 200, { studentId, name, token, sessionId: store.session.sessionId });
    }

    /* ---------------- SSE 实时推送（含断线补拉与心跳） ---------------- */
    if (req.method === "GET" && pathname === "/api/events") {
      const since = Number(u.searchParams.get("since") || req.headers["last-event-id"] || 0) || 0;
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
        "Access-Control-Allow-Origin": "*"
      });
      res.write(": connected\n\n");
      const history = store.getEventsSince(since);
      history.forEach(ev => {
        res.write("id: " + ev.id + "\nevent: sync\ndata: " + JSON.stringify(ev) + "\n\n");
      });
      const client = { res, since: history.length ? history[history.length - 1].id : since };
      sseClients.add(client);
      const timer = setInterval(() => {
        try { res.write(": ping " + Date.now() + "\n\n"); } catch (_) { /* 由 close 清理 */ }
      }, opts.heartbeatMs || 15000);
      req.on("close", () => { clearInterval(timer); sseClients.delete(client); });
      return;
    }

    /* ---------------- 轮询兜底接口（SSE 不可用时） ---------------- */
    if (req.method === "GET" && pathname === "/api/sync") {
      const since = Number(u.searchParams.get("since") || 0) || 0;
      return sendJson(res, 200, { events: store.getEventsSince(since), latestEventId: store.nextEventId - 1 });
    }

    /* ---------------- 教师端受保护接口统一鉴权 ---------------- */
    var studentOpen = pathname === "/api/state" || pathname === "/api/join" ||
      pathname === "/api/auth/teacher" || pathname === "/api/events" ||
      pathname === "/api/sync" || pathname === "/api/danmaku" || pathname === "/api/answers";
    if (pathname.startsWith("/api/") && !studentOpen && !teacherAuth(req, u)) {
      store.appendAudit("teacher_token_denied", "unknown", { path: pathname });
      return sendJson(res, 401, { error: "教师身份未通过校验" });
    }

    if (req.method === "GET" && pathname === "/api/roster") {
      return sendJson(res, 200, {
        roster: store.state.roster,
        attendance: store.state.attendance,
        students: store.state.students
      });
    }
    if (req.method === "POST" && pathname === "/api/roster") {
      const body = await readBody(req);
      if (!Array.isArray(body.rows) || body.rows.length === 0) return sendJson(res, 400, { error: "名单不能为空" });
      const ev = store.replaceRoster(body.rows);
      broadcast(ev);
      return sendJson(res, 200, { ok: true, count: body.rows.length, eventId: ev.id });
    }
    if (req.method === "PATCH" && pathname === "/api/attendance") {
      const body = await readBody(req);
      const ev = store.setAttendance(body.studentId, body.status, body.note);
      if (!ev) return sendJson(res, 400, { error: "考勤状态非法" });
      broadcast(ev);
      return sendJson(res, 200, { ok: true, eventId: ev.id });
    }

    /* ---------------- 弹幕 ---------------- */
    if (req.method === "POST" && pathname === "/api/danmaku") {
      const body = await readBody(req);
      const studentId = String(body.studentId || "").trim();
      const text = String(body.text || "").trim();
      if (!auth.verifyStudentToken(store.session, studentId, body.token)) {
        return sendJson(res, 401, { error: "请先加入课堂" });
      }
      if (!text || text.length > CFG.danmakuMaxLength) {
        return sendJson(res, 400, { error: "弹幕须为 1–" + CFG.danmakuMaxLength + " 字" });
      }
      const now = Date.now();
      const last = lastDanmakuAt.get(studentId) || 0;
      if (now - last < CFG.danmakuMinIntervalMs) {
        return sendJson(res, 429, { error: "发言过快，请稍候" });
      }
      lastDanmakuAt.set(studentId, now);
      const ev = store.addDanmaku(studentId, text, false);
      broadcast(ev);
      return sendJson(res, 201, { ok: true, danmakuId: store.state.danmaku[store.state.danmaku.length - 1].id, eventId: ev.id });
    }
    if (req.method === "POST" && pathname === "/api/danmaku/hide") {
      const body = await readBody(req);
      const ev = store.hideDanmaku(body.id);
      if (!ev) return sendJson(res, 404, { error: "弹幕不存在" });
      broadcast(ev);
      return sendJson(res, 200, { ok: true, eventId: ev.id });
    }

    /* ---------------- 题目与答卷 ---------------- */
    if (req.method === "POST" && pathname === "/api/questions") {
      const body = await readBody(req);
      if (!body.title || !Array.isArray(body.options) || body.options.length < 2) {
        return sendJson(res, 400, { error: "题目须含题干和至少两个选项" });
      }
      const idx = body.options.findIndex(o => String(o).trim() === String(body.answer || "").trim().toUpperCase()
        || String.fromCharCode(65 + body.options.indexOf(o)) === String(body.answer || "").trim().toUpperCase());
      if (idx < 0) return sendJson(res, 400, { error: "标准答案须为选项字母，如 A / B / C" });
      const ev = store.publishQuestion(body);
      broadcast(ev);
      return sendJson(res, 201, { ok: true, question: ev.question, eventId: ev.id });
    }
    if (req.method === "DELETE" && pathname.startsWith("/api/questions/")) {
      const id = Number(pathname.split("/").pop());
      const ev = store.withdrawQuestion(id);
      if (!ev) return sendJson(res, 404, { error: "题目不存在" });
      broadcast(ev);
      return sendJson(res, 200, { ok: true, eventId: ev.id });
    }
    if (req.method === "POST" && pathname === "/api/answers") {
      const body = await readBody(req);
      const studentId = String(body.studentId || "").trim();
      const questionId = Number(body.questionId);
      const option = String(body.option || "").trim().toUpperCase();
      if (!auth.verifyStudentToken(store.session, studentId, body.token)) {
        return sendJson(res, 401, { error: "请先加入课堂" });
      }
      const q = store.state.questions.find(x => x.id === questionId && !x.withdrawn);
      if (!q) return sendJson(res, 404, { error: "题目不存在或已撤回" });
      if (!/^[A-Z]$/.test(option) || option.charCodeAt(0) - 65 >= q.options.length) {
        return sendJson(res, 400, { error: "选项不在有效范围内" });
      }
      const dup = store.state.answers.find(a => a.questionId === questionId && a.studentId === studentId);
      if (dup) return sendJson(res, 409, { error: "该题已作答，不允许重复提交" });
      const ev = store.addAnswer(questionId, studentId, option);
      broadcast(ev);
      return sendJson(res, 201, { ok: true, answerId: ev.answerId, eventId: ev.id });
    }
    if (req.method === "GET" && pathname === "/api/stats") {
      const stats = store.state.questions.filter(q => !q.withdrawn).map(q => fairness.computeStats(q, store.state.answers));
      return sendJson(res, 200, { stats });
    }
    if (req.method === "GET" && pathname === "/api/completion") {
      // 教师受保护接口：返回每题完成率与学生完成进度，不含个体所选选项
      return sendJson(res, 200, fairness.computeCompletion(
        store.state.questions, store.state.answers, store.state.roster, store.state.students
      ));
    }
    if (req.method === "GET" && pathname === "/api/stats/export.csv") {
      const stats = store.state.questions.map(q => fairness.computeStats(q, store.state.answers));
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="classflow-stats.csv"',
        "Access-Control-Allow-Origin": "*"
      });
      return res.end(fairness.statsToCsv(stats));
    }

    /* ---------------- 公平性：可复现随机点名 ---------------- */
    if (req.method === "POST" && pathname === "/api/rollcall") {
      const body = await readBody(req);
      const pool = (store.state.roster.length ? store.state.roster.map(r => r.studentId) : Object.keys(store.state.students));
      const excludeIds = store.state.rollcalls.slice(-1).reduce((acc, r) => acc.concat(r.picked || []), []);
      const result = fairness.pickRandom(pool, body.count || 1, body.seed || "", excludeIds);
      const recorded = store.recordRollcall(result);
      broadcast(recorded.event);
      return sendJson(res, 200, result);
    }

    /* ---------------- 过程化课堂数据归档入仓 ---------------- */
    if (req.method === "POST" && pathname === "/api/archive") {
      const manifest = store.archive();
      return sendJson(res, 200, { ok: true, manifest });
    }
    if (req.method === "GET" && pathname === "/api/state") {
      // 学生端状态：不返回原始名单与答卷明细，遵循最小必要原则
      return sendJson(res, 200, {
        sessionId: store.session.sessionId,
        danmaku: store.state.danmaku.filter(d => !d.hidden),
        questions: store.state.questions.filter(q => !q.withdrawn),
        latestEventId: store.nextEventId - 1
      });
    }

    return sendJson(res, 404, { error: "接口不存在: " + pathname });
  });

  server.store = store;
  server.sseClients = sseClients;
  return server;
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  const port = args.port || Number(process.env.PORT) || Number(process.env.CF_PORT) || CFG.port;
  const host = args.host || CFG.host;
  const dataDir = args.dataDir || path.resolve(__dirname, CFG.dataDir);
  const server = createServer(Object.assign({}, args, { port, host, dataDir }));
  server.listen(port, host, () => {
    const s = server.store.session;
    console.log("==========================================================");
    console.log(" ClassFlow 局域网教师端服务器已启动（零外部依赖）");
    console.log("  classroom : " + s.classroomName);
    console.log("  sessionId : " + s.sessionId);
    console.log("  dataDir   : " + path.resolve(dataDir));
    console.log("  学生入课堂码 sharecode : " + s.sharecode);
    console.log("  教师端课堂码 teacherCode: " + server.store.teacherCodeDisplay + "（仅教师端本机可见，请勿投影）");
    console.log("  局域网访问地址（学生端同源打开）：");
    lanAddresses().forEach(ip => console.log("    http://" + ip.address + ":" + port));
    console.log("  本机访问：http://127.0.0.1:" + port);
    console.log("  停止服务：Ctrl+C");
    console.log("==========================================================");
  });
}

module.exports = { createServer, lanAddresses, parseArgs };
