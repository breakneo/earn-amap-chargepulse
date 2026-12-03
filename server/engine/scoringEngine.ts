/**
 * 充翼 · 新能源超充站核心时空选址与财务 ROI 决策算法引擎
 * 包含：
 * 1. 球面距离与多边形等时圈面积计算
 * 2. 夜间补能缺口指数、日间快充需求、竞品蓝海度与站型定位评分模型
 * 3. 多站点跨点去重净增覆盖率（对齐高德千舆 crowd_aggregate_profile 去重语义）
 * 4. 超充站单枪翻台率、日充电量、月现金流与回本周期财务测算模型
 */

import type {
  CandidateSiteAnalysis,
  DataSourceMode,
  FinancialConfig,
  FinancialMetrics,
  LngLat,
  NearbyPoi,
  NetworkDedupResult,
  SiteAudienceProfile,
  SiteScoreBreakdown,
} from '../../shared/types.js';

export const DEFAULT_FINANCIAL_CONFIG: FinancialConfig = {
  gunCount: 12,
  avgPowerKw: 120,
  serviceFeePerKwh: 0.65,
  monthlyOpex: 22000,
  capexTotal: 1080000,
};

/** 地球两点间 Haversine 球面距离（米） */
export function haversineMeters(a: LngLat, b: LngLat): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * GIS 等时圈轮廓平滑器（去刺猬尖刺 + Chaikin 圆滑细分）
 * - 真实路网等时圈按放射状采样主干道可达端点，原始顶点数多且在支路/断头路间存在尖锐凹角；
 * - 本函数通过 2 轮闭合高斯加权移动平均消除离散尖刺，再经 1 轮 Chaikin 切角平滑，
 *   保留路网各向异性延伸形态的同时，输出 Apple Maps / Mapbox 级别的顺滑驾车可达轮廓。
 */
export function smoothIsochronePolygon(polygon: LngLat[]): LngLat[] {
  if (!Array.isArray(polygon) || polygon.length < 4) return polygon;

  // 去掉闭合末尾与首点重合的冗余点
  let pts: LngLat[] = [];
  for (const p of polygon) {
    if (!Number.isFinite(p.lng) || !Number.isFinite(p.lat)) continue;
    const prev = pts[pts.length - 1];
    if (!prev || Math.abs(prev.lng - p.lng) > 1e-7 || Math.abs(prev.lat - p.lat) > 1e-7) {
      pts.push({ lng: p.lng, lat: p.lat });
    }
  }
  if (
    pts.length > 3 &&
    Math.abs(pts[0].lng - pts[pts.length - 1].lng) < 1e-6 &&
    Math.abs(pts[0].lat - pts[pts.length - 1].lat) < 1e-6
  ) {
    pts.pop();
  }
  if (pts.length < 4) return polygon;

  // 2 轮 5 点闭合高斯核平滑，柔和消除尖刺但保留主干道伸展方向
  const kernel = [0.12, 0.22, 0.32, 0.22, 0.12];
  for (let pass = 0; pass < 2; pass++) {
    const n = pts.length;
    const next: LngLat[] = new Array(n);
    for (let i = 0; i < n; i++) {
      let lng = 0;
      let lat = 0;
      for (let k = -2; k <= 2; k++) {
        const p = pts[(i + k + n) % n];
        const w = kernel[k + 2];
        lng += p.lng * w;
        lat += p.lat * w;
      }
      next[i] = { lng: Number(lng.toFixed(6)), lat: Number(lat.toFixed(6)) };
    }
    pts = next;
  }

  // 1 轮 Chaikin 切角平滑（高顶点时先均匀抽稀至 <=72 点避免过度膨胀）
  if (pts.length > 72) {
    const step = pts.length / 72;
    const sampled: LngLat[] = [];
    for (let i = 0; i < 72; i++) sampled.push(pts[Math.floor(i * step)]);
    pts = sampled;
  }
  const smooth: LngLat[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    smooth.push({
      lng: Number((a.lng * 0.75 + b.lng * 0.25).toFixed(6)),
      lat: Number((a.lat * 0.75 + b.lat * 0.25).toFixed(6)),
    });
    smooth.push({
      lng: Number((a.lng * 0.25 + b.lng * 0.75).toFixed(6)),
      lat: Number((a.lat * 0.25 + b.lat * 0.75).toFixed(6)),
    });
  }
  return smooth;
}

/** 根据经纬度多边形估算覆盖面积（平方公里，使用局部等距投影鞋带公式） */
export function computePolygonAreaKm2(polygon: LngLat[]): number {
  if (polygon.length < 3) return 0;
  const avgLatRad = (polygon.reduce((acc, p) => acc + p.lat, 0) / polygon.length) * (Math.PI / 180);
  const kmPerDegLat = 111.132;
  const kmPerDegLng = 111.32 * Math.cos(avgLatRad);

  let area = 0;
  for (let i = 0; i < polygon.length; i++) {
    const curr = polygon[i];
    const next = polygon[(i + 1) % polygon.length];
    const x1 = curr.lng * kmPerDegLng;
    const y1 = curr.lat * kmPerDegLat;
    const x2 = next.lng * kmPerDegLng;
    const y2 = next.lat * kmPerDegLat;
    area += x1 * y2 - x2 * y1;
  }
  return Number((Math.abs(area) / 2).toFixed(2));
}

/** 当未开启实时等时圈时，按路网非对称方向生成真实感驾车等时圈多边形（支持 5/10/15 分钟缩放） */
export function buildRealisticIsochronePolygon(
  center: LngLat,
  travelTimeMinutes: number,
  seedBias = 0
): LngLat[] {
  // 城市拥堵路网下驾车 10 分钟约 2.6km 半径，按时长平方根非线性外扩
  const baseRadiusKm = Math.max(0.8, 2.35 * Math.pow(travelTimeMinutes / 10, 0.85));
  const avgLatRad = (center.lat * Math.PI) / 180;
  const degPerKmLat = 1 / 111.132;
  const degPerKmLng = 1 / (111.32 * Math.cos(avgLatRad));

  const vertices = 24;
  const pts: LngLat[] = [];
  for (let i = 0; i < vertices; i++) {
    const theta = (i / vertices) * Math.PI * 2;
    // 模拟城市主干道沿东西/南北延伸与局部路网阻抗
    const roadAnisotropy =
      1 +
      0.19 * Math.cos(2 * theta + seedBias) +
      0.11 * Math.sin(3 * theta - seedBias * 1.3) +
      0.06 * Math.cos(5 * theta + seedBias * 0.7);
    const r = baseRadiusKm * roadAnisotropy;
    pts.push({
      lng: Number((center.lng + Math.cos(theta) * r * degPerKmLng).toFixed(6)),
      lat: Number((center.lat + Math.sin(theta) * r * degPerKmLat).toFixed(6)),
    });
  }
  return pts;
}

function clampScore(v: number): number {
  return Math.round(Math.max(0, Math.min(100, v)));
}

/** 计算单个候选地块的四维选址评分与站型裁决 */
export function evaluateSiteScores(params: {
  audience: SiteAudienceProfile;
  nearbyPois: NearbyPoi[];
  competitorFastGuns: number;
  competitorSlowGuns: number;
}): SiteScoreBreakdown {
  const { audience, nearbyPois, competitorFastGuns, competitorSlowGuns } = params;

  // 1. 夜间潜在补能需求 = 夜间常驻人群 × EV 渗透率 × 无私桩比例
  const nightDemandPool = audience.nightPopulation * audience.evPenetrationRate * audience.noHomeChargerRate;
  // 每把竞品慢充/快充夜间等效供给折算
  const effectiveSupply = Math.max(8, competitorFastGuns * 1.45 + competitorSlowGuns * 0.45);
  const nightDemandPerGun = nightDemandPool / effectiveSupply;
  const nightGapScore = clampScore(26 + Math.min(74, nightDemandPerGun * 0.14));

  // 2. 日间快充需求 = 日间商办/通勤到访规模 × EV 渗透率 × 商办活跃系数
  const officeMallCount = nearbyPois.filter((p) => p.category === 'office' || p.category === 'mall').length;
  const dayDemandPool = audience.dayPopulation * audience.evPenetrationRate * (0.35 + Math.min(0.25, officeMallCount * 0.04));
  const dayDemandPerFastGun = dayDemandPool / Math.max(6, competitorFastGuns);
  const dayFastChargeScore = clampScore(22 + Math.min(78, dayDemandPerFastGun * 0.095));

  // 3. 竞品蓝海友好度（周边快充枪越少得分越高）
  const competitionBlueOceanScore = clampScore(100 - competitorFastGuns * 1.15 - competitorSlowGuns * 0.28);

  // 4. 配套成熟度（停车场、商超、住宅、写字楼综合）
  const parkingCount = nearbyPois.filter((p) => p.category === 'parking' || p.category === 'mall').length;
  const residentialCount = nearbyPois.filter((p) => p.category === 'residential').length;
  const facilityMatchScore = clampScore(56 + parkingCount * 9 + residentialCount * 6 + officeMallCount * 5);

  // 综合权重：夜间补能缺口 38% + 日间快充 28% + 竞品蓝海 22% + 场地配套 12%
  const totalScore = clampScore(
    nightGapScore * 0.38 +
      dayFastChargeScore * 0.28 +
      competitionBlueOceanScore * 0.22 +
      facilityMatchScore * 0.12
  );

  const nightToDayRatio = Number(
    (audience.nightPopulation / Math.max(1, audience.dayPopulation)).toFixed(2)
  );

  let recommendedArchetype: SiteScoreBreakdown['recommendedArchetype'];
  if (totalScore < 62) {
    recommendedArchetype = '审慎观察点位';
  } else if (nightGapScore >= 76 && dayFastChargeScore >= 72) {
    recommendedArchetype = '日夜双峰旗舰超充站';
  } else if (nightToDayRatio >= 1.05 || nightGapScore >= dayFastChargeScore + 8) {
    recommendedArchetype = '夜间家充补盲站';
  } else {
    recommendedArchetype = '商办快充闪充站';
  }

  const riskAlerts: string[] = [];
  if (competitorFastGuns >= 42) {
    riskAlerts.push(`周边 2km 已有 ${competitorFastGuns} 把快充枪，价格战与分流风险偏高`);
  }
  if (audience.noHomeChargerRate < 0.36) {
    riskAlerts.push('周边社区私桩覆盖偏高，夜间低谷电价引流需配合错峰优惠');
  }
  if (nightToDayRatio < 0.65) {
    riskAlerts.push('夜间常驻回落明显，需强化工作日午间/晚高峰快充翻台效率');
  }
  if (riskAlerts.length === 0) {
    riskAlerts.push('核心指标健康，建议现场重点复核 10kV 变压器余量与出入口排队动线');
  }

  const verdictSummary =
    recommendedArchetype === '日夜双峰旗舰超充站'
      ? `日夜客流高度互补（夜间缺口 ${nightGapScore} / 日间快充 ${dayFastChargeScore}），周边竞品可控，建议优先配置 12–16 枪液冷超充 + 峰谷分时定价。`
      : recommendedArchetype === '夜间家充补盲站'
        ? `老旧/高密社区夜间无私桩缺口突出（潮汐比 ${nightToDayRatio}），适合以“夜间谷电包月 + 高性价比快充”快速锁定周边刚需车主。`
        : recommendedArchetype === '商办快充闪充站'
          ? `日间写字楼/网约车与商旅补能需求旺盛，建议重点打造 480kW 闪充与 30 分钟免费停车联动体验。`
          : `周边快充供给偏饱和或夜间常驻偏薄，建议作为备选点位或缩减初期建桩规模分期试投。`;

  return {
    totalScore,
    nightGapScore,
    dayFastChargeScore,
    competitionBlueOceanScore,
    facilityMatchScore,
    nightToDayRatio,
    recommendedArchetype,
    verdictSummary,
    riskAlerts,
  };
}

/** 测算超充站单枪日均充电量、翻台率与 CAPEX 回本周期 */
export function calculateFinancialMetrics(
  scores: SiteScoreBreakdown,
  audience: SiteAudienceProfile,
  partialConfig?: Partial<FinancialConfig>
): FinancialMetrics {
  const cfg: FinancialConfig = {
    gunCount: Math.max(2, Math.min(48, partialConfig?.gunCount ?? DEFAULT_FINANCIAL_CONFIG.gunCount)),
    avgPowerKw: Math.max(60, Math.min(480, partialConfig?.avgPowerKw ?? DEFAULT_FINANCIAL_CONFIG.avgPowerKw)),
    serviceFeePerKwh: Math.max(0.2, Math.min(1.5, partialConfig?.serviceFeePerKwh ?? DEFAULT_FINANCIAL_CONFIG.serviceFeePerKwh)),
    monthlyOpex: Math.max(3000, partialConfig?.monthlyOpex ?? DEFAULT_FINANCIAL_CONFIG.monthlyOpex),
    capexTotal: Math.max(150000, partialConfig?.capexTotal ?? DEFAULT_FINANCIAL_CONFIG.capexTotal),
  };

  // 单枪有效利用率（小时/天）：由选址综合分、潮汐均衡度与功率折减共同决定
  const utilizationFactor = 0.085 + (scores.totalScore / 100) * 0.145;
  const dualPeakBonus = scores.nightGapScore >= 72 && scores.dayFastChargeScore >= 70 ? 1.12 : 1.0;
  // 规模边际摊薄（枪数过多时单枪均值小幅下降）
  const scaleDamping = 1 / (1 + Math.max(0, cfg.gunCount - 12) * 0.014);
  // 价格弹性：服务费高于 0.70 元/度会抑制部分车主进站
  const priceElasticity = Math.max(0.68, Math.min(1.18, 1 - (cfg.serviceFeePerKwh - 0.65) * 0.55));

  // 实际输出功率按峰值功率 36% 等效（受电池充电曲线限制）
  const effectiveAvgKw = cfg.avgPowerKw * 0.36;
  const kwhPerGunPerDay = Math.round(
    effectiveAvgKw * 24 * utilizationFactor * dualPeakBonus * scaleDamping * priceElasticity * (0.88 + audience.evPenetrationRate * 0.5)
  );
  const dailyKwh = kwhPerGunPerDay * cfg.gunCount;
  // 平均单次补能约 36 kWh
  const dailyTurnoverPerGun = Number((kwhPerGunPerDay / 36).toFixed(1));
  const monthlyGrossRevenue = Math.round(dailyKwh * 30 * cfg.serviceFeePerKwh);
  const monthlyNetCashflow = monthlyGrossRevenue - cfg.monthlyOpex;
  const paybackMonths =
    monthlyNetCashflow > 0 ? Number((cfg.capexTotal / monthlyNetCashflow).toFixed(1)) : null;
  const annualRoiPercent = Number((((monthlyNetCashflow * 12) / cfg.capexTotal) * 100).toFixed(1));

  return {
    dailyKwh,
    kwhPerGunPerDay,
    dailyTurnoverPerGun,
    monthlyGrossRevenue,
    monthlyNetCashflow,
    paybackMonths,
    annualRoiPercent,
  };
}

/**
 * 跨站点多点去重合并覆盖率计算
 * 若接入千舆 crowd_aggregate_profile 实时返回，则直接使用实测去重总人群；
 * 否则基于候选站点等时圈空间距离与重叠几何面积严格推演跨站去重净增贡献，帮助运营商规避“客群重叠内耗”。
 */
export function computeNetworkDedup(
  sites: CandidateSiteAnalysis[],
  selectedIds: string[],
  options?: { liveDeduplicatedTotal?: number; sourceMode?: DataSourceMode }
): NetworkDedupResult {
  const picked = sites.filter((s) => selectedIds.includes(s.id));
  const activeSites = picked.length > 0 ? picked : sites.slice(0, Math.min(2, sites.length));

  // 按综合选址分降序作为建站先后顺序，计算逐站边际净增贡献
  const ordered = [...activeSites].sort((a, b) => b.scores.totalScore - a.scores.totalScore);

  const standaloneTotals = ordered.map((s) =>
    Math.round(s.audience.nightPopulation * 0.58 + s.audience.dayPopulation * 0.42)
  );
  const rawSumPopulation = standaloneTotals.reduce((a, b) => a + b, 0);

  const marginalContributions: NetworkDedupResult['marginalContributions'] = [];
  let runningDedup = 0;

  for (let i = 0; i < ordered.length; i++) {
    const curr = ordered[i];
    const standalone = standaloneTotals[i];
    if (i === 0) {
      runningDedup += standalone;
      marginalContributions.push({
        siteId: curr.id,
        siteName: curr.name,
        standalonePopulation: standalone,
        netAddedPopulation: standalone,
        overlapWithPreviousRatio: 0,
      });
      continue;
    }

    // 计算与之前已选站点的最小空间距离，推导等时圈重叠度
    let maxPairOverlap = 0;
    for (let j = 0; j < i; j++) {
      const prev = ordered[j];
      const distKm = haversineMeters(curr.location, prev.location) / 1000;
      const effRadiusKm = Math.sqrt(Math.max(1, (curr.isochroneAreaKm2 + prev.isochroneAreaKm2) / 2) / Math.PI);
      const ratio = Math.max(0, Math.min(0.68, 1 - distKm / (effRadiusKm * 2.05)));
      if (ratio > maxPairOverlap) maxPairOverlap = ratio;
    }

    const netAdded = Math.round(standalone * (1 - maxPairOverlap));
    runningDedup += netAdded;
    marginalContributions.push({
      siteId: curr.id,
      siteName: curr.name,
      standalonePopulation: standalone,
      netAddedPopulation: netAdded,
      overlapWithPreviousRatio: Number(maxPairOverlap.toFixed(3)),
    });
  }

  // 若千舆 crowd_aggregate_profile 返回了真实跨点去重规模，以实测值为准并等比校准边际贡献
  let deduplicatedPopulation = runningDedup;
  if (options?.liveDeduplicatedTotal && options.liveDeduplicatedTotal > 0) {
    deduplicatedPopulation = Math.min(rawSumPopulation, Math.round(options.liveDeduplicatedTotal));
    const scale = deduplicatedPopulation / Math.max(1, runningDedup);
    for (let i = 1; i < marginalContributions.length; i++) {
      marginalContributions[i].netAddedPopulation = Math.round(
        marginalContributions[i].netAddedPopulation * scale
      );
    }
  }

  const overlapPopulation = Math.max(0, rawSumPopulation - deduplicatedPopulation);
  const overlapRatio = rawSumPopulation > 0 ? Number((overlapPopulation / rawSumPopulation).toFixed(3)) : 0;
  const baseSingle = standaloneTotals[0] || 1;
  const netGainPercent = Number((((deduplicatedPopulation - baseSingle) / baseSingle) * 100).toFixed(1));

  const networkVerdict =
    ordered.length <= 1
      ? '当前仅选中 1 处候选地块；勾选 2–3 处站点即可激活千舆跨点位去重评估，测算联合净增覆盖率。'
      : overlapRatio <= 0.18
        ? `极佳互补组合！${ordered.length} 站联合去重覆盖 ${deduplicatedPopulation.toLocaleString()} 人，客群重叠率仅 ${(overlapRatio * 100).toFixed(1)}%，相比单站净增 +${netGainPercent}%，可同步立项。`
        : overlapRatio <= 0.34
          ? `中等重叠组合（重叠率 ${(overlapRatio * 100).toFixed(1)}%），净增覆盖 +${netGainPercent}%；建议按评分先后分期投建，并用差异化峰谷定价错位引流。`
          : `高重叠预警！站点间重叠率高达 ${(overlapRatio * 100).toFixed(1)}%，存在明显客群自相残杀风险，建议仅保留综合得分最高的主力站，替换其余高重叠点位。`;

  return {
    selectedSiteIds: ordered.map((s) => s.id),
    selectedSiteNames: ordered.map((s) => s.name),
    rawSumPopulation,
    deduplicatedPopulation,
    overlapPopulation,
    overlapRatio,
    netGainPercent,
    marginalContributions,
    networkVerdict,
    sourceMode: options?.sourceMode ?? (ordered[0]?.sourceMode ?? 'SHOWCASE_PRESET'),
  };
}
