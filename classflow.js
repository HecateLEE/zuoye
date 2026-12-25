/* ===========================================================
   classflow.js · ClassFlow 局域网优化版主逻辑
   保留 v1.0 函数名与五类能力：名单导入、考勤标记、数据上传（改为入仓）、
   弹幕互动、练习入口；并新增教师身份改进(A3)、统计增强(A4)、
   名单健壮性(A1)、实时同步可靠性(A2，见 classflow-cloud.js)与公平考核(A5)。
   =========================================================== */
(function (global) {
  "use strict";

  var C = global.ClassFlowCloud;
  var XLSX = global.XlsxLite;
  var cfg = null;
  var studentAuth = null;
  var previewRows = [];
  var rosterRows = [];
  var attendanceMap = {};
  var danmakuItems = [];
  var danmakuVisible = true;
  var answeredSet = {};
  var lastStats = [];

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function note(msg, kind) {
    var el = $("global-notice");
    if (!el) return;
    el.textContent = msg || "";
    el.className = "notice " + (kind || "info");
    el.setAttribute("role", "status");
  }
  function setSyncStatus(status, detail) {
    var el = $("sync-status");
    var d = $("sync-detail");
    var map = {
      connected: ["实时同步", "ok"], connecting: ["连接中", "info"],
      reconnecting: ["重连中", "warn"], degraded: ["已降级", "err"], stopped: ["已停止", "muted"]
    };
    var item = map[status] || ["未知", "muted"];
    if (el) { el.textContent = item[0]; el.className = "badge " + item[1]; }
    if (d) d.textContent = detail || "";
  }
  function isTeacher() { return !!C.getToken(); }

  /* ================= 1. A1 名单导入健壮性 ================= */
  var HEADER_HINTS = {
    studentId: /学号|编号|student.?id|sid/i,
    name: /姓名|名字|name/i,
    major: /专业|院系|major|dept/i,
    note: /备注|说明|note|remark/i
  };
  // 教师基线选课名单首列为「序号」，属于行号而非业务字段，须在表头识别与列映射中排除
  var IGNORE_HEADER = /^序号$|^no\.?$|^#$|^index$/i;

  function guessMapping(headers) {
    var m = { studentId: -1, name: -1, major: -1, note: -1 };
    (headers || []).forEach(function (h, i) {
      var text = String(h || "").trim();
      if (IGNORE_HEADER.test(text)) return;
      Object.keys(HEADER_HINTS).forEach(function (key) {
        if (m[key] < 0 && HEADER_HINTS[key].test(text)) m[key] = i;
      });
    });
    if (m.studentId < 0) m.studentId = 0;
    if (m.name < 0) m.name = 1;
    if (m.major < 0) m.major = 2;
    return m;
  }

  function detectDelimiter(line) {
    if (line.indexOf("\t") >= 0) return "\t";
    if (line.indexOf(",") >= 0) return ",";
    if (line.indexOf("，") >= 0) return "，";
    if (line.indexOf(";") >= 0) return ";";
    return null;
  }

  function splitCsvLine(line, sep) {
    var out = [], cur = "", quoted = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') { cur += '"'; i++; }
        else quoted = !quoted;
      } else if (ch === sep && !quoted) { out.push(cur); cur = ""; }
      else cur += ch;
    }
    out.push(cur);
    return out.map(function (x) { return x.trim(); });
  }

  /**
   * A1 核心：解析粘贴 / CSV / JSON 名单并做数据质量校验
   * 规则：学号 8–12 位数字；重复学号跳过并标记行号；专业为空自动补「未填写」并标注。
   * @returns {{valid:Array, skipped:Array, issues:Array, mapping:Object}}
   */
  function parseRosterText(text) {
    var raw = String(text || "").replace(/^\uFEFF/, "").trim();
    var valid = [], skipped = [], issues = [], mapping = null;
    if (!raw) return { valid: valid, skipped: skipped, issues: issues, mapping: mapping };

    // JSON 形式（兼容 选课名单.json 与数组形式）
    if (raw[0] === "[" || raw[0] === "{") {
      var obj;
      try { obj = JSON.parse(raw); } catch (e) {
        issues.push({ line: 1, reason: "JSON 语法错误：" + e.message, type: "format" });
        return { valid: valid, skipped: skipped, issues: issues, mapping: mapping };
      }
      var list = Array.isArray(obj) ? obj : (obj.学生 || obj.students || obj.rows || []);
      mapping = { studentId: "学号", name: "姓名", major: "专业", note: "备注" };
      list.forEach(function (r, idx) {
        validateRow(r[mapping.studentId], r[mapping.name], r[mapping.major], r[mapping.note], idx + 1);
      });
      return { valid: valid, skipped: skipped, issues: issues, mapping: mapping };
    }

    var lines = raw.split(/\r?\n/).filter(function (l) { return l.trim(); });
    var sep = detectDelimiter(lines[0] || "");
    var first = sep ? splitCsvLine(lines[0], sep) : [lines[0]];
    var headerHits = 0;
    (first || []).forEach(function (h) {
      var text = String(h || "").trim();
      if (!IGNORE_HEADER.test(text) && Object.keys(HEADER_HINTS).some(function (k) {
        return HEADER_HINTS[k].test(text);
      })) headerHits++;
    });
    var hasHeader = headerHits >= 2 || HEADER_HINTS.studentId.test(first[0] || "") || HEADER_HINTS.name.test(first[1] || "");
    mapping = guessMapping(hasHeader ? first : ["学号", "姓名", "专业", "备注"]);
    var start = hasHeader ? 1 : 0;
    for (var i = start; i < lines.length; i++) {
      var cells = sep ? splitCsvLine(lines[i], sep) : lines[i].split(/\s+/);
      validateRow(cells[mapping.studentId], cells[mapping.name], cells[mapping.major], cells[mapping.note], i + 1);
    }
    return { valid: valid, skipped: skipped, issues: issues, mapping: mapping };

    function validateRow(sid, name, major, note, lineNo) {
      sid = String(sid == null ? "" : sid).trim();
      name = String(name == null ? "" : name).trim();
      major = String(major == null ? "" : major).trim();
      note = String(note == null ? "" : note).trim();
      if (!/^[0-9]{8,12}$/.test(sid)) {
        var reason = "学号格式非法（须为 8–12 位数字）";
        skipped.push({ line: lineNo, studentId: sid, reason: reason, type: "invalid" });
        issues.push({ line: lineNo, reason: reason, type: "invalid" });
        return;
      }
      if (!name) {
        var r2 = "姓名为空";
        skipped.push({ line: lineNo, studentId: sid, reason: r2, type: "invalid" });
        issues.push({ line: lineNo, reason: r2, type: "invalid" });
        return;
      }
      var exists = valid.some(function (r) { return r.studentId === sid; });
      if (exists) {
        var r3 = "重复学号（与前面行冲突）";
        skipped.push({ line: lineNo, studentId: sid, reason: r3, type: "duplicate" });
        issues.push({ line: lineNo, reason: r3, type: "duplicate" });
        return;
      }
      var majorFilled = !major;
      valid.push({
        studentId: sid, name: name, major: major || "未填写", note: note,
        line: lineNo, majorFilled: majorFilled
      });
    }
  }

  function renderPreview(result) {
    previewRows = result.valid || [];
    var issues = result.issues || [];
    var wrap = $("preview-wrap");
    var sum = $("import-summary");
    if (wrap) {
      if (!previewRows.length && !issues.length) {
        wrap.innerHTML = '<p class="muted">暂无可预览数据。</p>';
      } else {
        var h = '<div class="table-scroll"><table class="grid"><thead><tr>' +
          '<th>行号</th><th>学号</th><th>姓名</th><th>专业</th><th>备注</th><th>校验</th></tr></thead><tbody>';
        previewRows.forEach(function (r) {
          h += "<tr><td>" + r.line + "</td><td>" + esc(r.studentId) + "</td><td>" + esc(r.name) + "</td><td>" +
            (r.majorFilled ? '<span class="tag warn" title="原专业字段为空，已自动补全">未填写（自动补全）</span>' : esc(r.major)) +
            "</td><td>" + esc(r.note) + '</td><td><span class="tag ok">通过</span></td></tr>';
        });
        issues.forEach(function (it) {
          h += '<tr class="row-err"><td>' + it.line + "</td><td colspan=\"4\">" +
            '<span class="tag err">' + (it.type === "duplicate" ? "重复学号" : (it.type === "invalid" ? "非法数据" : "格式错误")) +
            "</span> " + esc(it.reason) + "</td><td>已跳过</td></tr>";
        });
        wrap.innerHTML = h + "</tbody></table></div>";
      }
    }
    if (sum) {
      sum.textContent = "成功 " + previewRows.length + " 行 / 跳过 " + (result.skipped || issues).length + " 行" +
        "；非法学号 " + issues.filter(function (x) { return x.type === "invalid"; }).length +
        "，重复学号 " + issues.filter(function (x) { return x.type === "duplicate"; }).length +
        "，专业自动补全 " + previewRows.filter(function (x) { return x.majorFilled; }).length;
    }
  }

  async function loadRosterFile(file) {
    if (!file) return;
    var name = file.name.toLowerCase();
    try {
      if (name.endsWith(".xlsx")) {
        var rows = await XLSX.parse(await file.arrayBuffer());
        $("roster-textarea").value = rows.map(function (r) { return r.join(","); }).join("\n");
        note("已用内置本地解析器读取 XLSX 首个工作表，请点击「解析并预览」。", "ok");
      } else if (name.endsWith(".xls")) {
        note("老版 .xls 二进制格式不在本地内置解析范围，请在 Excel 中另存为 UTF-8 CSV 后导入。", "warn");
      } else {
        $("roster-textarea").value = await file.text();
        note("文件已载入，请点击「解析并预览」。", "ok");
      }
    } catch (e) {
      note("文件读取失败：" + e.message + "（建议另存为 UTF-8 CSV 导入）", "err");
    }
  }

  async function confirmImport() {
    if (!isTeacher()) { note("请先在教师身份区校验教师课堂码。", "warn"); return; }
    if (!previewRows.length) { note("没有可导入的有效行。", "warn"); return; }
    try {
      var res = await C.syncRoster(previewRows.map(function (r) {
        return { studentId: r.studentId, name: r.name, major: r.major, note: r.note };
      }));
      note("名单已写入教师端数据仓，共 " + res.count + " 行。", "ok");
      await openRoster();
    } catch (e) { note("导入失败：" + e.message, "err"); }
  }

  /* ================= 2. 考勤与名单展示 ================= */
  async function openRoster() {
    try {
      var data = await C.fetchRoster();
      rosterRows = data.roster || [];
      attendanceMap = data.attendance || {};
      var el = $("roster-table");
      if (el) el.innerHTML = rowsHtml();
      bindAttendanceEvents();
    } catch (e) {
      note("加载名单失败：" + e.message, "err");
    }
  }

  function rowsHtml() {
    if (!rosterRows.length) return '<p class="muted">尚未导入名单。</p>';
    var statuses = ["未标记", "正常", "请假", "缺勤", "迟到", "早退", "其他"];
    var h = '<div class="table-scroll"><table class="grid"><thead><tr>' +
      '<th>序号</th><th>学号</th><th>姓名</th><th>专业</th><th>考勤状态</th><th>备注</th><th>操作</th></tr></thead><tbody>';
    rosterRows.forEach(function (r) {
      var att = attendanceMap[r.studentId] || { status: "未标记", note: "" };
      h += "<tr data-sid='" + esc(r.studentId) + "'><td>" + r.seq + "</td><td>" + esc(r.studentId) +
        "</td><td>" + esc(r.name) + "</td><td>" + esc(r.major) + "</td><td>" +
        '<select class="att-status" aria-label="考勤状态">' + statuses.map(function (s) {
          return '<option value="' + s + '"' + (att.status === s ? " selected" : "") + ">" + s + "</option>";
        }).join("") + "</select></td><td>" +
        '<input class="att-note" type="text" maxlength="200" value="' + esc(att.note) + '" aria-label="考勤备注"></td><td>' +
        '<button type="button" class="btn small att-save">保存</button></td></tr>';
    });
    return h + "</tbody></table></div>";
  }

  function bindAttendanceEvents() {
    var table = $("roster-table");
    if (!table) return;
    Array.from(table.querySelectorAll(".att-save")).forEach(function (btn) {
      btn.addEventListener("click", async function () {
        var tr = btn.closest("tr");
        var sid = tr.getAttribute("data-sid");
        var status = tr.querySelector(".att-status").value;
        var noteTxt = tr.querySelector(".att-note").value;
        try {
          await C.markAttendance(sid, status, noteTxt);
          note("已保存 " + sid + " 的考勤状态：" + status, "ok");
        } catch (e) { note("保存考勤失败：" + e.message, "err"); }
      });
    });
  }

  /* ================= 3. 数据导出与入仓（替代手工 PAT 上传） ================= */
  function downloadJson() {
    var payload = {
      课程: (cfg && cfg.classroomName) || "信息系统分析与设计",
      更新时间: new Date().toISOString(),
      字段说明: ["序号", "学号", "姓名", "专业", "状态", "备注"],
      说明: "由 ClassFlow 局域网优化版导出；结构兼容 v1.0 选课名单.json。",
      学生: rosterRows.map(function (r) {
        var a = attendanceMap[r.studentId] || { status: "未标记", note: "" };
        return { 序号: r.seq, 学号: r.studentId, 姓名: r.name, 专业: r.major, 状态: a.status, 备注: a.note };
      })
    };
    saveTextAs("选课名单.json", JSON.stringify(payload, null, 2) + "\n", "application/json");
    note("已导出名单 JSON（兼容 v1.0 格式）。", "ok");
    return payload;
  }

  function saveTextAs(filename, content, mime) {
    var blob = new Blob([content], { type: (mime || "text/plain") + ";charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // 兼容 v1.0 函数名：原为 GitHub Contents API 手工 PAT 上传，现改为教师端服务器入仓归档
  async function getOnlineSha() {
    return (cfg && cfg.sessionId) ? cfg.sessionId : "";
  }
  async function putOnline() { return performUpload(); }
  async function performUpload() {
    if (!isTeacher()) { note("请先校验教师身份。", "warn"); return; }
    try {
      var res = await C.archive();
      var m = res.manifest;
      note("过程化课堂数据已归档到教师端仓库目录 data/archives/" + m.sessionId +
        "（名单/考勤/弹幕/题目/答卷/统计/审计，共 " + Object.values(m.counts).join("/") + " 条）。" +
        "无需 PAT：教师本地 git add 脱敏文件后提交即可。", "ok");
      var el = $("archive-result");
      if (el) el.textContent = m.files.join("  ·  ") + "\n隐私口径：" + m.privacy;
      return m;
    } catch (e) { note("归档失败：" + e.message, "err"); }
  }

  /* ================= 4. 教师身份改进（A3） ================= */
  async function checkTeacherCode() {
    var code = ($("input-teacher-code") && $("input-teacher-code").value || "").trim();
    if (!/^\d{6}$/.test(code)) { note("教师课堂码须为 6 位数字（见教师端命令行输出）。", "warn"); return false; }
    try {
      var res = await C.teacherLogin(code);
      await enterLive();
      note("教师身份校验通过，令牌有效期至 " + new Date(res.expiresAt).toLocaleTimeString() + "。", "ok");
      return true;
    } catch (e) {
      note("教师身份校验失败：" + e.message, "err");
      return false;
    }
  }

  async function enterLive() {
    var panel = $("teacher-panel");
    if (panel) panel.hidden = false;
    var noteEl = $("security-note");
    if (noteEl) {
      noteEl.innerHTML = "<strong>安全边界：</strong>前端源码不含明文口令；教师码仅生成于教师端本机控制台，" +
        "服务端只保存「盐 + SHA-256」摘要并使用恒定时间比较；校验通过后下发 4 小时短期令牌，不输出到控制台。" +
        "局域网为可信物理边界，仍须避免投影教师端控制台。";
    }
    await Promise.all([openRoster(), showStats()]);
  }

  /* ================= 5. 弹幕与题目互动 ================= */
  function toggleDanmaku() {
    danmakuVisible = !danmakuVisible;
    var el = $("danmaku-list");
    if (el) el.hidden = !danmakuVisible;
    var btn = $("danmaku-toggle");
    if (btn) btn.textContent = danmakuVisible ? "隐藏弹幕" : "显示弹幕";
    return danmakuVisible;
  }

  function renderDanmaku() {
    var el = $("danmaku-list");
    if (!el) return;
    var list = danmakuItems.filter(function (d) { return !d.hidden; }).slice(-40);
    if (!list.length) { el.innerHTML = '<p class="muted">暂无弹幕，来说第一句吧。</p>'; return; }
    el.innerHTML = list.map(function (d) {
      return '<div class="dm"><span class="dm-name">' + esc(d.name || "同学") + "</span>" +
        '<span class="dm-text">' + esc(d.text) + "</span>" +
        (isTeacher() ? '<button type="button" class="btn tiny dm-hide" data-id="' + (d.danmakuId || d.id) + '">隐藏</button>' : "") +
        "</div>";
    }).join("");
    Array.from(el.querySelectorAll(".dm-hide")).forEach(function (b) {
      b.addEventListener("click", function () { hideDanmaku(Number(b.getAttribute("data-id"))); });
    });
  }

  async function sendDanmaku() {
    var input = $("input-danmaku");
    var text = input ? input.value.trim() : "";
    if (!studentAuth || !studentAuth.studentId) { note("请先输入学号与姓名加入课堂。", "warn"); return; }
    if (!text) return;
    try {
      await C.sendDanmaku(text);
      input.value = "";
    } catch (e) { note("弹幕发送失败：" + e.message, "err"); }
  }

  async function hideDanmaku(id) {
    try { await C.hideDanmaku(id); } catch (e) { note("隐藏弹幕失败：" + e.message, "err"); }
  }

  function renderQuestions() {
    var el = $("question-list");
    if (!el) return;
    if (!currentQuestions.length) {
      el.innerHTML = '<p class="muted">教师尚未发布随堂题。</p>';
      return;
    }
    el.innerHTML = currentQuestions.map(function (q) {
      var answered = !!answeredSet[q.id];
      var btns = (q.options || []).map(function (opt, i) {
        var key = String.fromCharCode(65 + i);
        return '<button type="button" class="btn opt-btn' + (answered ? " done" : "") +
          '" data-qid="' + q.id + '" data-opt="' + key + '"' + (answered ? " disabled" : "") + ">" +
          key + ". " + esc(opt) + "</button>";
      }).join("");
      var del = isTeacher() ? '<button type="button" class="btn tiny danger q-withdraw" data-qid="' + q.id + '">撤回</button>' : "";
      return '<div class="question-card"><div class="q-head"><strong>#' + q.id + " " + esc(q.title) +
        "</strong>" + del + '</div><div class="q-options">' + btns + "</div>" +
        '<div class="q-meta">分值 ' + q.points + (answered ? ' · <span class="tag ok">已作答，答案已锁定</span>' : "") + "</div></div>";
    }).join("");
    Array.from(el.querySelectorAll(".opt-btn")).forEach(function (b) {
      b.addEventListener("click", async function () {
        var qid = Number(b.getAttribute("data-qid"));
        var opt = b.getAttribute("data-opt");
        try {
          await C.submitAnswer(qid, opt);
          answeredSet[qid] = true;
          renderQuestions();
          note("答案已提交并锁定，感谢参与。", "ok");
        } catch (e) {
          if (e.status === 409) {
            answeredSet[qid] = true;
            renderQuestions();
          }
          note("提交失败：" + e.message, "warn");
        }
      });
    });
    Array.from(el.querySelectorAll(".q-withdraw")).forEach(function (b) {
      b.addEventListener("click", async function () {
        try { await C.withdrawQuestion(Number(b.getAttribute("data-qid"))); }
        catch (e) { note("撤回失败：" + e.message, "err"); }
      });
    });
  }
  var currentQuestions = [];

  async function publishQuestion() {
    if (!isTeacher()) { note("请先校验教师身份。", "warn"); return; }
    var title = ($("q-title").value || "").trim();
    var options = ($("q-options").value || "").split("\n").map(function (x) { return x.trim(); }).filter(Boolean);
    var answer = ($("q-answer").value || "A").trim().toUpperCase();
    var points = Number($("q-points").value) || 1;
    if (!title || options.length < 2) { note("请填写题干和至少两个选项（每行一个选项）。", "warn"); return; }
    try {
      var res = await C.publishQuestion({ title: title, options: options, answer: answer, points: points });
      note("题目 #" + res.question.id + " 已发布到全班。", "ok");
      $("q-title").value = "";
      $("q-options").value = "";
    } catch (e) { note("发布失败：" + e.message, "err"); }
  }

  /* ================= 6. A4 答题统计增强 ================= */
  async function showStats() {
    try {
      var res = await C.fetchStats();
      lastStats = res.stats || [];
      var wrap = $("stats-wrap");
      if (!wrap) return lastStats;
      if (!lastStats.length) {
        wrap.innerHTML = '<p class="muted">暂无题目统计（无作答时显示空状态，不报错）。</p>';
        return lastStats;
      }
      wrap.innerHTML = lastStats.map(function (s) {
        if (s.empty) {
          return '<div class="stat-card"><strong>#' + esc(s.questionId) + " " + esc(s.title) + "</strong>" +
            '<p class="muted">尚无人作答 · 空状态</p></div>';
        }
        var bars = s.distribution.map(function (d) {
          return '<div class="bar-row"><span>' + d.option + ". " + esc(d.text) + "</span>" +
            '<div class="bar"><i style="width:' + d.ratio + '%"></i></div>' +
            "<span>" + d.count + " 人 / " + d.ratio + "%</span></div>";
        }).join("");
        return '<div class="stat-card"><strong>#' + esc(s.questionId) + " " + esc(s.title) + "</strong>" +
          '<div class="stat-kpi">有效作答 <b>' + s.totalAnswers + '</b> · 正确率 <b>' + s.accuracy +
          '%</b> · 平均分 <b>' + s.avgScore + '</b> · 标准答案 <b>' + s.answer +
          "</b> · 拦截重复 " + s.duplicateBlocked + "</div>" + bars + "</div>";
      }).join("");
      return lastStats;
    } catch (e) {
      var w = $("stats-wrap");
      if (w) w.innerHTML = '<p class="muted">教师身份未通过或未发布题目。</p>';
      return [];
    }
  }

  async function exportStatsCsv() {
    try {
      var csv = await C.exportStatsCsv();
      saveTextAs("classflow-stats.csv", csv, "text/csv");
      note("统计 CSV 已导出（含选项人数/占比、正确率与平均分）。", "ok");
    } catch (e) { note("导出失败：" + e.message, "err"); }
  }

  /* ================= 7. A5 公平性：可复现随机点名 & 归档 ================= */
  async function doRollcall() {
    if (!isTeacher()) { note("请先校验教师身份。", "warn"); return; }
    var count = Number($("rollcall-count").value) || 1;
    var seed = ($("rollcall-seed").value || "").trim() || new Date().toISOString().slice(0, 16);
    try {
      var r = await C.rollcall(count, seed);
      var el = $("rollcall-result");
      if (el) {
        el.innerHTML = "<strong>抽中 " + r.picked.length + " 人：</strong>" + (r.picked.join("、") || "无候选") +
          "<br><span class='muted'>可复现种子：" + esc(r.seedText) + " · 候选池 " + r.poolSize +
          " 人 · 摘要 " + r.digest + "（写入审计日志）</span>";
      }
      note("随机点名完成，种子与结果摘要已入审计日志。", "ok");
    } catch (e) { note("点名失败：" + e.message, "err"); }
  }

  function openPractice() {
    var p = $("practice-panel");
    if (p) {
      p.hidden = !p.hidden;
      note(p.hidden ? "已收起练习入口。" : "练习入口已展开：可结合数字教材章节练习开展随堂测。", "info");
    }
    return p ? !p.hidden : false;
  }

  /* ================= 8. 事件同步与初始化 ================= */
  function handleEvent(ev) {
    if (ev.type === "danmaku") {
      danmakuItems.push(ev);
      renderDanmaku();
    } else if (ev.type === "danmaku_hidden") {
      danmakuItems.forEach(function (d) { if (d.id === ev.targetId) d.hidden = true; });
      renderDanmaku();
    } else if (ev.type === "question_published") {
      currentQuestions.push(ev.question);
      renderQuestions();
      if (isTeacher()) showStats();
    } else if (ev.type === "question_withdrawn") {
      currentQuestions = currentQuestions.filter(function (q) { return q.id !== ev.targetId; });
      renderQuestions();
      if (isTeacher()) showStats();
    } else if (ev.type === "answer_submitted" && isTeacher()) {
      showStats();
    } else if (ev.type === "attendance_updated" || ev.type === "roster_updated") {
      if (isTeacher()) openRoster();
    } else if (ev.type === "rollcall" && isTeacher()) {
      // 结果由请求方直接渲染；此处仅刷新审计提示
      note("新的随机点名记录已写入过程化数据仓。", "info");
    }
  }

  async function refreshState() {
    try {
      var s = await C.getState();
      danmakuItems = s.danmaku || [];
      currentQuestions = s.questions || [];
      renderDanmaku();
      renderQuestions();
      if (studentAuth && studentAuth.studentId && s.answers) {
        // 答案由服务器锁定，客户端不缓存原始答卷
      }
    } catch (e) { setSyncStatus("degraded", "无法读取课堂状态：" + e.message); }
  }

  function bindEvents() {
    var on = function (id, ev, fn) { var el = $(id); if (el) el.addEventListener(ev, fn); };
    on("btn-join", "click", async function () {
      var sid = ($("input-sid").value || "").trim();
      var name = ($("input-name").value || "").trim();
      var code = ($("input-sharecode").value || "").trim();
      try {
        studentAuth = await C.joinClassroom(sid, name, code);
        var jm = $("join-msg");
        if (jm) jm.textContent = "已加入课堂：" + name + "（" + sid + "）";
        note("加入成功，现在可以发弹幕与作答。", "ok");
      } catch (e) { note("加入失败：" + e.message, "err"); }
    });
    on("btn-teacher-login", "click", checkTeacherCode);
    on("btn-send-danmaku", "click", sendDanmaku);
    on("input-danmaku", "keydown", function (e) { if (e.key === "Enter") sendDanmaku(); });
    on("danmaku-toggle", "click", toggleDanmaku);
    on("btn-reconnect", "click", function () { C.reconnect(); });
    on("btn-parse", "click", function () { renderPreview(parseRosterText($("roster-textarea").value)); });
    on("roster-file", "change", function (e) { loadRosterFile(e.target.files[0]); });
    on("btn-confirm-import", "click", confirmImport);
    on("btn-download-json", "click", downloadJson);
    on("btn-upload-repo", "click", performUpload);
    on("btn-publish-question", "click", publishQuestion);
    on("btn-export-stats", "click", exportStatsCsv);
    on("btn-rollcall", "click", doRollcall);
    on("btn-archive", "click", performUpload);
    on("btn-practice", "click", openPractice);
    on("btn-refresh", "click", function () { C.pullSince().then(refreshState); });
  }

  async function init() {
    bindEvents();
    try {
      cfg = await C.getConfig();
      var cfgEl = $("server-info");
      if (cfgEl) cfgEl.textContent = cfg.classroomName + " · 场次 " + cfg.sessionId +
        " · 学生入课堂码 " + cfg.sharecode + " · 地址 " + C.getBase();
      var sc = $("display-sharecode");
      if (sc) sc.textContent = cfg.sharecode;
    } catch (e) {
      note("无法连接教师端服务器：" + e.message + "（请确认已运行 node server/server.js 且处于同一局域网）", "err");
    }
    studentAuth = C.getStudentAuth();
    if (studentAuth && studentAuth.studentId) {
      var jm = $("join-msg");
      if (jm) jm.textContent = "已恢复身份：" + studentAuth.studentId;
    }
    C.startLiveSync(handleEvent, setSyncStatus);
    await refreshState();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  // 暴露 v1.0 兼容函数名与新增入口，便于复核与自动化测试
  var api = {
    parseRosterText: parseRosterText, guessMapping: guessMapping, renderPreview: renderPreview,
    confirmImport: confirmImport, openRoster: openRoster, rowsHtml: rowsHtml,
    downloadJson: downloadJson, performUpload: performUpload, getOnlineSha: getOnlineSha, putOnline: putOnline,
    openTeacherPanel: enterLive, showStats: showStats, hideDanmaku: hideDanmaku,
    withdrawQuestion: function (id) { return C.withdrawQuestion(id); },
    toggleDanmaku: toggleDanmaku, openPractice: openPractice,
    checkTeacherCode: checkTeacherCode, enterLive: enterLive,
    startLiveSync: function () { C.startLiveSync(handleEvent, setSyncStatus); },
    stopLiveSync: function () { C.stopLiveSync(); },
    publishQuestion: publishQuestion, sendDanmaku: sendDanmaku, exportStatsCsv: exportStatsCsv,
    doRollcall: doRollcall, refreshState: refreshState
  };
  global.ClassFlow = api;
  Object.keys(api).forEach(function (k) { global[k] = api[k]; });
})(typeof window !== "undefined" ? window : globalThis);
