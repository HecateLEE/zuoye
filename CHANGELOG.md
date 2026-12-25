# CHANGELOG · ClassFlow 局域网优化版

> 版本：v2.0.9（2026-12-25）｜基线：`DSDH-ar/ISAD@3f5cfca`（教师发放数字教材仓库）+ ClassFlow v1.0 契约  
> 提交规范：`feat` 新功能 / `fix` 缺陷修复 / `refactor` 通信改造 / `docs` 文档 / `test` 测试

## [v2.0.9] - 2026-12-25

### fix（BUG-09：会话到期后教师身份假在线与自动续期）

- **问题**：4 小时会话到期后，服务端 `verifyTeacherToken()` 拒绝全部令牌（`/api/stats`、`/api/completion`、`/api/questions` 返回 401「教师身份未通过校验」），但 `/api/auth/teacher` 只校验教师码不续期 `expiresAt`，仍返回过期令牌；前端仅凭 sessionStorage 有令牌即显示「教师端」，造成身份条是教师端却处处失败。
- **修复**：`auth.js` 新增 `teacherTokenOf()`（令牌与场次、教师码摘要、有效期绑定）与 `renewSession()`；`server.js` 教师登录在会话到期时自动续期 4 小时并轮换令牌，保留场次、盐、教师码、学生入课堂码与全部课堂数据；`classflow-cloud.js` 遇教师 401 自动 `logout()` 并提示「教师身份已过期或未验证，请重新输入教师课堂码」。
- **验证**：T20 增验到期拒绝、错误教师码不续期、正确教师码续期后统计与完成情况恢复，全套 20 PASS / 0 FAIL；线上与 CDP 全链路实测通过。

## [v2.0.8] - 2026-12-25

### feat（新习题弹出提醒 + 教师端完成情况图表）

- **学生端新习题弹出提醒**：SSE 收到 `question_published` 时，学生身份在教材页右上角弹出「有新的习题要完成 · #题号」卡片（含题干、选项数、分值），提供「立即作答」（直达学生端互动作答区）与「稍后」；按「学生学号 + 题号」去重，提交答案后自动消除对应提醒，20 秒后自动收起；学生进入页面时若有未作答题也会补提醒。教师身份不弹此提醒。
- **教师端完成情况图表与数据**：新增教师受保护的 `GET /api/completion`（`fairness.computeCompletion()`）与兼容层 `fetchCompletion()`，聚合每题完成人数/完成率/缺失人数、选项分布、正确率及每个学生已完成题号与进度，不返回个体所选选项（维持列级权限保护）；教师端互动界面新增「完成情况总览」KPI 卡、每题完成率进度条图与学生完成明细表，随 `answer_submitted`/`question_published` 实时局部刷新，不打断教师输入草稿。
- **修复 BUG-08**：教师端统计误用 `s.options`/`s.correctRate`/`o.label`/`o.pct` 读取 `computeStats()` 结果（实际字段为 `distribution`/`accuracy`/`option`/`ratio`），导致选项分布与正确率显示为空白或「—」；`/api/stats` 同步过滤已撤回题目。
- **验证**：T19 增验提醒契约、完成情况接口鉴权与聚合数值、隐私约束及撤回题排除，全套 19 PASS / 0 FAIL；双页面 Chromium CDP 实测「教师发题 → 学生弹提醒 → 立即作答 → 提交 → 教师图表与明细实时刷新」，证据 `tests/evidence/new-question-alert.png`、`completion-chart.png`。

### docs（相对老师原版的亮点标注）

- `README.md` 新增「相对老师原版的亮点（原版 vs 本次改造）」9 维对照表，逐项标注原版痛点、本次改造与证据；`01-规划与可行性.md` §1.1 增补 5 项亮点速览；`07-部署交付.md` §1.1 增补亮点标注与交叉引用。

## [v2.0.7] - 2026-12-25

### feat（互动教师/学生分界面 + 全板块身份统一）

- **互动板块按身份分两套界面**：访客先选「教师端 / 学生端」验证身份；教师端仅显示发布随堂题、答题统计与 CSV、弹幕管理（隐藏）、已发布题目只读列表；学生端仅显示已加入课堂状态、随堂题作答（本地记住已提交选项，防重复提交）与发送弹幕快捷入口。标题栏随身份变化（青蓝「课堂互动 · 教师端」/ 蓝色「课堂互动 · 学生端」）。
- **身份全板块统一**：`classflow-cloud.js` 新增 `getRole()`、`logout()`、`onAuthChange()`，教师令牌与学生令牌互斥，任一身份变更广播 `classflow:authchange` 并响应 `storage` 跨标签页同步；五个弹窗（名单 / 互动 / 弹幕 / 练习 / 云上传）共用同一身份条，一处验证、处处生效。名单导入与云归档仅教师可用，弹幕教师端管理、学生端发送。
- **验证**：T18 增验身份互斥、广播顺序与教师/学生界面隔离，全套 18 PASS / 0 FAIL；Chromium CDP 实测访客 → 名单验证教师 → 互动教师端 → 切换学生 → 弹幕/名单/云上传学生权限 → 回切教师全链路，证据 `tests/evidence/modal-interact-teacher.png`、`modal-interact-student.png`。

## [v2.0.6] - 2026-12-24

### feat（教材页实时飘屏弹幕）

- **弹幕在教材页飘过**：`classflow-embed.js` 新增 `#cf-dm-screen` 飘屏层（`pointer-events:none`，白字深色描边、6 种随机颜色、5 条泳道、按字数计算 9–18s 动画时长），页面加载即启动实时同步，无需打开任何弹窗；收到 `danmaku` 事件即自右向左飘过，`danmaku_hidden` 事件同步移除对应飘屏；进入页面先取当前最大事件号，历史弹幕不重播。
- **开关联动**：弹幕弹窗「关闭弹幕 / 显示弹幕」同时控制飘屏层显隐。
- **验证**：T14 增验飘屏层与 `flyDanmaku` 标识，全套 17 PASS / 0 FAIL；CDP 实测（`tests/evidence/danmaku-fly.png`）发弹幕 → 飘屏元素出现（`dur 12.3s`）→ 教师隐藏后飘屏数 2→1 → 关闭弹幕按钮置 `cf-off`。

## [v2.0.5] - 2026-12-24

### fix（部署教师码稳定性与访问码透传）

- **修复 BUG-07**：`CF_TEACHER_CODE` 指定的教师码在复用未过期 `session.json` 时被随机轮换覆盖，导致已知教师码登录 401。`auth.js` 新增 `applyTeacherCode()`，`store.js` 复用会话时优先应用显式教师码（明文仍不落盘）；本地未指定时保持 A3 重启随机轮换。
- **访问码透传**：`classflow-cloud.js` 的 `api()`、`exportStatsCsv()` 与 `startLiveSync()` 统一透传页面 URL 中的平台访问码，弹窗内登录/发题/同步逐级稳定。
- **验证**：T17 增验会话复用后登录→发题及明文不落盘；全套 17 PASS / 0 FAIL；线上实测登录→发题 HTTP 201，清掉自测题后发布干净场次。

## [v2.0.4] - 2026-12-24

### ui（教师原版五弹窗形态还原）

- **按教师线上版照片将五个菜单项改为同页独立弹窗**：青蓝渐变标题栏 + 右上角圆形 × + 浅米色内容区，点击「名单 / 互动 / 弹幕 / 练习 / 云上传」不再跳转页面，分别弹出「导入选课名单」「课堂互动 · 教师端」「课堂弹幕」「练习入口」「上传到线上仓库」；五个弹窗均接入局域网教师端 API（名单解析与行号高亮、教师身份与发题/统计/CSV、弹幕实时收发、九章与实验页入口、过程化归档入仓），互动弹窗内含学生加入与作答区。
- **验证**：T14 扩展为五项弹窗标识与标题检查，全套 16 PASS / 0 FAIL；Chromium 逐窗截图 `tests/evidence/modal-{roster,interact,danmaku,practice,upload}.png` 与教师照片形态一致。

## [v2.0.3] - 2026-12-24

### fix（部署网关鉴权兼容）

- **修复 BUG-06**：部署网关重写 `Authorization` 头为平台内部令牌，导致教师码校验通过后仍无法发布随堂题。`teacherAuth()` 改为优先读 `X-ClassFlow-Token` 头与 `?teacherToken=` 查询参数、回退 Bearer；客户端 `api()` 与 `exportStatsCsv()` 同步携带三种载体，令牌不写入页面分享链接。
- **清空预置互动数据**：运行期不再预置弹幕、随堂题与答卷，由教师/学生实时发送；T04 增验代理兼容载体；线上实测登录→发题 HTTP 201。

## [v2.0.2] - 2026-12-24

### fix（A1 名单导入健壮性）

- **修复 BUG-05**：教师基线 `选课名单.json` 首列为「序号」，导出 CSV 后重新导入时表头被当数据行、「序号」列被误映射为学号列，导致全部行判非法。新增 `IGNORE_HEADER` 排除「序号/No./#/Index」并将表头识别改为按业务字段命中数判定；同步根目录 `classflow.js` 副本。
- **验证**：生成 12 条全虚构异常样例 `演示名单-校验异常样例.csv`/`.json`（2 条非法学号、2 条重复学号、1 条姓名为空、2 条专业空白），用实际 `parseRosterText` 校验均为 7 有效 / 5 跳过、2 条专业自动补「未填写」；T05 追加带序号列断言，全套 16 PASS / 0 FAIL。

## [v2.0.1] - 2026-12-24

### refactor（基线对齐）

- **改回在教师发放仓库上做增量改动**：将 `DSDH-ar/ISAD@3f5cfca` 的 `index.html`、`app.js`、`style.css`、`html教材/`、`pages/`、`选课名单.json` 等原文件纳入项目根目录，教师原代码与原有 `isad_dt_chNN_read` 进度契约保持不变。
- **原位增量注入**：`app.js` 末尾追加独立 IIFE，同源动态加载 `/classflow-embed.js`，老师 13 个教材页右下角自动出现「课堂互动」悬浮条；离线静态阅读静默降级。
- **同源路由调整**：`server/server.js` 托管教师基线网页，`/` 为老师教材门户，`/classflow` 为教师端控制台，`/embed` 为互动面板；`/style.css` 归属教师基线样式，控制台样式改为 `/classflow-style.css`。
- **恢复教师原版 ClassFlow 悬浮条形态与 cloud 层**：按教师线上版还原右下角绿色「CF ClassFlow ›」胶囊按钮及其点击后向左展开的「名单 / 互动 / 弹幕 / 练习 / 云上传」横向菜单（`classflow-embed.js`，分别接入 `/classflow` 控制台与 `/embed` 互动面板），并将 `classflow-cloud.js`（v1.0 八个云端方法兼容层）、`classflow.js`、`xlsx-lite.js` 同名改造版置于项目根目录；`app.js` 同源依次加载 cloud 与 embed，静态路由改为从根目录提供同名文件。
- **验证**：T14 扩展为教师基线门户、教材页、`app.js` 原位注入、cloud 挂载、绿色按钮与五项菜单检查；全套 16 PASS / 0 FAIL；Chromium 实测 `html教材/index.html` 展开态与教师线上版一致（`tests/evidence/teacher-classflow-menu-open.png`）。

## [v2.0.0] - 2026-12-24

### feat（新功能）

- **局域网教师端服务器（A5 自拟主线）**：新增 `05-实施成果/server/server.js`、`store.js`、`auth.js`、`fairness.js`、`config.json` 与 `start.sh` / `start.bat`。教师电脑模拟服务器，零第三方依赖，同源托管静态页面、REST API、SSE 实时推送与过程化文件仓，解决公网轮询与断网停课问题。
  - 改动原因：考试要求「通过局域网将教师端电脑模拟成服务器来解决通信问题」，并覆盖方向 1、2、4。
- **A1 名单导入健壮性**：`web/classflow.js` 的 `parseRosterText()` / `renderPreview()` / `confirmImport()` 增加重复学号与非法学号（非 8–12 位数字）行号高亮、专业缺省自动补「未填写」、成功/跳过汇总；新增 `web/xlsx-lite.js` 本地 XLSX 首表解析（零 CDN）。
  - 改动原因：P3 痛点，对应 A1 四项验收。
- **A3 教师身份改进**：`server/auth.js` 以一次性 6 位教师码 + 盐哈希 + 4 小时 HMAC 令牌替换前端明文口令，教师码不落盘，重启轮换；前端 UI 明确安全边界。
  - 改动原因：P4 痛点，对应 A3 与安全设计。
- **A4 答题统计增强**：`server/fairness.js:computeStats()` 与 `web/classflow.js:showStats()` 输出各选项人数/占比、正确率、平均分、空状态，支持带 BOM 的 CSV 导出。
  - 改动原因：P4 痛点，对应 A4。
- **公平性与入仓（方向 1、2）**：首答锁定（409）、可复现随机点名（种子 + digest + 审计）、事件流脱敏与答案隔离、一键归档 8 类文本到 `data/archives/<sessionId>/`。
  - 改动原因：满足过程化数据入仓与考核公平性要求。
- **数字教材嵌入（方向 4）**：新增 `textbook-embed/classflow-embed.js`（悬浮组件，独立命名空间）与 `ch-demo.html`（章节演示页，兼容 `app.js` 阅读进度契约）。
  - 改动原因：P5 痛点，实现「读到哪、练到哪、互动到哪」。

### refactor（通信路线改造）

- `web/classflow-cloud.js`：保留 v1.0 的 8 个方法签名与 `getOnlineSha()`/`performUpload()` 等入口名，底层改为教师端 REST + SSE；实现已见最大 `eventId` 去重、连续失败 3 次降级并停止空转、窗口可见补拉、单实例防定时器叠加、`/api/sync?since` 兜底。
  - 改动原因：P1/P2，对应 A2 与总体设计路线对比。

### fix（缺陷修复，详见 06-测试报告.md）

- `fix(store): 强制事件 id 单调递增，业务标识改名 targetId/danmakuId`（BUG-01）
- `fix(auth): 一次性教师码不落盘并在重启时轮换；修复启动打印变量引用`（BUG-02）
- `fix(server): 教师写接口统一 Bearer 鉴权，广播题目剔除标准答案`（BUG-03）
- `fix(server): 静态白名单补充 xlsx-lite.js`（BUG-04）

### test（验证命令与结果）

| 验证命令 | 结果 |
| --- | --- |
| `for f in web/*.js server/*.js textbook-embed/*.js; do node --check "$f"; done` | 8 个脚本全部 OK |
| `node tests/run-tests.js` | 16 PASS / 0 FAIL（输出见 `tests/test-report.txt`） |
| `node server/server.js --port 8080 --fresh` | 正常打印局域网 IP、sharecode 与一次性教师码，控制台无报错 |
| Chromium headless=new 截图（`/`、`/embed`、375px） | 3 张截图正常渲染，显示实时同步「实时同步正常」与课堂数据 |

### 过程化课堂数据入仓说明

- 运行期路径：`05-实施成果/data/*.json|jsonl`（原子写 `tmp → rename`）。
- 归档路径：`05-实施成果/data/archives/<sessionId>/`，包含 `manifest.json`、`roster.csv`、`attendance.csv`、`danmaku.jsonl`、`questions.json`、`answers.csv`、`stats.json`、`audit.jsonl`。
- 字段口径：见 `manifest.json.fieldSpec` 与 `04-详细设计.md` §1.3。
- 提交频率：课堂实时落盘；每场课结束归档一次并由教师审核后本地 Git 提交（仅提交脱敏文件，`roster.csv` 与 `questions.json` 留本地），无需 PAT。
- 隐私口径：学生端可见字段统一使用 `pseudoId = HMAC-SHA256(salt, studentId)[:12]`；明文学号仅出现在教师端本地名单与归档 `roster.csv`。
