/* ===========================================================
   run-tests.js · ClassFlow 局域网版自动化集成测试（零第三方依赖）
   运行：node tests/run-tests.js
   覆盖：安全鉴权、A1 名单校验、A2 增量同步、A3 教师身份、
         A4 统计增强、A5 公平性与入仓、v1.0 兼容静态资源。
   =========================================================== */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const { createServer } = require("../server/server");
const fairness = require("../server/fairness");

const ROOT = path.resolve(__dirname, "..");
const results = [];
let server, base, dataDir, cfg, teacherToken, studentAuth;

function assert(cond, msg) { if (!cond) throw new Error(msg || "断言失败"); }
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, status: "PASS", detail: "" });
    console.log("[PASS] " + name);
  } catch (e) {
    results.push({ name, status: "FAIL", detail: e.message });
    console.log("[FAIL] " + name + " -> " + e.message);
  }
}
async function api(method, p, body, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  const res = await fetch(base + p, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* CSV / HTML */ }
  return { status: res.status, json, text, headers: res.headers };
}

async function main() {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "classflow-test-"));
  const teacherCode = "246810";
  const sharecode = "K7M9P2";
  server = createServer({
    dataDir,
    port: 0,
    host: "127.0.0.1",
    freshSession: true,
    teacherCode,
    sharecode
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  base = "http://127.0.0.1:" + server.address().port;
  console.log("测试服务已启动：" + base + "，数据目录：" + dataDir);

  await check("T01 健康检查与局域网地址输出", async () => {
    const r = await api("GET", "/api/health");
    assert(r.status === 200 && r.json.ok === true, "健康检查失败");
    assert(Array.isArray(r.json.lanIps), "缺少局域网地址列表");
  });

  await check("T02 公开配置不泄露教师码与令牌", async () => {
    const r = await api("GET", "/api/config");
    cfg = r.json;
    assert(r.status === 200 && cfg.sharecode === sharecode, "sharecode 不匹配");
    assert(JSON.stringify(cfg).indexOf(teacherCode) < 0, "配置泄露教师码");
    assert(!cfg.teacherToken, "配置泄露教师令牌");
  });

  await check("T03 A3 教师身份：错误课堂码拒绝、正确码下发令牌", async () => {
    const bad = await api("POST", "/api/auth/teacher", { teacherCode: "000000" });
    assert(bad.status === 401, "错误教师码应返回 401");
    const ok = await api("POST", "/api/auth/teacher", { teacherCode });
    assert(ok.status === 200 && /^[a-f0-9]{64}$/.test(ok.json.token), "未下发有效令牌");
    teacherToken = ok.json.token;
    const saved = fs.readFileSync(path.join(dataDir, "session.json"), "utf8");
    assert(saved.indexOf('"teacherCode":') < 0, "会话文件保存了明文教师码");
    assert(saved.indexOf("teacherCodeHash") > 0, "缺少教师码哈希摘要");
  });

  await check("T04 教师接口鉴权（无令牌拒绝与代理兼容载体）", async () => {
    const r = await api("GET", "/api/roster");
    assert(r.status === 401, "无令牌访问名单应 401");
    const s = await api("GET", "/api/stats");
    assert(s.status === 401, "无令牌访问统计应 401");
    const hdr = await fetch(base + "/api/stats", { headers: { "X-ClassFlow-Token": teacherToken } });
    assert(hdr.status === 200, "备用自定义头鉴权失败");
    const qry = await fetch(base + "/api/stats?teacherToken=" + encodeURIComponent(teacherToken));
    assert(qry.status === 200, "备用查询参数鉴权失败");
    const bad = await fetch(base + "/api/stats", { headers: { "X-ClassFlow-Token": "invalid" } });
    assert(bad.status === 401, "错误令牌应 401");
  });

  await check("T05 A1 名单健壮性：纯函数校验重复/非法学号/专业缺省", async () => {
    const sandbox = {
      document: { readyState: "loading", addEventListener() {}, getElementById() { return null; } },
      console, URLSearchParams, Date, Math, JSON, Promise, setTimeout, clearTimeout,
      sessionStorage: { getItem() { return null; }, setItem() {} }
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(ROOT, "web", "classflow.js"), "utf8"), sandbox);
    const r = sandbox.parseRosterText(
      "学号,姓名,专业,备注\n" +
      "2503408001,张三,信息资源管理,\n" +
      "2503408001,张三重复,档案学,\n" +
      "123,李四,图书馆学,\n" +
      "2503408003,王五,,班长"
    );
    assert(r.valid.length === 2, "有效行数应为 2，实际 " + r.valid.length);
    assert(r.skipped.length === 2, "跳过行数应为 2，实际 " + r.skipped.length);
    assert(r.issues.some(i => i.type === "duplicate" && i.line === 3), "未定位重复学号行号");
    assert(r.issues.some(i => i.type === "invalid" && i.line === 4), "未定位非法学号行号");
    assert(r.valid[1].major === "未填写" && r.valid[1].majorFilled === true, "专业缺省未自动补全并标注");
    // 教师基线选课名单首列为「序号」，CSV 导出后重新导入不得把序号列误当学号
    const r2 = sandbox.parseRosterText(
      "序号,学号,姓名,专业,状态,备注\n" +
      "1,2503408101,张明远,信息资源管理,正常,\n" +
      "2,2503A8103,王书瑶,图书馆学,正常,\n" +
      "3,2503408104,赵知行,,正常,\n" +
      "4,2503408101,周予安,档案学,正常,"
    );
    assert(r2.mapping.studentId === 1 && r2.mapping.name === 2, "带序号列表头映射错误");
    assert(r2.valid.length === 2 && r2.skipped.length === 2, "带序号列有效/跳过行数错误");
    assert(r2.issues.some(i => i.type === "invalid" && i.line === 3), "带序号列非法学号行号错误");
    assert(r2.issues.some(i => i.type === "duplicate" && i.line === 5), "带序号列重复学号行号错误");
    assert(r2.valid[1].major === "未填写", "带序号列专业缺省未补全");
  });

  await check("T06 名单导入服务端持久化与考勤标记", async () => {
    const imp = await api("POST", "/api/roster", {
      rows: [
        { studentId: "2503408001", name: "张三", major: "信息资源管理" },
        { studentId: "2503408002", name: "王五", major: "未填写" }
      ]
    }, teacherToken);
    assert(imp.status === 200 && imp.json.count === 2, "名单导入失败");
    const att = await api("PATCH", "/api/attendance", {
      studentId: "2503408001", status: "迟到", note: "教学楼电梯故障"
    }, teacherToken);
    assert(att.status === 200, "考勤标记失败");
    const roster = await api("GET", "/api/roster", undefined, teacherToken);
    assert(roster.json.attendance["2503408001"].status === "迟到", "考勤未落盘");
  });

  await check("T07 学生加入：学号格式与课堂码校验", async () => {
    const badSid = await api("POST", "/api/join", { studentId: "12", name: "甲", sharecode });
    assert(badSid.status === 400, "非法学号应 400");
    const badCode = await api("POST", "/api/join", { studentId: "2503408001", name: "张三", sharecode: "ZZZZZZ" });
    assert(badCode.status === 403, "错误课堂码应 403");
    const ok = await api("POST", "/api/join", { studentId: "2503408001", name: "张三", sharecode });
    assert(ok.status === 200 && ok.json.token, "学生加入失败");
    studentAuth = ok.json;
  });

  await check("T08 弹幕发送、频率限流与教师隐藏", async () => {
    const s = await api("POST", "/api/danmaku", { studentId: "2503408001", text: "需求追踪矩阵很重要", token: studentAuth.token });
    assert(s.status === 201, "弹幕发送失败");
    const fast = await api("POST", "/api/danmaku", { studentId: "2503408001", text: "连续刷屏", token: studentAuth.token });
    assert(fast.status === 429, "高频弹幕未限流");
    const h = await api("POST", "/api/danmaku/hide", { id: s.json.danmakuId }, teacherToken);
    assert(h.status === 200, "教师隐藏弹幕失败");
    const state = await api("GET", "/api/state");
    assert(state.json.danmaku.every(d => !d.hidden), "隐藏弹幕仍出现在学生端状态");
  });

  await check("T09 题目发布、答卷防重复与 A4 统计增强", async () => {
    const q = await api("POST", "/api/questions", {
      title: "需求分析属于哪个阶段？", options: ["系统规划", "系统分析", "系统设计", "系统实施"],
      answer: "B", points: 2
    }, teacherToken);
    assert(q.status === 201, "发题失败");
    const qid = q.json.question.id;
    const empty = await api("GET", "/api/stats", undefined, teacherToken);
    assert(empty.json.stats[0].empty === true && empty.json.stats[0].accuracy === null, "无作答时应为空状态");
    const a1 = await api("POST", "/api/answers", { questionId: qid, studentId: "2503408001", option: "B", token: studentAuth.token });
    assert(a1.status === 201, "首次作答失败");
    const a2 = await api("POST", "/api/answers", { questionId: qid, studentId: "2503408001", option: "A", token: studentAuth.token });
    assert(a2.status === 409, "重复作答未拦截");
    const st = await api("GET", "/api/stats", undefined, teacherToken);
    const s = st.json.stats[0];
    assert(s.totalAnswers === 1 && s.duplicateBlocked === 0 && s.accuracy === 100 && s.avgScore === 2,
      "统计口径错误：" + JSON.stringify(s));
    assert(s.distribution.length === 4 && s.distribution[1].ratio === 100, "选项占比错误");
    const csv = await api("GET", "/api/stats/export.csv", undefined, teacherToken);
    assert(csv.status === 200 && csv.text.indexOf("正确率(%)") > 0, "CSV 导出失败");
  });

  await check("T10 A5 可复现随机点名与公平性判定依据", async () => {
    const pool = ["2503408001", "2503408002", "2503408003"];
    const r1 = fairness.pickRandom(pool, 2, "2026-12-01-第3节", []);
    const r2 = fairness.pickRandom(pool, 2, "2026-12-01-第3节", []);
    assert(JSON.stringify(r1.picked) === JSON.stringify(r2.picked), "同种子结果不可复现");
    assert(r1.digest === r2.digest && r1.seed === r2.seed, "点名摘要不一致");
    const apiR = await api("POST", "/api/rollcall", { count: 1, seed: "现场演示种子" }, teacherToken);
    assert(apiR.status === 200 && apiR.json.digest, "随机点名接口失败");
  });

  await check("T11 A2 增量事件同步与去重（/api/sync?since）", async () => {
    const all = await api("GET", "/api/sync?since=0");
    assert(all.status === 200 && all.json.events.length > 0, "事件流为空");
    const maxId = all.json.latestEventId;
    const inc = await api("GET", "/api/sync?since=" + maxId);
    assert(inc.json.events.length === 0, "增量接口返回了已见事件");
    assert(all.json.events.every((e, i, arr) => i === 0 || e.id > arr[i - 1].id), "事件 id 非单调递增");
  });

  await check("T12 SSE 实时推送首帧", async () => {
    const controller = new AbortController();
    const res = await fetch(base + "/api/events?since=0", { signal: controller.signal });
    assert(res.status === 200 && res.headers.get("content-type").indexOf("text/event-stream") >= 0, "SSE 响应头错误");
    const reader = res.body.getReader();
    const { value } = await reader.read();
    const chunk = new TextDecoder().decode(value);
    assert(chunk.indexOf("event: sync") >= 0 || chunk.indexOf("connected") >= 0, "SSE 首帧格式错误");
    controller.abort();
  });

  await check("T13 过程化课堂数据归档入仓与脱敏字段", async () => {
    const r = await api("POST", "/api/archive", {}, teacherToken);
    assert(r.status === 200, "归档失败");
    const m = r.json.manifest;
    const dir = path.join(dataDir, "archives", m.sessionId);
    m.files.forEach(f => assert(fs.existsSync(path.join(dir, f)), "缺少归档文件 " + f));
    const answersCsv = fs.readFileSync(path.join(dir, "answers.csv"), "utf8");
    assert(answersCsv.indexOf("脱敏编号") > 0 && answersCsv.indexOf("2503408001") < 0, "答卷归档未脱敏");
    const rosterCsv = fs.readFileSync(path.join(dir, "roster.csv"), "utf8");
    assert(rosterCsv.indexOf("迟到") > 0, "考勤未进入归档");
    const audit = fs.readFileSync(path.join(dir, "audit.jsonl"), "utf8");
    assert(audit.indexOf("teacher_auth_ok") > 0 && audit.indexOf("answer_submit") > 0, "审计日志不完整");
  });

  await check("T14 教师基线网页托管、原位增量与兼容资源", async () => {
    const home = await api("GET", "/");
    assert(home.status === 200 && home.text.indexOf("数字教材") > 0 && home.text.indexOf("index.html") > 0, "教师基线门户不可用");
    const chapter = await api("GET", "/html教材/ch01.html");
    assert(chapter.status === 200 && chapter.text.indexOf("../app.js") > 0, "教师教材页不可用");
    const app = await api("GET", "/app.js");
    assert(app.status === 200 && app.text.indexOf("isad_dt_ch") > 0 && app.text.indexOf("/classflow-cloud.js") > 0 && app.text.indexOf("/classflow-embed.js") > 0, "app.js 增量注入缺失或破坏原进度契约");
    const fab = await api("GET", "/classflow-embed.js");
    assert(fab.status === 200 && fab.text.indexOf('cf-badge">CF') > 0 && fab.text.indexOf('cf-label">ClassFlow') > 0 &&
      ["名单", "互动", "弹幕", "练习", "云上传"].every(function (k) { return fab.text.indexOf(k) > 0; }) &&
      ["roster", "interact", "danmaku", "practice", "upload"].every(function (k) { return fab.text.indexOf('modal: "' + k + '"') > 0; }) &&
      ["导入选课名单", "课堂互动 · 教师端", "课堂弹幕", "练习入口", "上传到线上仓库"].every(function (k) { return fab.text.indexOf(k) > 0; }) &&
      fab.text.indexOf("cf-dm-screen") > 0 && fab.text.indexOf("cf-fly") > 0 && fab.text.indexOf("flyDanmaku") > 0,
      "教师原版 ClassFlow 悬浮条、五个独立弹窗或实时飘屏弹幕层缺失");
    const consolePage = await api("GET", "/classflow");
    assert(consolePage.status === 200 && consolePage.text.indexOf("classflow.js") > 0, "教师端控制台不可用");
    const cloud = await api("GET", "/classflow-cloud.js");
    assert(cloud.status === 200 && cloud.text.indexOf("sendDanmaku") > 0, "兼容层不可访问");
    const embed = await api("GET", "/embed");
    assert(embed.status === 200 && embed.text.indexOf("classflow-embed.js") > 0, "教材嵌入页不可用");
    const xlsx = await api("GET", "/xlsx-lite.js");
    assert(xlsx.status === 200, "本地 XLSX 解析库不可访问");
    const css = await api("GET", "/style.css");
    assert(css.status === 200, "教师基线样式不可用");
    const cfCss = await api("GET", "/classflow-style.css");
    assert(cfCss.status === 200, "教师端控制台样式不可用");
  });

  await check("T15 公平与隐私：事件流不泄露标准答案与明文学号", async () => {
    const ev = await api("GET", "/api/sync?since=0");
    const raw = ev.text;
    assert(raw.indexOf('"answer":"B"') < 0, "事件流泄露了标准答案");
    assert(raw.indexOf("2503408001") < 0, "事件流泄露了明文学号");
    assert(raw.indexOf("stu_") > 0, "事件流缺少脱敏编号 pseudoId");
    const st = await api("GET", "/api/state");
    assert(st.text.indexOf("2503408001") < 0, "学生端状态接口泄露了名单学号");
  });

  await check("T16 教师重启后一次性教师码轮换且旧令牌失效", async () => {
    await new Promise(r => server.close(r));
    server = createServer({ dataDir, port: 0, host: "127.0.0.1", freshSession: false });
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    base = "http://127.0.0.1:" + server.address().port;
    const oldCode = await api("POST", "/api/auth/teacher", { teacherCode });
    assert(oldCode.status === 401, "旧教师码应失效");
    const oldToken = await api("GET", "/api/roster", undefined, teacherToken);
    assert(oldToken.status === 401, "旧令牌应失效");
    const newCode = await api("POST", "/api/auth/teacher", { teacherCode: server.store.teacherCodeDisplay });
    assert(newCode.status === 200, "轮换后新教师码应可用");
    assert(newCode.json.token !== teacherToken, "令牌未轮换");
  });

  await check("T17 部署显式教师码在会话复用后仍有效（BUG-07）", async () => {
    const d2 = fs.mkdtempSync(path.join(os.tmpdir(), "classflow-code-"));
    const s1 = createServer({ dataDir: d2, port: 0, host: "127.0.0.1", freshSession: true, teacherCode: "619482" });
    await new Promise(r => s1.listen(0, "127.0.0.1", r));
    const b1 = "http://127.0.0.1:" + s1.address().port;
    const ok1 = await fetch(b1 + "/api/auth/teacher", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ teacherCode: "619482" })
    });
    assert(ok1.status === 200, "首次启动指定教师码应有效");
    await new Promise(r => s1.close(r));

    const s2 = createServer({ dataDir: d2, port: 0, host: "127.0.0.1", teacherCode: "619482" });
    await new Promise(r => s2.listen(0, "127.0.0.1", r));
    const b2 = "http://127.0.0.1:" + s2.address().port;
    const ok2 = await fetch(b2 + "/api/auth/teacher", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ teacherCode: "619482" })
    });
    assert(ok2.status === 200, "复用 session 后指定教师码应继续有效");
    const token = (await ok2.json()).token;
    const pub = await fetch(b2 + "/api/questions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ClassFlow-Token": token },
      body: JSON.stringify({ title: "复用会话发题", options: ["A", "B"], answer: "A", points: 1 })
    });
    assert(pub.status === 201, "复用会话后发题应成功");
    assert(!fs.readFileSync(path.join(d2, "session.json"), "utf8").includes("619482"), "明文教师码不得落盘");
    await new Promise(r => s2.close(r));
    fs.rmSync(d2, { recursive: true, force: true });
  });

  await check("T18 身份全板块统一与互动教师/学生分界面", async () => {
    const cloud = await api("GET", "/classflow-cloud.js");
    const embed = await api("GET", "/classflow-embed.js");
    assert(cloud.text.indexOf("getRole: getRole") > 0 && cloud.text.indexOf("onAuthChange: onAuthChange") > 0,
      "兼容层缺少统一身份接口");

    const listeners = {}, store = {};
    const sandbox = {
      console, URLSearchParams, Date, Math, JSON, Promise, setTimeout, clearTimeout,
      sessionStorage: {
        getItem(k) { return store[k] == null ? null : store[k]; },
        setItem(k, v) { store[k] = String(v); },
        removeItem(k) { delete store[k]; }
      },
      addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
      removeEventListener(t, fn) { listeners[t] = (listeners[t] || []).filter(f => f !== fn); },
      dispatchEvent(ev) { (listeners[ev.type] || []).forEach(fn => fn(ev)); return true; }
    };
    sandbox.CustomEvent = function (type, opt) { this.type = type; this.detail = opt && opt.detail; };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(cloud.text, sandbox);
    const cl = sandbox.ClassFlowCloud;
    const changes = [];
    cl.onAuthChange(e => changes.push(e.detail.role));
    assert(cl.getRole() === "guest", "未登录身份应为访客");
    cl.setStudentAuth({ studentId: "2503408001", name: "张三", token: "stu_tok" });
    assert(cl.getRole() === "student" && cl.getToken() === "", "学生身份应互斥清除教师令牌");
    cl.setToken("teacher_tok");
    assert(cl.getRole() === "teacher" && Object.keys(cl.getStudentAuth()).length === 0, "教师身份应互斥清除学生身份");
    cl.logout();
    assert(cl.getRole() === "guest", "退出后应回到访客");
    assert(changes.join(",") === "student,teacher,guest", "身份变更广播异常：" + changes.join(","));

    function bodyOf(src, name) {
      const i = src.indexOf("function " + name + "(");
      assert(i > 0, "嵌入脚本缺少函数 " + name);
      const j = src.indexOf("\n  }\n", i);
      return src.slice(i, j > 0 ? j : src.length);
    }
    const src = embed.text;
    const open = bodyOf(src, "openModal");
    const title = bodyOf(src, "modalTitle");
    const teach = bodyOf(src, "renderInteractTeacherBody");
    const stud = bodyOf(src, "renderInteractStudentBody");
    const sync = bodyOf(src, "ensureSync");
    assert(open.indexOf("identityBarHtml()") > 0 && open.indexOf("bindIdentityBar()") > 0,
      "五个弹窗未共用统一身份条");
    assert(title.indexOf('"课堂互动 · 教师端"') > 0 && title.indexOf('"课堂互动 · 学生端"') > 0,
      "互动弹窗标题未按身份区分");
    assert(teach.indexOf("cf-i-publish") > 0 && teach.indexOf("cf-i-stats") > 0 && teach.indexOf("data-hide") > 0 &&
      teach.indexOf("cf-s-questions") < 0 && teach.indexOf("cf-student-join") < 0,
      "教师端互动界面混入学生作答或缺少教师控制");
    assert(stud.indexOf("cf-s-questions") > 0 && stud.indexOf("cf-s-quick-dm") > 0 &&
      stud.indexOf("cf-i-publish") < 0 && stud.indexOf("cf-i-stats") < 0 && stud.indexOf("data-hide") < 0,
      "学生端互动界面混入教师发题/统计/管理");
    assert(sync.indexOf("onAuthChange") > 0 && sync.indexOf("openModal(CFG.active)") > 0,
      "身份变更未跨板块刷新");
  });

  await check("T19 新习题提醒契约与教师端完成情况图表数据", async () => {
    const cloud = await api("GET", "/classflow-cloud.js");
    const embed = await api("GET", "/classflow-embed.js");
    assert(cloud.text.indexOf("fetchCompletion") > 0, "兼容层缺少 fetchCompletion");
    ["有新的习题要完成", "cf-newq-layer", "notifyNewQuestion", "question_published",
      "cf-i-completion", "loadCompletion", "cf-kpis", "cf-chart-bar"].forEach(function (k) {
      assert(embed.text.indexOf(k) > 0, "嵌入脚本缺少新习题提醒或完成情况图表标识：" + k);
    });
    assert(embed.text.indexOf("s.distribution") > 0 && embed.text.indexOf("s.accuracy") > 0,
      "统计字段仍与 computeStats 返回结构不匹配");

    const noAuth = await api("GET", "/api/completion");
    assert(noAuth.status === 401, "完成情况接口应受教师鉴权保护");
    const login = await api("POST", "/api/auth/teacher", { teacherCode: server.store.teacherCodeDisplay });
    assert(login.status === 200, "重新登录教师身份失败");
    const tok = login.json.token;
    const before = (await api("GET", "/api/completion", undefined, tok)).json;
    const join = await api("POST", "/api/join", { studentId: "2503408001", name: "张三", sharecode });
    assert(join.status === 200, "学生加入失败");
    const pub = await api("POST", "/api/questions", {
      title: "完成情况测试题", options: ["甲", "乙"], answer: "A", points: 2
    }, tok);
    assert(pub.status === 201, "发布题目失败");
    const qid = pub.json.question.id;
    const ans = await api("POST", "/api/answers", {
      questionId: qid, studentId: "2503408001", option: "A", token: join.json.token
    });
    assert(ans.status === 201, "提交答案失败");
    const comp = await api("GET", "/api/completion", undefined, tok);
    assert(comp.status === 200, "完成情况接口读取失败");
    const d = comp.json;
    assert(d.questionCount === before.questionCount + 1 && d.totalCompleted === before.totalCompleted + 1 &&
      d.baseCount >= 1 && d.overallRate > 0, "完成情况汇总数据不正确：" + JSON.stringify(d));
    const myQ = d.questions.filter(q => q.questionId === qid)[0];
    assert(myQ && myQ.completed === 1 && myQ.accuracy === 100, "每题完成率/正确率不正确");
    assert(d.students.some(s => s.studentId === "2503408001" && s.completed >= 1 && s.doneIds.indexOf(qid) >= 0),
      "学生完成明细缺少完成题号");
    assert(JSON.stringify(d.students).indexOf('"option"') < 0, "完成情况接口泄露了个体的选项明细");
    const wd = await api("DELETE", "/api/questions/" + qid, undefined, tok);
    assert(wd.status === 200, "撤回题目失败");
    const after = await api("GET", "/api/completion", undefined, tok);
    assert(after.json.questionCount === before.questionCount &&
      !after.json.questions.some(q => q.questionId === qid), "撤回题目仍计入完成情况");
  });

  await check("T20 会话到期后凭教师码自动续期与前端失效身份清理", async () => {
    const cloud = await api("GET", "/classflow-cloud.js");
    assert(cloud.text.indexOf("教师身份已过期或未验证") > 0, "前端缺少教师身份失效提示");
    assert(cloud.text.indexOf("logout();") > 0, "401 时未清理失效教师身份");

    const currentCode = server.store.teacherCodeDisplay;
    const login = await api("POST", "/api/auth/teacher", { teacherCode: currentCode });
    assert(login.status === 200, "续期前登录失败");
    const validToken = login.json.token;
    const before = await api("GET", "/api/stats", undefined, validToken);
    assert(before.status === 200, "续期前统计接口应可用");
    server.store.session.expiresAt = new Date(Date.now() - 1000).toISOString();
    server.store.saveSession();
    const denied = await api("GET", "/api/stats", undefined, validToken);
    assert(denied.status === 401 && denied.json.error === "教师身份未通过校验", "到期后旧令牌应被拒绝");
    const deniedComp = await api("GET", "/api/completion", undefined, validToken);
    assert(deniedComp.status === 401, "到期后完成情况接口应拒绝");
    const bad = await api("POST", "/api/auth/teacher", { teacherCode: "000000" });
    assert(bad.status === 401, "错误教师码不应触发续期");
    const relogin = await api("POST", "/api/auth/teacher", { teacherCode: currentCode });
    assert(relogin.status === 200, "凭正确教师码续期失败");
    assert(Date.parse(relogin.json.expiresAt) > Date.now(), "续期后有效期未延长");
    assert(relogin.json.token !== validToken, "续期未轮换旧令牌");
    assert((await api("GET", "/api/stats", undefined, relogin.json.token)).status === 200, "续期后统计仍失败");
    assert((await api("GET", "/api/completion", undefined, relogin.json.token)).status === 200, "续期后完成情况仍失败");
    assert(server.store.session.sharecode === sharecode, "续期改变了学生入课堂码");
    const join = await api("POST", "/api/join", { studentId: "2503408002", name: "续期测试", sharecode });
    assert(join.status === 200, "续期后学生加入失败");
    teacherToken = relogin.json.token;
  });

  const passed = results.filter(r => r.status === "PASS").length;
  const failed = results.length - passed;
  const report = [
    "ClassFlow 局域网版自动化测试执行记录",
    "执行时间：" + new Date().toISOString(),
    "命令：node tests/run-tests.js",
    "环境：Node " + process.version + "；临时数据目录 " + dataDir,
    "结果：" + passed + " PASS / " + failed + " FAIL（共 " + results.length + " 条）",
    "------------------------------------------------------------"
  ].concat(results.map(r => "[" + r.status + "] " + r.name + (r.detail ? " -> " + r.detail : ""))).join("\n") + "\n";

  fs.writeFileSync(path.join(__dirname, "test-report.txt"), report, "utf8");
  console.log("\n" + report);
  await new Promise(r => server.close(r));
  fs.rmSync(dataDir, { recursive: true, force: true });
  if (failed) process.exitCode = 1;
}

main().catch(e => { console.error(e); process.exit(1); });
