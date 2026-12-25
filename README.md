# 《信息系统分析与设计》数字教材

苏州大学《信息系统分析与设计》（ISAD）课程配套资源，面向信息资源管理专业本科生。教材以信息系统分析与设计方法为主线，结合智能体与低代码开发实践，提供章节内容、互动练习、附录与案例资源。

> 在线站点：<https://dsdh-ar.github.io/ISAD/>
>
> **期末上机增量改造版说明**：本仓库以老师发放的 `DSDH-ar/ISAD@3f5cfca` 为基线，仅做增量改造，**原教材内容与进度契约一字未改**。与老师原版相比的新增亮点对照见文末 [「相对老师原版的亮点」](#相对老师原版的亮点原版-vs-本次改造)。

## 内容

| 路径 | 内容 |
| --- | --- |
| [`html教材/`](html教材/) | 教材门户、章节正文及各章互动练习 |
| [`html教材/project-packs.html`](html教材/project-packs.html) | 信息资源管理大类三套场景项目包（档案/政务、图书馆、竞争情报与流程自动化） |
| [`pages/appendix.html`](pages/appendix.html) | 课程附录正文 |
| [`pages/legacy/`](pages/legacy/) | 已归档的章节与附录旧网址跳转页 |
| [`style.css`](style.css)、[`app.js`](app.js) | 全站样式与交互 |
| [`images/`](images/)、[`media/`](media/) | 教材配图、操作截图与案例素材 |
| [`media/前沿文献_候选清单.md`](media/前沿文献_候选清单.md)、[`media/AI蓝皮书.md`](media/AI蓝皮书.md) | 补充阅读资料 |
| [`media/智能体创新实践汇编_案例提取.md`](media/智能体创新实践汇编_案例提取.md)、[`pages/智能体创新实践汇编_思维导图.html`](pages/智能体创新实践汇编_思维导图.html) | 案例库提取文本与可视化思维导图 |
| [`media/职业与资格速查表.docx`](media/职业与资格速查表.docx) | 职业与资格参考 |
| [`项目复现的环境依赖问题.md`](项目复现的环境依赖问题.md) | 环境复现与依赖问题记录 |

## 使用

- 从 [`html教材/index.html`](html教材/index.html) 浏览教材。
- 在 [`html教材/`](html教材/) 中打开 `game_chNN.html` 体验对应章节练习。
- 根目录 [`index.html`](index.html) 是 GitHub Pages 首页入口，会跳转到教材门户。
- 章节及附录正文分别位于 [`html教材/`](html教材/) 和 [`pages/`](pages/)。旧网址跳转页收纳在 [`pages/legacy/`](pages/legacy/)；根目录保留 GitHub Pages 首页入口。
- 环境复现与依赖问题记录见 [`项目复现的环境依赖问题.md`](项目复现的环境依赖问题.md)。

## 许可

- 课程材料的版权与使用限制见根目录 [`LICENSE`](LICENSE)。
- 教材中派生自 yeasy《智能体 AI 权威指南》v1.0.0 的内容按 CC BY-NC-SA 4.0 使用。再利用时须遵守署名、非商业使用和相同方式共享要求：<https://creativeco[...]

## 维护

修改后检查网页资源路径和章节导航，并运行：

```bash
git status
git diff --check
```

推送到 `main` 后，GitHub Actions 会自动发布站点。

## 贡献者
建议所有同学选取或者设计一个比较个性化的头像。
以下人员为本教材仓库的贡献者（按原始名单顺序）：

| 姓名 | 账号 |
| --- | --- |
| 丁家友 | [sghpedc5279](https://github.com/sghpedc5279) |
| 李美琪 | — |
| 胡敏 | — |
| 徐吉涛 | [XJT200510](https://github.com/XJT200510) |
| 张辰宇 | [GreenWich480](https://github.com/GreenWich480) |
| 赫然·斗漫呢 | — |
| 顾家僖 | — |https://github.com/Gugu0422
| 窦玮琦 | [doradora0222](https://github.com/doradora0222) |
| 吴思逸 | — |
| 龚思浓 | [cascade-0307](https://github.com/cascade-0307) |
| 王思怡 | — |
| 陆雯宇 | — |
| 王小予 | [kayaksss](https://github.com/kayaksss) |
| 徐鸿影 | [usagi487](https://github.com/usagi487) |
| 李明媛 | [mingming0808—](https://github.com/mingming0808?tab=repositories) |
| 张奕涵 | — |
| 姜均亿 | — |
| 王耀主 | [wyz061204](https://github.com/wyz061204)— |
| 郭晓晗 | [12345asd177](https://github.com/12345asd177) |
| 丁燕楠 | [yanwang-yan](https://github.com/yanwang-yan) |
| 江翊宁 | [fall12138](https://github.com/fall12138) |
| 唐嘉卓 | — |
| 周振豪 | — |
| 蔡可欣 | [0824-maker](https://github.com/0824-maker) |
| 夏薇 | [tangshi1999](https://github.com/tangshi1999) |
| 闫玉菲 | [beautifu1-girl2006] (https://github.com/beautifu1-girl2006)|
| 罗琳 | — |
| 肖昳霖 | [ShellFish3568](https://github.com/ShellFish3568) |
| 江文欣 | [jjjj061118](https://github.com/jjjjj061118) |
| 刘雨霏 | [MIAgitup](https://github.com/MIAgitup) |
| 王檬缘 | — |
| 甘宇涵 | — |
| 李子妍 | — |
| 王宇 | [xinghuo-wy](https://github.com/xinghuo-wy) |
| 王思彤 | [wincent928](https://github.com/wincent928) |
| 俞思文 | [yusiwen1021](https://github.com/yusiwen1021) |
| 成塘 |  [plug2778](https://github.com/plug2778) |
| 何梓萱 | [18356381572-cmd](https://github.com/18356381572-cmd) |
| 胡佳宁 | — |
| 董润叶 | — |
| 王晨雨 | Y_eaaa0611 |
| 曹蕊 |[ruiruirui0719](https://github.com/ruiruirui0719) |
| 高梓涵 | — |
| 顾问 | [huitoukanmenkou](https://github.com/huitoukanmenkou) |
| 周倩颖 | [Sylvia777777](https://github.com/Sylvia777777)|
| 艾克代·艾麦提 | [aabb0101aa](https://github.com/aabb0101aa) |
| 周煜莹 | [ttaango](https://github.com/ttaango) |
| 顾金昊 | [wudengfen-gjh](https://github.com/wudengfen-gjh) |
| 李沁婷 | — |
| 谢礼翰 | — |
| 瞿李睿 | [qulirui](https://github.com/qulirui) |
| 王妍佳 | [ouhuangjianglinme](https://github.com/ouhuangjianglinme) |
| 胡圆圆 | [soydcjus](https://github.com/soydcjus) |
| 沈慧 | [shiloh2006](https://github.com/shiloh2006) |
| 瞿欣媛 | — |
| 武晨雨 |2503408053|
| 华本源 | — |
| 魏佳琪 | [Weijiaqi2503408055](https://github.com/Weijiaqi2503408055) |
| 陆伊琳 | evelyn610520 |
| 于溪语 | [Ruirui-Sketch](https://github.com/Ruirui-Sketch) | 
| 赵奕佳 | [qtdmt0427-ship-it](https://github.com/qtdmt0427-ship-it) |
| 王天岑 | [wangtiancen0927](https://github.com/wangtiancen0927) |
| 王语嫣 | [wyy21](https://github.com/wyy21) |
| 杨纯淳 | [ychunch](https://github.com/ychunch) |
| 邢杜鑫 | [DDDDDD0108](https://github.com/DDDDDD0108) |
| 周爱凡 | [TangerineSeas](https://github.com/TangerineSeas)|
| 林玮辰 | [lwc-64](https://github.com/lwc-64) |
| 李可玥 | [HecateLEE](https://github.com/HecateLEE) |
| 王争帅 | — |
| 熊梓淇 |Xiong-zi-qi https://github.com/Xiong-zi-qi/-|
| 嘎松卓玛 | — |
| 贵桑德吉 | [gsdj18](https://github.com/gsdj18)|
| 张力文 | [alexwen111](https://github.com/alexwen111) |
| 王涛 | [wt192349](https://github.com/wt192349) |
| 俞楷锋 | — |
| 戴欣阳 | — |

---

### 相对老师原版的亮点（原版 vs 本次改造）

> **口径**：「原版」指教师发放的 [`DSDH-ar/ISAD@3f5cfca`](https://github.com/DSDH-ar/ISAD) 数字教材及课程组 v1.0 ClassFlow 静态原型；「本次改造」指本仓库的 ClassFlow 局域网服务器化版本（v2.0.8）。每条亮点均可在对应 D1–D8 文档与自动化测试 / 浏览器实测证据中复核。

| # | 对比维度 | 老师原版 / v1.0 | 本次改造（亮点） | 实际收益与证据 |
| --- | --- | --- | --- | --- |
| **1** | **通信架构** ⭐ | 公网云表 + 约 2 秒轮询 + 手工填写 GitHub PAT 上传 | **教师端电脑模拟局域网服务器**（Node.js 原生 `http`，零 npm 依赖）：REST + SSE 毫秒级推送、`eventId` 去重、`/api/sync?since` 断线补拉与降级提示 | 同一 Wi-Fi 内单源低延迟通信，**断外网也能完整开课**；消除 PAT 泄露面；见 `01-规划与可行性.md` §2、`03-总体设计.md` §4.1 |
| **2** | **身份与安全** ⭐ | 前端明文口令 `isad-teacher-2026` 直接比对，学生查看源码即可获得教师权限 | **一次性 6 位教师码（仅盐哈希落盘、明文不落盘）+ HMAC 短期令牌**；教师/学生令牌互斥；互动板块**教师端与学生端分两套界面**，五个板块共用同一身份条，**一处验证、处处生效**（含多标签页同步） | 前端源码与 `session.json` 均无明文口令；教师端只见发题/统计/弹幕隐藏，学生端只见加入/作答/发弹幕；见 `04-详细设计.md` §4.2、T18、`tests/evidence/modal-interact-teacher.png` / `modal-interact-student.png` |
| **3** | **教材嵌入与入口** ⭐ | 互动在独立网页，与教材阅读割裂 | **保留老师线上版绿色「CF ClassFlow ›」悬浮按钮与 `classflow-cloud.js` 同源层**；从教材首页逐级进入章节，点击按钮向左展开「名单 / 互动 / 弹幕 / 练习 / 云上传」五项横向菜单，每项弹出**同页独立弹窗**，不跳转页面 | 老师原有 `app.js` 原函数、`style.css`、`html教材/`、`isad_dt_chNN_read` 进度契约**一字未改**，仅在 `app.js` 末尾追加独立 IIFE；离线双击教材 HTML 静默降级 |
| **4** | **弹幕现场感** | 仅在互动列表 / 独立页显示，需切页查看 | **教材页实时飘屏弹幕**：收到新弹幕即自右向左飘过（5 泳道、随机配色、按字数定速），教师隐藏与弹幕弹窗开关同步联动；进入页面先记录最大事件号，历史弹幕不重播 | 学生边读教材边看课堂弹幕，无需打开任何弹窗；T14、`tests/evidence/danmaku-fly.png` |
| **5** | **新习题提醒与完成情况可视化** ⭐ | 发题后学生端无主动提醒；教师端统计维度单一 | 教师发布题目 → 学生端教材页右上角**弹出「有新的习题要完成」提醒卡片**（题干/选项数/分值、「立即作答」直达作答区，按学号+题号去重、提交后消失）；教师端新增**「完成情况总览」**：KPI 卡、每题完成率进度条图、选项分布与正确率、学生完成明细表，**随作答实时刷新** | 课堂节奏不再依赖口头通知，教师一眼掌握谁做完了、哪题卡住；明细不暴露个体所选选项（列级权限）；T19、`tests/evidence/new-question-alert.png` / `completion-chart.png` |
| **6** | **名单导入健壮性** | 缺少重复/非法学号与专业缺失校验，带「序号」列易误判 | 本地内置 `xlsx-lite.js`（CSV/TSV/JSON/XLSX 首表，不走 CDN）；自动忽略「序号」列，**重复学号与非法学号精确标出行号**、专业空白自动补「未填写」、给出成功/跳过汇总 | 满足 A1 四项验收；随包提供 30 条正常名单与 12 条异常样例（7 有效 / 5 跳过）；见 `05-实施成果/tests/samples/` |
| **7** | **过程化留痕与隐私脱敏** | 考勤状态散落浏览器 `localStorage`，换设备即丢失，无课堂过程归档 | **教师端过程化文件仓**：状态变更原子写盘，每场课生成 8 类归档文本与 `manifest.json`；事件流剔除标准答案与明文学号，统一 `pseudoId = HMAC-SHA256(salt, studentId)[:12]` 脱敏；公开仓库仅提交脱敏文件 | 课堂全过程可复盘、可审计，符合最小必要原则；见 `04-详细设计.md` §1.3、`07-部署交付.md` §1.2 |
| **8** | **公平性机制** | 无防重复作答与可复现随机点名 | **可复现随机点名**（种子 + 确定性 PRNG）、**首答锁定 / 重复作答 409**、答案列级隔离（`fetchAnswers()` 学生端恒定拒绝） | 见 `04-详细设计.md` §4.3、`05-实施成果/server/fairness.js` |
| **9** | **一键部署与自检** | 依赖 GitHub Pages / 云表，机房断网即停课 | `start.sh` / `start.bat` 一键启动并打印局域网 IP、学生入课堂码与一次性教师码；`lan-check.sh` / `lan-check.bat` 自检 IPv4、8080 监听与 `/api/health` | 教师端无需 `npm install` 或云数据库，学生扫码/输地址即加入；见 [`07-部署交付.md`](07-部署交付.md) §1.1 |

**一句话总结**：保留老师数字教材的全部原貌与契约，把「不可控的公网轮询原型」升级为「**断网可用、身份可信、实时飘屏、提醒到位、完成率可见、全过程可归档**」的局域网课堂互动系统。完整技术论证见 [`01-规划与可行性.md`](01-规划与可行性.md) ~ [`07-部署交付.md`](07-部署交付.md)，验证结果见 [`06-测试报告.md`](06-测试报告.md)（20 PASS / 0 FAIL，9 个真实缺陷已修复回归）。

---

## 期末上机增量改动说明（ClassFlow 局域网版）

本仓库以教师发放的 [`DSDH-ar/ISAD`](https://github.com/DSDH-ar/ISAD)（commit `3f5cfca`）为基线，**保留老师原有网页、样式、脚本与名单模板不变**，在其上做增量改动：

| 类型 | 文件 | 说明 |
| --- | --- | --- |
| 基线保留 | `index.html`、`app.js`（原函数）、`style.css`、`html教材/`、`pages/`、`选课名单.json`、`quiz.html` 等 | 一字未改，数字教材原有阅读与进度契约 `isad_dt_chNN_read` 完全保留 |
| 原位增量 | `app.js` 末尾追加独立 IIFE | 仅在教师端服务器同源打开时依次加载 `/classflow-cloud.js` 与 `/classflow-embed.js`，在每章教材页右下角还原教师线上版绿色「CF ClassFlow ›」悬浮按钮；离线静态打开时静默降级 |
| 同名改造版 | `classflow-cloud.js`、`classflow.js`、`xlsx-lite.js`（根目录） | 对应 v1.0 同名文件的局域网改造版，保留 `sendDanmaku` 等 8 个云端方法签名与名单解析入口 |
| 新增通信层 | `05-实施成果/server/` | 教师端电脑模拟局域网服务器：REST + SSE + 过程化文件仓，零第三方依赖 |
| 新增互动与控制台 | `05-实施成果/web/`、`05-实施成果/textbook-embed/` | 教师端控制台、名单校验、统计、教材嵌入组件（`/classflow-embed.js`） |
| 交付文档 | `01`–`08` 系列 md、`CHANGELOG.md` | 按信息系统生命周期完成 D1–D8 |

**启动与访问**：在 `05-实施成果/` 运行 `start.bat`（Windows）或 `./start.sh`（Linux/macOS）后：

- `/` → 老师原有数字教材门户（自动进入 `html教材/index.html`，右下角保留绿色「CF ClassFlow ›」悬浮按钮，点击后向左展开「名单 / 互动 / 弹幕 / 练习 / 云上传」横向菜单，每项在教材页弹出独立弹窗）
- `/classflow` → 教师端控制台（名单导入、考勤、发题、统计、归档）
- `/embed` → 课堂互动面板（随堂题、弹幕、答题）

详细验收与自检见 [`07-部署交付.md`](07-部署交付.md)。
