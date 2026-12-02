/**
 * 充翼 · 新能源超充站与夜间补能缺口时空选址官
 * 前后端共享核心类型定义
 */

export type DataSourceMode = 'LIVE_QIANYU' | 'HYBRID_AMAP' | 'SHOWCASE_PRESET';

export type TimeLayerMode = 'combined' | 'night' | 'day';

export interface LngLat {
  lng: number;
  lat: number;
}

/** 竞品充电站或关键配套 POI */
export interface NearbyPoi {
  id: string;
  name: string;
  category: 'charger_fast' | 'charger_slow' | 'residential' | 'office' | 'mall' | 'parking';
  lng: number;
  lat: number;
  distanceMeters: number;
  gunCount?: number; // 估算或实测充电枪数
  powerKw?: number;  // 估算功率
  address?: string;
}

/** 人群画像单项占比 */
export interface ProfileBucket {
  label: string;
  ratio: number; // 0-1
}

/** 候选点位的人群与时空潮汐画像 */
export interface SiteAudienceProfile {
  /** 夜间常驻/活跃人群规模（22:00-07:00，对应家充缺口客群） */
  nightPopulation: number;
  /** 日间商办/通勤到访人群规模（09:00-18:00，对应快充刚需客群） */
  dayPopulation: number;
  /** 24 小时逐时相对负荷指数（长度 24，0-100） */
  hourlyCurve: number[];
  /** 年龄分布 */
  ageBuckets: ProfileBucket[];
  /** 性别分布 */
  sexBuckets: ProfileBucket[];
  /** 职业/场景画像分布 */
  occupationBuckets: ProfileBucket[];
  /** 新能源车主渗透率估算（0-1） */
  evPenetrationRate: number;
  /** 无固定私桩比例估算（0-1，老旧/高密小区更高） */
  noHomeChargerRate: number;
}

/** 财务与场站配置参数 */
export interface FinancialConfig {
  /** 超充枪数量（默认 12 把） */
  gunCount: number;
  /** 单枪平均输出功率 kW（默认 120 kW） */
  avgPowerKw: number;
  /** 充电服务费 元/kWh（默认 0.65 元/度） */
  serviceFeePerKwh: number;
  /** 月场地租金+运维成本（元/月，默认 22,000） */
  monthlyOpex: number;
  /** 建站总投入含电力增容 CAPEX（元，默认 1,080,000） */
  capexTotal: number;
}

/** 财务测算输出 */
export interface FinancialMetrics {
  /** 预计日均总充电量（kWh） */
  dailyKwh: number;
  /** 预计单枪日均充电量（kWh/枪/天） */
  kwhPerGunPerDay: number;
  /** 预计单枪日均翻台次数（次/枪/天） */
  dailyTurnoverPerGun: number;
  /** 月服务费毛收入（元） */
  monthlyGrossRevenue: number;
  /** 月净现金流（元） */
  monthlyNetCashflow: number;
  /** 预计回本周期（月，不可回本则为 null） */
  paybackMonths: number | null;
  /** 年化投资回报率 ROI（%） */
  annualRoiPercent: number;
}

/** 候选超充站评分拆解 */
export interface SiteScoreBreakdown {
  /** 综合选址推荐指数（0-100） */
  totalScore: number;
  /** 夜间补能缺口指数（0-100） */
  nightGapScore: number;
  /** 日间快充需求指数（0-100） */
  dayFastChargeScore: number;
  /** 竞品蓝海友好度（0-100，越高代表周边超充竞争越小） */
  competitionBlueOceanScore: number;
  /** 电网与场地配套成熟度（0-100） */
  facilityMatchScore: number;
  /** 夜间/日间潮汐比（>1.1 偏向夜间补能型，<0.85 偏向日间快充型） */
  nightToDayRatio: number;
  /** 推荐站型定位 */
  recommendedArchetype: '夜间家充补盲站' | '日夜双峰旗舰超充站' | '商办快充闪充站' | '审慎观察点位';
  /** 白话决策理由 */
  verdictSummary: string;
  /** 核心风险提示 */
  riskAlerts: string[];
}

/** 单个候选超充地块完整分析实体 */
export interface CandidateSiteAnalysis {
  id: string;
  name: string;
  address: string;
  district: string;
  poiId?: string;
  location: LngLat;
  /** 驾车等时圈时长（分钟） */
  travelTimeMinutes: number;
  /** 高德千舆 isochrone 返回或对齐的真实多边形坐标点集 */
  isochronePolygon: LngLat[];
  /** 等时圈覆盖面积估算（平方公里） */
  isochroneAreaKm2: number;
  /** 周边既有充电站及商办/社区配套 POI */
  nearbyPois: NearbyPoi[];
  /** 竞品快充桩总数 */
  competitorFastGuns: number;
  /** 竞品慢充桩总数 */
  competitorSlowGuns: number;
  /** 时空人群画像 */
  audience: SiteAudienceProfile;
  /** 选址多维评分 */
  scores: SiteScoreBreakdown;
  /** 财务 ROI 测算 */
  financials: FinancialMetrics;
  /** 数据来源标注 */
  sourceMode: DataSourceMode;
}

/** 跨站点多点去重合并覆盖评估（对应千舆 crowd_aggregate_profile） */
export interface NetworkDedupResult {
  selectedSiteIds: string[];
  selectedSiteNames: string[];
  /** 简单相加的原始覆盖人群（未去重） */
  rawSumPopulation: number;
  /** 千舆多地点合并去重后的净覆盖人群 */
  deduplicatedPopulation: number;
  /** 重叠人群规模 */
  overlapPopulation: number;
  /** 重叠损耗率（0-1） */
  overlapRatio: number;
  /** 相比单建首站的净增覆盖率（%） */
  netGainPercent: number;
  /** 逐站边际净增贡献 */
  marginalContributions: Array<{
    siteId: string;
    siteName: string;
    standalonePopulation: number;
    netAddedPopulation: number;
    overlapWithPreviousRatio: number;
  }>;
  /** 选址组合评价 */
  networkVerdict: string;
  sourceMode: DataSourceMode;
}

/** 高德算子调用轨迹与积分账本记录 */
export interface ToolTraceRecord {
  id: string;
  timestamp: string;
  provider: 'qianyu_openapi' | 'qianyu_mcp' | 'amap_mcp' | 'amap_jsapi' | 'local_cache';
  toolName: string;
  label: string;
  endpoint: string;
  creditsCost: number;
  durationMs: number;
  status: 'live_ok' | 'cache_hit' | 'preset_demo' | 'fallback';
  detail: string;
}

/** 城市战区完整分析包 */
export interface CityZoneAnalysis {
  zoneId: string;
  city: string;
  zoneName: string;
  description: string;
  center: LngLat;
  travelTimeMinutes: number;
  weatherSummary: string;
  sites: CandidateSiteAnalysis[];
  networkDedup: NetworkDedupResult;
  traces: ToolTraceRecord[];
  totalCreditsUsed: number;
  sourceMode: DataSourceMode;
  generatedAt: string;
}

/** 高德专属地图踏勘路线响应 */
export interface PersonalMapResponse {
  orgName: string;
  schemaUrl: string;
  amapUriUrl: string;
  qrCodeDataUrl: string;
  pointCount: number;
  creditsCost: number;
  sourceMode: DataSourceMode;
  points: Array<{
    order: number;
    name: string;
    lng: number;
    lat: number;
    score: number;
    archetype: string;
  }>;
}

/** 运行时可选覆盖密钥（仅内存使用，不落盘） */
export interface RuntimeKeyOverride {
  qianyuApiKey?: string;
  amapWebKey?: string;
  amapJsKey?: string;
  amapJsSecurityCode?: string;
}

/** 分析请求 */
export interface AnalyzeRequestPayload {
  city: string;
  zoneName?: string;
  travelTimeMinutes?: number;
  useLiveApi?: boolean;
  financialConfig?: Partial<FinancialConfig>;
  customSites?: Array<{
    name: string;
    address: string;
    lng?: number;
    lat?: number;
  }>;
  presetZoneId?: string;
  keys?: RuntimeKeyOverride;
}

/** 空间顾问对话请求与响应 */
export interface AgentChatRequest {
  message: string;
  zone: CityZoneAnalysis;
  selectedSiteId?: string;
  financialConfig: FinancialConfig;
}

export interface AgentChatResponse {
  reply: string;
  referencedSiteIds: string[];
  suggestedActions: string[];
  toolHighlights: string[];
}

export interface HealthStatusResponse {
  ok: boolean;
  appName: string;
  version: string;
  capabilities: {
    qianyuOpenApiConfigured: boolean;
    amapWebMcpConfigured: boolean;
    amapJsApiConfigured: boolean;
    amapJsKey?: string;
    amapJsSecurityCode?: string;
  };
  sessionCreditsUsed: number;
  cacheEntries: number;
  supportedQianyuOperators: Array<{
    code: string;
    name: string;
    endpoint: string;
    unitCredits: number;
  }>;
}
