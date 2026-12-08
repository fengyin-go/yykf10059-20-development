# 巡检随手记

巡检员在厂区离线记录设备检查、隐患拍照和读数抄表，回到办公区后核对本机留存的巡检日志。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 巡检区域 | `area` | 巡检区域 | 区域编号、区域名称、所属厂区 |
| 巡检路线 | `route` | 巡检路线 | 路线名称、起始点位、终点点位 |
| 设备清册 | `equipment` | 设备 | 设备编号、设备名称、型号规格 |
| 签到记录 | `checkin` | 签到记录 | 签到时间、签到位点、巡检人员 |
| 读数抄表 | `reading` | 读数记录 | 抄表时间、仪表编号、当前读数 |
| 缺陷登记 | `defect` | 缺陷记录 | 发现时间、缺陷部位、严重等级 |
| 现场拍照 | `photo` | 照片索引 | 拍摄时间、拍摄对象、所在区域 |
| 温度记录 | `temp` | 温度记录 | 测量时间、测点位置、温度数值 |
| 振动检测 | `vibration` | 振动检测 | 检测时间、测点编号、振动值 |
| 润滑记录 | `lubrication` | 润滑记录 | 润滑时间、润滑点号、油脂型号 |
| 清洁记录 | `clean` | 清洁记录 | 清洁时间、清洁对象、清洁方式 |
| 备件核对 | `spare` | 备件核对 | 核对时间、备件编号、账面数量 |
| 工具借还 | `tool` | 工具借还 | 工具编号、借出时间、借出人员 |
| 随手笔记 | `note` | 随手笔记 | 记录时间、记录地点、简要描述 |
| 离线草稿 | `draft` | 离线草稿 | 草稿标题、创建时间、关联区域 |
| 日志复核 | `review` | 日志复核 | 记录编号、复核人员、复核意见 |
| 巡检日报 | `report` | 巡检日报 | 日报日期、巡检区域、异常项数 |
| 班次交接 | `handover` | 班次交接 | 交出人员、接班人员、未完成项 |
| 告警推送 | `alert` | 告警推送 | 告警级别、告警内容、涉及设备 |
| 巡检汇总 | `bundle` | 巡检汇总 | 汇总日期、覆盖区域、完成率 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `patrol-notes:entries` 这一项，或调用 `resetModule(模块)`。

## 工作台使用

移动入口 /desk/index.html。使用 HTTPS 或 localhost 首次在线打开。草稿存于 localStorage，确认的日志存于 IndexedDB。支持定位、离线重开及 JSON 导出，数据按设备及站点保留。

## 笔记转缺陷（一次办理）

随手笔记支持文字检索，并新增「待登记缺陷清单」把还需转为缺陷的笔记单独挑出，覆盖从手机筛选、办缺陷到取回原号的一次办理：

- 手机端：`/desk/index.html` 顶部「待登记缺陷清单」（领域内核 `public/desk/desk-core.js`，界面 `public/desk/flow.js`）。
- 办公端：路由 `/note-defect`（`src/views/NoteDefectView.vue` + `NoteDefectPanel.vue`），并内嵌在 `/note` 随手笔记工作台顶部。
- 先用**缺陷词**（如 泄漏、泵、异响、振动，也可手输任意故障文字）筛选笔记，再按**区域**搜索；默认范围为「未转办（待登记）」。同名笔记按**最近采集时间倒序**排列，身份以笔记稳定 key（`note:<id>`）区分，同题不同现场互不影响。
- 「领取」按笔记 key 落台账，重开筛选列表后只有被领取的那一条显示 `已领取` 标记，同题其他条目仍可办理。
- 「转办缺陷」在缺陷模块建档并生成 `DEFE-YYYYMMDD-###` 编号，受理结果回写笔记 `待办标记`/`缺陷编号`；转办按笔记 key **幂等**：同一笔记的两个搜索页、锁屏后旧页面重复提交，都只认首次缺陷号，不会重复建缺陷；其他现场的同名笔记可独立办理。
- 「取回原号」读取台账与缺陷受理台；受理有短暂回传时延，页面会轮询并在跨标签/跨页面（`storage` 事件 + BroadcastChannel）后自动刷新。
- 首次转办时固化**原文快照**（台账 `sourceText` 与笔记扩展字段 `转办原文快照`）；之后「补充说明」或现场补写只更新现行原文，「转办原文」随时可查回首次转办所用文字。
- 关联设备只写入 `关联设备编号` 并追加附注，**不会**把笔记移出待登记清单，也不会覆盖故障文字；同一条笔记同时有泵号和故障描述时，仍可用故障词检索到。
- 数据契约：业务行仍在 `localStorage` 的 `patrol-notes:entries`（`note`/`defect` 等模块），领取与转办台账在 `patrol-notes:note-flow:v1`；手机旧版 IndexedDB（`field-notebook-v1/observations`）的本机观察会自动并入清单。浏览器控制台可用 `window.NoteDeskFlow`（手机端）/ `window.NoteDefectFlow`（工作台端）调用同一套领域函数。

