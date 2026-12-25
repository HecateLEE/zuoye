/* ===========================================================
   store.js · 过程化课堂数据文件仓
   设计要点：
   - 所有课堂数据以可阅读、可版本化的 JSON / JSONL / CSV 文本落盘；
   - 原子写入（tmp + rename），防止断电产生半截文件；
   - 单调递增 eventId 支撑 SSE 断线补拉与客户端去重；
   - 入仓归档文件提供学号脱敏列，遵循最小必要原则。
   =========================================================== */
"use strict";

const fs = require("fs");
const path = require("path");
const auth = require("./auth");
const fairness = require("./fairness");

function writeAtomic(file, content) {
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, content, "utf8");
  fs.renameSync(tmp, file);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (_) {
    return fallback;
  }
}

function csvCell(v) {
  const s = String(v == null ? "" : v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsv(headers, rows) {
  return "\ufeff" + [headers.map(csvCell).join(",")]
    .concat(rows.map(r => r.map(csvCell).join(","))).join("\n") + "\n";
}

class ClassroomStore {
  constructor(dataDir, options) {
    this.dataDir = path.resolve(dataDir);
    this.options = options || {};
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(path.join(this.dataDir, "archives"), { recursive: true });

    const savedSession = readJson(path.join(this.dataDir, "session.json"), null);
    const sessionValid = savedSession && savedSession.teacherCodeHash &&
      Date.now() < Date.parse(savedSession.expiresAt) &&
      (!this.options.freshSession);
    this.session = sessionValid ? savedSession : auth.createSession({
      classroomName: this.options.classroomName,
      ttlHours: this.options.ttlHours,
      teacherCode: this.options.teacherCode,
      sharecode: this.options.sharecode
    });
    // 一次性教师码只存在于教师端内存，绝不写入 session.json
    this.teacherCodeDisplay = this.session.teacherCode;
    delete this.session.teacherCode;
    if (sessionValid && !this.teacherCodeDisplay) {
      // 部署演示可通过 CF_TEACHER_CODE 显式固定教师码；本地默认仍重启随机轮换
      this.teacherCodeDisplay = auth.applyTeacherCode(this.session, this.options.teacherCode) ||
        auth.rotateTeacherCode(this.session);
    }

    this.state = {
      roster: readJson(path.join(this.dataDir, "roster.json"), []),
      danmaku: readJson(path.join(this.dataDir, "danmaku.json"), []),
      questions: readJson(path.join(this.dataDir, "questions.json"), []),
      answers: readJson(path.join(this.dataDir, "answers.json"), []),
      attendance: readJson(path.join(this.dataDir, "attendance.json"), {}),
      rollcalls: readJson(path.join(this.dataDir, "rollcalls.json"), []),
      students: readJson(path.join(this.dataDir, "students.json"), {}),
      seq: readJson(path.join(this.dataDir, "seq.json"), { danmaku: 0, question: 0, answer: 0 })
    };
    this.eventsPath = path.join(this.dataDir, "events.jsonl");
    this.auditPath = path.join(this.dataDir, "audit.jsonl");
    this.events = this._readJsonl(this.eventsPath);
    this.nextEventId = this.events.reduce((m, e) => Math.max(m, Number(e.id) || 0), 0) + 1;
    this.maxEvents = this.options.maxEvents || 2000;
    this.saveSession();
  }

  _readJsonl(file) {
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(line => {
      try { return JSON.parse(line); } catch (_) { return null; }
    }).filter(Boolean);
  }

  saveSession() {
    writeAtomic(path.join(this.dataDir, "session.json"), JSON.stringify(this.session, null, 2) + "\n");
  }

  save() {
    const s = this.state;
    writeAtomic(path.join(this.dataDir, "roster.json"), JSON.stringify(s.roster, null, 2) + "\n");
    writeAtomic(path.join(this.dataDir, "danmaku.json"), JSON.stringify(s.danmaku, null, 2) + "\n");
    writeAtomic(path.join(this.dataDir, "questions.json"), JSON.stringify(s.questions, null, 2) + "\n");
    writeAtomic(path.join(this.dataDir, "answers.json"), JSON.stringify(s.answers, null, 2) + "\n");
    writeAtomic(path.join(this.dataDir, "attendance.json"), JSON.stringify(s.attendance, null, 2) + "\n");
    writeAtomic(path.join(this.dataDir, "rollcalls.json"), JSON.stringify(s.rollcalls, null, 2) + "\n");
    writeAtomic(path.join(this.dataDir, "students.json"), JSON.stringify(s.students, null, 2) + "\n");
    writeAtomic(path.join(this.dataDir, "seq.json"), JSON.stringify(s.seq, null, 2) + "\n");
  }

  /** 追加事件并落盘，返回带单调递增 eventId 的事件对象（id/type/at 不可被业务字段覆盖） */
  appendEvent(type, payload) {
    const ev = Object.assign({}, payload || {}, {
      id: this.nextEventId++, type, at: new Date().toISOString()
    });
    this.events.push(ev);
    if (this.events.length > this.maxEvents) {
      this.events = this.events.slice(-this.maxEvents);
    }
    fs.appendFileSync(this.eventsPath, JSON.stringify(ev) + "\n", "utf8");
    return ev;
  }

  getEventsSince(since) {
    const n = Number(since) || 0;
    return this.events.filter(e => e.id > n);
  }

  appendAudit(action, actor, detail) {
    const rec = {
      at: new Date().toISOString(),
      sessionId: this.session.sessionId,
      action,
      actor,
      detail: detail || {}
    };
    fs.appendFileSync(this.auditPath, JSON.stringify(rec) + "\n", "utf8");
    return rec;
  }

  replaceRoster(rows) {
    const oldAttendance = this.state.attendance;
    const roster = rows.map((r, idx) => {
      const studentId = String(r.studentId || "").trim();
      const rec = {
        seq: idx + 1,
        studentId,
        name: String(r.name || "").trim(),
        major: String(r.major || "未填写").trim() || "未填写",
        pseudoId: auth.pseudonymizeStudentId(this.session, studentId)
      };
      if (!oldAttendance[studentId]) oldAttendance[studentId] = { status: "未标记", note: "", updatedAt: "" };
      return rec;
    });
    this.state.roster = roster;
    this.state.attendance = oldAttendance;
    this.save();
    const ev = this.appendEvent("roster_updated", { count: roster.length });
    this.appendAudit("roster_import", "teacher", { count: roster.length });
    return ev;
  }

  setAttendance(studentId, status, note) {
    const allowed = ["正常", "请假", "缺勤", "迟到", "早退", "其他", "未标记"];
    if (!allowed.includes(status)) return null;
    const rec = { status, note: String(note || "").slice(0, 200), updatedAt: new Date().toISOString() };
    this.state.attendance[studentId] = rec;
    this.save();
    const ev = this.appendEvent("attendance_updated", { pseudoId: auth.pseudonymizeStudentId(this.session, studentId), status, note: rec.note });
    this.appendAudit("attendance_set", "teacher", { pseudoId: rec.pseudoId, status });
    return ev;
  }

  addDanmaku(studentId, text, hidden) {
    const rec = {
      id: ++this.state.seq.danmaku,
      studentId,
      pseudoId: auth.pseudonymizeStudentId(this.session, studentId),
      name: (this.state.roster.find(r => r.studentId === studentId) || {}).name || (this.state.students[studentId] || {}).name || "匿名",
      text: String(text || "").trim(),
      hidden: !!hidden,
      at: new Date().toISOString()
    };
    this.state.danmaku.push(rec);
    this.save();
    // 事件流对外只广播脱敏字段，学号仅留在教师端本地数据文件
    const ev = this.appendEvent("danmaku", {
      danmakuId: rec.id, pseudoId: rec.pseudoId, name: rec.name, text: rec.text, hidden: rec.hidden
    });
    this.appendAudit("danmaku_send", rec.pseudoId, { danmakuId: rec.id, length: rec.text.length });
    return ev;
  }

  hideDanmaku(id) {
    const item = this.state.danmaku.find(d => d.id === Number(id));
    if (!item) return null;
    item.hidden = true;
    this.save();
    const ev = this.appendEvent("danmaku_hidden", { targetId: item.id });
    this.appendAudit("danmaku_hide", "teacher", { danmakuId: item.id });
    return ev;
  }

  publishQuestion(obj) {
    const rec = {
      id: ++this.state.seq.question,
      title: String(obj.title || "").trim(),
      options: (obj.options || []).map(x => String(x || "").trim()).filter(Boolean),
      answer: String(obj.answer || "A").trim().toUpperCase(),
      points: Number(obj.points) || 1,
      type: obj.type === "multiple" ? "multiple" : "single",
      withdrawn: false,
      publishedAt: new Date().toISOString()
    };
    this.state.questions.push(rec);
    this.save();
    // 广播题目时剔除标准答案，防止学生端通过事件流作弊；答案仅由教师端统计接口读取
    const publicQuestion = Object.assign({}, rec);
    delete publicQuestion.answer;
    const ev = this.appendEvent("question_published", { question: publicQuestion });
    this.appendAudit("question_publish", "teacher", { questionId: rec.id, optionCount: rec.options.length });
    return ev;
  }

  withdrawQuestion(id) {
    const q = this.state.questions.find(x => x.id === Number(id));
    if (!q) return null;
    q.withdrawn = true;
    this.save();
    const ev = this.appendEvent("question_withdrawn", { targetId: q.id });
    this.appendAudit("question_withdraw", "teacher", { questionId: q.id });
    return ev;
  }

  addAnswer(questionId, studentId, option) {
    const rec = {
      id: ++this.state.seq.answer,
      questionId: Number(questionId),
      studentId,
      pseudoId: auth.pseudonymizeStudentId(this.session, studentId),
      option: String(option || "").trim().toUpperCase(),
      at: new Date().toISOString()
    };
    this.state.answers.push(rec);
    this.save();
    const ev = this.appendEvent("answer_submitted", {
      answerId: rec.id, questionId: rec.questionId, pseudoId: rec.pseudoId, option: rec.option
    });
    this.appendAudit("answer_submit", rec.pseudoId, { questionId: rec.questionId, answerId: rec.id });
    return ev;
  }

  recordRollcall(result) {
    this.state.rollcalls.push(Object.assign({ at: new Date().toISOString() }, result));
    this.save();
    const ev = this.appendEvent("rollcall", result);
    this.appendAudit("rollcall", "teacher", { seedText: result.seedText, count: result.picked.length, digest: result.digest });
    return { result: result, event: ev };
  }

  /** 生成过程化课堂数据的仓库入仓文本（JSON / JSONL / CSV） */
  archive() {
    const dir = path.join(this.dataDir, "archives", this.session.sessionId);
    fs.mkdirSync(dir, { recursive: true });
    const s = this.state;
    const pseudo = id => auth.pseudonymizeStudentId(this.session, id);

    const rosterCsv = toCsv(
      ["序号", "学号", "姓名", "专业", "状态", "备注", "脱敏编号"],
      s.roster.map(r => [r.seq, r.studentId, r.name, r.major,
        (s.attendance[r.studentId] || {}).status || "未标记",
        (s.attendance[r.studentId] || {}).note || "", r.pseudoId])
    );
    const attendanceCsv = toCsv(
      ["脱敏编号", "状态", "备注", "更新时间"],
      Object.keys(s.attendance).map(id => [pseudo(id), s.attendance[id].status, s.attendance[id].note, s.attendance[id].updatedAt])
    );
    const danmakuJsonl = s.danmaku.map(d => JSON.stringify({
      id: d.id, at: d.at, pseudoId: d.pseudoId, name: d.name, text: d.text, hidden: d.hidden
    })).join("\n") + (s.danmaku.length ? "\n" : "");
    const answersCsv = toCsv(
      ["答卷ID", "题目ID", "脱敏编号", "选项", "提交时间"],
      s.answers.map(a => [a.id, a.questionId, a.pseudoId, a.option, a.at])
    );
    const stats = s.questions.map(q => fairness.computeStats(q, s.answers));
    const manifest = {
      sessionId: this.session.sessionId,
      classroomName: this.session.classroomName,
      createdAt: this.session.createdAt,
      archivedAt: new Date().toISOString(),
      counts: {
        roster: s.roster.length, attendance: Object.keys(s.attendance).length,
        danmaku: s.danmaku.length, questions: s.questions.length,
        answers: s.answers.length, audit: this._readJsonl(this.auditPath).length
      },
      files: ["roster.csv", "attendance.csv", "danmaku.jsonl", "questions.json", "answers.csv", "stats.json", "audit.jsonl", "manifest.json"],
      privacy: "roster.csv 含教学班原始名单仅供教师端本地归档；其余分析文件统一使用 pseudoId(HMAC-SHA256 前 12 位) 脱敏，入公共仓库时仅提交脱敏文件。",
      fieldSpec: {
        "roster.csv": "序号,学号,姓名,专业,状态,备注,脱敏编号",
        "danmaku.jsonl": "id,at,pseudoId,name,text,hidden",
        "answers.csv": "答卷ID,题目ID,脱敏编号,选项,提交时间",
        "stats.json": "questionId,title,answer,points,totalAnswers,duplicateBlocked,distribution,correctCount,accuracy,avgScore"
      }
    };

    writeAtomic(path.join(dir, "roster.csv"), rosterCsv);
    writeAtomic(path.join(dir, "attendance.csv"), attendanceCsv);
    writeAtomic(path.join(dir, "danmaku.jsonl"), danmakuJsonl);
    writeAtomic(path.join(dir, "questions.json"), JSON.stringify(s.questions, null, 2) + "\n");
    writeAtomic(path.join(dir, "answers.csv"), answersCsv);
    writeAtomic(path.join(dir, "stats.json"), JSON.stringify(stats, null, 2) + "\n");
    const auditText = this._readJsonl(this.auditPath).map(x => JSON.stringify(x)).join("\n") + "\n";
    writeAtomic(path.join(dir, "audit.jsonl"), auditText);
    writeAtomic(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

    this.appendEvent("archived", { dir: path.basename(dir), counts: manifest.counts });
    this.appendAudit("archive", "teacher", { dir, counts: manifest.counts });
    return manifest;
  }
}

module.exports = { ClassroomStore };
