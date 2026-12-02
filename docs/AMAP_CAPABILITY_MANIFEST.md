# 充翼（ChargePulse AI）高德开放平台与高德千舆逐项能力调用清单

本清单对应 2026 高德空间智能开发者大赛「探图者计划」形式 B 作品方案要求，逐项列明本应用所集成的高德空间智能能力、接口路径、调用场景与代码落点。

| 序号 | 所属平台/协议 | 能力/算子名称 | 接口路径 / 工具名 | 本应用业务场景与作用 | 代码落点 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | 高德千舆 OpenAPI / MCP | 路网等时圈（`isochrone`） | `POST /rest/api/qianyu/task/submit/isochrone` | 计算候选超充站 5/10/15 分钟驾车真实路网可达多边形（`transportModeCode=5`, `excludeWater=true`），用于地图渲染并直传下游客群围栏 | `server/clients/qianyuClient.ts` |
| 2 | 高德千舆 OpenAPI / MCP | 单地点客群画像（`single_location_profile`） | `POST /rest/api/qianyu/task/submit/traffic-profile` | 以等时圈多边形作为围栏，提取近 7 天（截止 T-2）到访人群规模与性别/年龄/职业画像，识别日夜补能刚需 | `server/clients/qianyuClient.ts` |
| 3 | 高德千舆 OpenAPI / MCP | 多地点合并去重画像（`crowd_aggregate_profile`） | `POST /rest/api/qianyu/task/submit/crowd-profile` | 传入多个候选地块围栏与夜间时段（`dailyStartHour=22`, `dailyEndHour=7`），跨点去重测算联合覆盖人群与重叠损耗率 | `server/clients/qianyuClient.ts` |
| 4 | 高德千舆 OpenAPI | 异步任务状态与结果查询 | `GET /rest/api/qianyu/task/status` & `task/result` | 0 积分轮询异步空间计算任务状态并拉取结构化结果，同时落入 30 分钟结果缓存节省参赛积分 | `server/clients/qianyuClient.ts` |
| 5 | 高德千舆 OpenAPI | 个人专属地图与二维码（`personal_map`） | `POST /rest/api/qianyu/lbs/personal-map` | 将优选超充地块按评分排序打包为高德 App 专属踏勘地图链接与扫码二维码，实现线上决策到线下踏勘闭环 | `server/engine/orchestrator.ts` |
| 6 | 高德千舆 OpenAPI | 地理编码与关键词搜索 | `POST /rest/api/qianyu/lbs/geo` & `lbs/text-search` | 将用户自定义输入的任意城市候选地块地址解析为精准 GCJ-02 坐标 | `server/clients/qianyuClient.ts` |
| 7 | 高德开放平台标准 MCP | 周边搜索（`maps_around_search`） | `https://mcp.amap.com/mcp` (`tools/call`) | 扫描候选地块周边 2km 既有公共快充/慢充竞品站密度，计算竞品蓝海友好度与价格战风险 | `server/clients/amapMcpClient.ts` |
| 8 | 高德开放平台标准 MCP | 地理编码（`maps_geo`） | `https://mcp.amap.com/mcp` (`tools/call`) | 辅助任意城市自定义地址坐标解析，支持与 WebService REST 双通道自动回退 | `server/clients/amapMcpClient.ts` |
| 9 | 高德开放平台标准 MCP | 城市实时天气（`maps_weather`） | `https://mcp.amap.com/mcp` (`tools/call`) | 实时接入目标城市气温与天气工况，提示低温/雨雪对新能源续航衰减与快充频次的影响 | `server/clients/amapMcpClient.ts` |
| 10 | 高德地图 JS API 2.0 | 3D 暗黑矢量地图与多边形覆盖物 | `https://webapi.amap.com/maps?v=2.0` | 在配置前端 JS Key 后启用 3D 俯仰城市底图、发光等时圈多边形与站点评分标牌（未配置时自动降级为内置 GCJ-02 交互矢量视窗） | `src/components/SpatialMapCanvas.tsx` |
