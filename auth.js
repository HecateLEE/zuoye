/* ===========================================================
   auth.js · 教师端局域网会话与凭据管理
   安全原则：
   1. 前端源码不存放任何可比对明文口令；教师口令仅以“盐 + SHA-256”摘要留存于教师端内存/文件。
   2. 教师码 teacherCode 与学生入课堂码 sharecode 分离，权限最小化。
   3. 所有凭据比较均使用 timingSafeEqual，避免时序侧信道。
   =========================================================== */
"use strict";

const crypto = require("crypto");

function sha256(input) {
  return crypto.createHash("sha256").update(String(input), "utf8").digest("hex");
}

function safeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch (_) {
    return false;
  }
}

function randomDigits(n) {
  let s = "";
  for (let i = 0; i < n; i++) s += String(crypto.randomInt(0, 10));
  return s;
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 去除易混字符 0/O/1/I
function randomCode(n) {
  let s = "";
  for (let i = 0; i < n; i++) s += ALPHABET[crypto.randomInt(0, ALPHABET.length)];
  return s;
}

/**
 * 创建一场课堂的会话凭据（仅在教师端本机生成，不随前端源码分发）
 * 允许通过环境变量覆盖以便自动化测试和现场可复现演示。
 */
function createSession(options) {
  const opts = options || {};
  const now = Date.now();
  const ttlHours = opts.ttlHours || 4;
  const session = {
    sessionId: "CF-" + new Date(now).toISOString().slice(0, 10).replace(/-/g, "") + "-" + randomCode(4),
    classroomName: opts.classroomName || "信息系统分析与设计 · 课堂互动",
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlHours * 3600 * 1000).toISOString(),
    salt: crypto.randomBytes(16).toString("hex"),
    teacherCode: opts.teacherCode || randomDigits(6),
    sharecode: opts.sharecode || randomCode(6),
    tokenVersion: 1
  };
  // 仅保存摘要，不保存明文口令；明文教师码仅在内存中用于教师端控制台显示
  session.teacherCodeHash = sha256(session.salt + ":" + session.teacherCode);
  session.teacherToken = teacherTokenOf(session);
  return session;
}

/** 教师令牌与场次、教师码摘要和有效期绑定；任一变化都会使旧令牌失效 */
function teacherTokenOf(session) {
  return hmac(session.salt,
    "teacher:" + session.sessionId + ":" + session.teacherCodeHash + ":" + session.expiresAt);
}

/** 按显式指定码重算教师凭据（用于受控演示部署，不落盘明文） */
function applyTeacherCode(session, code) {
  const next = String(code || "").trim();
  if (!/^\d{6}$/.test(next)) return null;
  session.teacherCodeHash = sha256(session.salt + ":" + next);
  session.teacherToken = teacherTokenOf(session);
  return next;
}

/** 教师重启但未过期时轮换一次性教师码，旧令牌随之失效 */
function rotateTeacherCode(session) {
  const code = randomDigits(6);
  session.teacherCodeHash = sha256(session.salt + ":" + code);
  session.teacherToken = teacherTokenOf(session);
  return code;
}

/** 会话到期后凭教师码续期：保持场次/盐/教师码/入课堂码不变，轮换教师令牌 */
function renewSession(session, ttlHours) {
  if (!session) return null;
  session.expiresAt = new Date(Date.now() + (ttlHours || 4) * 3600 * 1000).toISOString();
  session.teacherToken = teacherTokenOf(session);
  return session;
}

function hmac(key, data) {
  return crypto.createHmac("sha256", key).update(String(data), "utf8").digest("hex");
}

function verifyTeacherCode(session, code) {
  if (!session || typeof code !== "string" || !/^\d{6}$/.test(code.trim())) return false;
  return safeEqualHex(sha256(session.salt + ":" + code.trim()), session.teacherCodeHash);
}

function verifyTeacherToken(session, token) {
  if (!session || typeof token !== "string") return false;
  if (Date.now() > Date.parse(session.expiresAt)) return false;
  return safeEqualHex(token, session.teacherToken);
}

function verifySharecode(session, code) {
  if (!session || typeof code !== "string") return false;
  return safeEqualHex(sha256(session.salt + ":share:" + code.trim().toUpperCase()),
    sha256(session.salt + ":share:" + session.sharecode));
}

/** 学生会话令牌：与学号、课堂会话绑定，防止冒名提交答卷 */
function issueStudentToken(session, studentId) {
  return hmac(session.salt, "student:" + session.sessionId + ":" + studentId);
}

function verifyStudentToken(session, studentId, token) {
  if (!session || typeof token !== "string") return false;
  return safeEqualHex(token, issueStudentToken(session, studentId));
}

/** 学号脱敏哈希：入仓文本中用于统计与追溯，避免明文学号外泄 */
function pseudonymizeStudentId(session, studentId) {
  return "stu_" + hmac(session.salt, "pseudo:" + studentId).slice(0, 12);
}

module.exports = {
  sha256,
  safeEqualHex,
  randomDigits,
  randomCode,
  createSession,
  applyTeacherCode,
  rotateTeacherCode,
  renewSession,
  verifyTeacherCode,
  verifyTeacherToken,
  verifySharecode,
  issueStudentToken,
  verifyStudentToken,
  pseudonymizeStudentId
};
