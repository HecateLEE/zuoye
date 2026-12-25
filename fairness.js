/* ===========================================================
   fairness.js · 考核公平性机制
   - 可复现随机点名：种子化 PRNG + 抽样摘要，结果可审计、可复算
   - 防重复作答：服务端按 (questionId, studentId) 唯一约束锁定首答
   - 透明统计：选项人数/占比、正确率、平均分、去重人数、空状态
   =========================================================== */
"use strict";

const crypto = require("crypto");

function hashSeed(str) {
  return parseInt(crypto.createHash("sha256").update(String(str), "utf8").digest("hex").slice(0, 8), 16) >>> 0;
}

/** mulberry32：确定性伪随机数生成器，同一种子 + 同一名单必得同一结果 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 可复现随机点名
 * @param {string[]} pool 候选学号列表（应为去重排序后的稳定顺序）
 * @param {number} count 抽取人数
 * @param {string} seedText 公开种子（如“2026-12-01 第3节”）
 * @param {string[]} excludeIds 近期已被点名、本轮排除的学号
 */
function pickRandom(pool, count, seedText, excludeIds) {
  const excluded = new Set(excludeIds || []);
  const candidates = Array.from(new Set(pool)).filter(x => !excluded.has(x)).sort();
  const n = Math.max(0, Math.min(Number(count) || 1, candidates.length));
  const seed = hashSeed(String(seedText || "ISAD-ClassFlow"));
  const rand = mulberry32(seed);
  const arr = candidates.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
  }
  const picked = arr.slice(0, n);
  return {
    seedText: String(seedText || "ISAD-ClassFlow"),
    seed,
    poolSize: candidates.length,
    excludedCount: excluded.size,
    picked,
    digest: crypto.createHash("sha256").update(picked.join(","), "utf8").digest("hex").slice(0, 16)
  };
}

/** 统计每题各选项人数与占比、正确率与平均分；无作答时返回空状态标记 */
function computeStats(question, answers) {
  const options = Array.isArray(question.options) ? question.options : [];
  const counts = {};
  options.forEach((_, i) => { counts[String.fromCharCode(65 + i)] = 0; });
  const valid = (answers || []).filter(a => a.questionId === question.id);
  const uniqueByStudent = new Map();
  valid.forEach(a => { if (!uniqueByStudent.has(a.studentId)) uniqueByStudent.set(a.studentId, a); });
  const effective = Array.from(uniqueByStudent.values());
  effective.forEach(a => {
    const key = String(a.option || "").toUpperCase();
    if (Object.prototype.hasOwnProperty.call(counts, key)) counts[key] += 1;
  });
  const total = effective.length;
  const distribution = Object.keys(counts).map(key => ({
    option: key,
    text: options[key.charCodeAt(0) - 65] || "",
    count: counts[key],
    ratio: total ? Number((counts[key] / total * 100).toFixed(1)) : 0
  }));
  const correctKey = String(question.answer || "").toUpperCase();
  const correctCount = counts[correctKey] || 0;
  const points = Number(question.points) || 1;
  const avgScore = total ? Number((correctCount * points / total).toFixed(2)) : 0;
  return {
    questionId: question.id,
    title: question.title,
    answer: correctKey,
    points,
    totalAnswers: total,
    rawAnswers: valid.length,
    duplicateBlocked: valid.length - total,
    empty: total === 0,
    distribution,
    correctCount,
    accuracy: total ? Number((correctCount / total * 100).toFixed(1)) : null,
    avgScore
  };
}

function statsToCsv(statsList) {
  const head = ["题目ID", "题干", "标准答案", "分值", "有效作答数", "拦截重复数", "正确人数", "正确率(%)", "平均分", "选项分布"];
  const lines = [head.join(",")];
  function esc(v) {
    const s = String(v == null ? "" : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  (statsList || []).forEach(s => {
    const dist = s.distribution.map(d => d.option + ":" + d.count + "(" + d.ratio + "%)").join(" | ");
    lines.push([s.questionId, s.title, s.answer, s.points, s.totalAnswers, s.duplicateBlocked,
      s.correctCount, s.accuracy == null ? "" : s.accuracy, s.avgScore, dist].map(esc).join(","));
  });
  return "\ufeff" + lines.join("\n") + "\n"; // BOM 便于 Excel 正确识别中文
}

/**
 * 教师端「完成情况」聚合：每题完成人数/完成率、选项分布、正确率，
 * 以及每个学生已完成的题号与进度；不返回个体所选选项，遵循列级权限保护。
 */
function computeCompletion(questions, answers, roster, students) {
  const active = (questions || []).filter(q => !q.withdrawn);
  const rosterList = Array.isArray(roster) ? roster : [];
  const studentMap = students && typeof students === "object" ? students : {};
  const joinedIds = Object.keys(studentMap).sort();
  const rosterIds = Array.from(new Set(rosterList
    .map(r => String(r.studentId || "").trim()).filter(Boolean))).sort();
  const baseIds = Array.from(new Set(rosterIds.concat(joinedIds))).sort();
  const nameOf = id => {
    const r = rosterList.find(x => String(x.studentId) === id);
    return (studentMap[id] && studentMap[id].name) || (r && r.name) || "";
  };
  const doneByStudent = new Map();
  (answers || []).forEach(a => {
    if (!active.some(q => q.id === a.questionId)) return;
    if (!doneByStudent.has(a.studentId)) doneByStudent.set(a.studentId, new Set());
    doneByStudent.get(a.studentId).add(a.questionId);
  });
  const qs = active.map(q => {
    const st = computeStats(q, answers);
    const expected = baseIds.length;
    return {
      questionId: q.id, title: q.title, answer: st.answer, points: st.points,
      completed: st.totalAnswers, expected,
      missing: Math.max(0, expected - st.totalAnswers),
      rate: expected ? Number((st.totalAnswers / expected * 100).toFixed(1)) : 0,
      accuracy: st.accuracy, correctCount: st.correctCount, empty: st.empty,
      distribution: st.distribution
    };
  });
  const studentsRows = baseIds.map(id => {
    const done = Array.from(doneByStudent.get(id) || []).sort((a, b) => a - b);
    const total = active.length;
    return {
      studentId: id,
      name: nameOf(id) || "未登记",
      completed: done.length, total,
      rate: total ? Number((done.length / total * 100).toFixed(1)) : 0,
      doneIds: done,
      inRoster: rosterIds.indexOf(id) >= 0
    };
  });
  const totalExpected = qs.reduce((s, q) => s + q.expected, 0);
  const totalCompleted = qs.reduce((s, q) => s + q.completed, 0);
  return {
    rosterSize: rosterIds.length, joinedCount: joinedIds.length,
    baseCount: baseIds.length, questionCount: active.length,
    totalExpected, totalCompleted,
    allDone: studentsRows.filter(s => s.total > 0 && s.completed === s.total).length,
    overallRate: totalExpected ? Number((totalCompleted / totalExpected * 100).toFixed(1)) : 0,
    questions: qs, students: studentsRows
  };
}

module.exports = { hashSeed, mulberry32, pickRandom, computeStats, computeCompletion, statsToCsv };
