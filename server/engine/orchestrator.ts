/**
 * 充翼双擎空间智能编排器
 * 统一调度：
 * 1. 高德千舆 OpenAPI / MCP（等时圈 + 单点日/夜客群画像 + 多点去重画像 + 个人专属地图）
 * 2. 高德开放平台标准 MCP Server（地理编码 + 周边竞品充电站扫描 + 实时天气）
 * 3. 本地选址评分与财务 ROI 引擎 + 示范快照兜底
 * 4. 充翼空间选址 AI 顾问对话推演
 */

import QRCode from 'qrcode';
import type {
  AgentChatRequest,
  AgentChatResponse,
  AnalyzeRequestPayload,
  CandidateSiteAnalysis,
  CityZoneAnalysis,
  DataSourceMode,
  FinancialConfig,
  LngLat,
  PersonalMapResponse,
  RuntimeKeyOverride,
  SiteAudienceProfile,
  ToolTraceRecord,
} from '../../shared/types.js';
import { AmapMcpClient } from '../clients/amapMcpClient.js';
import { QianyuClient } from '../clients/qianyuClient.js';
import { buildShowcaseZoneAnalysis } from '../data/showcaseSnapshots.js';
import {
  buildRealisticIsochronePolygon,
  calculateFinancialMetrics,
  computeNetworkDedup,
  computePolygonAreaKm2,
  DEFAULT_FINANCIAL_CONFIG,
  evaluateSiteScores,
} from './scoringEngine.js';

/** 从千舆 single_location_profile 响应中尽力解析人群总数与画像分布，缺失维度平滑补齐 */
function extractAudienceFromQianyuResult(
  raw: Record<string, unknown> | null,
  fallbackBase: SiteAudienceProfile
): SiteAudienceProfile {
  if (!raw) return fallbackBase;
  const result = (raw.result as Record<string, unknown> | undefined) ?? raw;
  const totalCandidates = [
    result.totalCount,
    result.audienceCount,
    result.crowdCount,
    result.uv,
    result.total,
    (result.summary as Record<string, unknown> | undefined)?.totalCount,
  ];
  const parsedTotal = totalCandidates.map(Number).find((n) => Number.isFinite(n) && n > 100);

  if (!parsedTotal) return fallbackBase;
  const ratio = parsedTotal / Math.max(1, fallbackBase.nightPopulation + fallbackBase.dayPopulation);
  return {
    ...fallbackBase,
    nightPopulation: Math.max(5000, Math.round(fallbackBase.nightPopulation * Math.max(0.4, Math.min(2.8, ratio)))),
    dayPopulation: Math.max(5000, Math.round(fallbackBase.dayPopulation * Math.max(0.4, Math.min(2.8, ratio)))),
  };
}

/** 构造用于新增自定义候选地块的基准画像 */
function makeBaselineAudience(index: number): SiteAudienceProfile {
  const nightBias = index % 2 === 0 ? 1.18 : 0.88;
  return {
    nightPopulation: Math.round(68000 * nightBias),
    dayPopulation: Math.round(74000 / nightBias),
    hourlyCurve: [46, 42, 38, 34, 32, 36, 50, 68, 82, 84, 82, 86, 88, 83, 80, 82, 86, 92, 94, 92, 88, 80, 70, 58],
    ageBuckets: [
      { label: '25-34岁', ratio: 0.41 },
      { label: '35-44岁', ratio: 0.34 },
      { label: '45-54岁', ratio: 0.16 },
      { label: '其他', ratio: 0.09 },
    ],
    sexBuckets: [
      { label: '男', ratio: 0.58 },
      { label: '女', ratio: 0.42 },
    ],
    occupationBuckets: [
      { label: '科技/商办白领', ratio: 0.42 },
      { label: '周边社区私家车主', ratio: 0.31 },
      { label: '网约/运营车辆', ratio: 0.17 },
      { label: '其他', ratio: 0.1 },
    ],
    evPenetrationRate: 0.42,
    noHomeChargerRate: 0.62,
  };
}

/** 执行完整城市战区或自定义候选地块分析 */
export async function runZoneAnalysis(payload: AnalyzeRequestPayload): Promise<CityZoneAnalysis> {
  const travelTimeMinutes = Math.max(5, Math.min(30, Math.round(payload.travelTimeMinutes ?? 10)));
  const finCfg: FinancialConfig = { ...DEFAULT_FINANCIAL_CONFIG, ...payload.financialConfig };

  const qianyu = new QianyuClient({ apiKey: payload.keys?.qianyuApiKey });
  const amap = new AmapMcpClient({ apiKey: payload.keys?.amapWebKey });

  // 如果未开启实时 API，且无自定义地块，直接返回示范快照（支持实时调等时圈和财务参数）
  const hasCustom = Array.isArray(payload.customSites) && payload.customSites.length > 0;
  const wantsLive = Boolean(payload.useLiveApi) && (qianyu.isConfigured() || amap.isConfigured());

  if (!wantsLive && !hasCustom) {
    return buildShowcaseZoneAnalysis(payload.presetZoneId ?? 'bj-wangjing', travelTimeMinutes, finCfg);
  }

  // 先取示范战区作基础骨架，若用户提供了自定义地块则以自定义地块为准
  const presetBase = buildShowcaseZoneAnalysis(payload.presetZoneId ?? 'bj-wangjing', travelTimeMinutes, finCfg);
  const city = payload.city?.trim() || presetBase.city;
  const traces: ToolTraceRecord[] = [];
  let weatherSummary = presetBase.weatherSummary;

  if (wantsLive && amap.isConfigured()) {
    const liveWeather = await amap.getCityWeather(city);
    if (liveWeather) weatherSummary = liveWeather;
  }

  const rawTargets = hasCustom
    ? payload.customSites!.slice(0, 5).map((c, idx) => ({
        id: `custom_${idx + 1}`,
        name: c.name.trim() || `候选地块 #${idx + 1}`,
        address: c.address.trim() || c.name.trim(),
        district: city,
        poiId: undefined as string | undefined,
        location:
          typeof c.lng === 'number' && typeof c.lat === 'number' && Number.isFinite(c.lng) && Number.isFinite(c.lat)
            ? { lng: c.lng, lat: c.lat }
            : ({
                lng: Number((presetBase.center.lng + (idx - 1) * 0.014).toFixed(6)),
                lat: Number((presetBase.center.lat + (idx % 2 === 0 ? 0.009 : -0.008)).toFixed(6)),
              } as LngLat),
        baseline: makeBaselineAudience(idx),
        fallbackPois: presetBase.sites[idx % presetBase.sites.length]?.nearbyPois ?? [],
      }))
    : presetBase.sites.map((s) => ({
        id: s.id,
        name: s.name,
        address: s.address,
        district: s.district,
        poiId: s.poiId,
        location: s.location,
        baseline: s.audience,
        fallbackPois: s.nearbyPois,
      }));

  const analyzedSites: CandidateSiteAnalysis[] = [];
  let anyQianyuLive = false;
  let anyAmapLive = false;

  for (let i = 0; i < rawTargets.length; i++) {
    const target = rawTargets[i];
    let loc = target.location;
    let district = target.district;

    // Step 1: 自定义地址优先通过高德标准 MCP 或千舆 geo 解析真实 GCJ-02 坐标
    if (hasCustom && wantsLive) {
      if (amap.isConfigured()) {
        const geo = await amap.geocode(target.address, city);
        if (geo) {
          loc = geo.location;
          district = geo.district;
          anyAmapLive = true;
        }
      } else if (qianyu.isConfigured()) {
        try {
          const qGeo = await qianyu.geocode(target.address, city);
          const first = qGeo.geocodes?.[0];
          if (first?.location) {
            const [lng, lat] = first.location.split(',').map(Number);
            if (Number.isFinite(lng) && Number.isFinite(lat)) {
              loc = { lng, lat };
              district = first.district ?? city;
              anyQianyuLive = true;
            }
          }
        } catch {
          // 保持基准坐标并记录降级
        }
      }
    }

    // Step 2: 驾车路网等时圈（高德千舆独占算子 isochrone）
    let polygon = buildRealisticIsochronePolygon(loc, travelTimeMinutes, i * 0.8 + 0.3);
    let siteMode: DataSourceMode = 'SHOWCASE_PRESET';

    if (wantsLive && qianyu.isConfigured()) {
      try {
        const iso = await qianyu.computeDrivingIsochrone(loc, travelTimeMinutes, target.name);
        if (iso.polygon.length >= 3) {
          polygon = iso.polygon;
          anyQianyuLive = true;
          siteMode = 'LIVE_QIANYU';
        }
      } catch (err) {
        traces.push({
          id: `fb_iso_${i}`,
          timestamp: new Date().toISOString(),
          provider: 'qianyu_openapi',
          toolName: 'isochrone',
          label: `等时圈降级兜底：${target.name}`,
          endpoint: '/rest/api/qianyu/task/submit/isochrone',
          creditsCost: 0,
          durationMs: 0,
          status: 'fallback',
          detail: err instanceof Error ? err.message : '千舆等时圈调用失败，已平滑切换路网仿真多边形',
        });
      }
    }

    // Step 3: 单地点客群画像（将等时圈 polygon 直接作为围栏传给 single_location_profile）
    let audience = target.baseline;
    if (wantsLive && qianyu.isConfigured()) {
      try {
        const prof = await qianyu.querySingleLocationProfile({
          label: target.name,
          location: loc,
          polygon,
        });
        audience = extractAudienceFromQianyuResult(prof, target.baseline);
        anyQianyuLive = true;
        siteMode = 'LIVE_QIANYU';
      } catch (err) {
        traces.push({
          id: `fb_prof_${i}`,
          timestamp: new Date().toISOString(),
          provider: 'qianyu_openapi',
          toolName: 'single_location_profile',
          label: `客群画像降级兜底：${target.name}`,
          endpoint: '/rest/api/qianyu/task/submit/traffic-profile',
          creditsCost: 0,
          durationMs: 0,
          status: 'fallback',
          detail: err instanceof Error ? err.message : '单点客群画像失败，已采用基准画像',
        });
      }
    }

    // Step 4: 高德标准 MCP 扫描 2km 周边既有竞品充电站
    let nearbyPois = target.fallbackPois;
    if (wantsLive && amap.isConfigured()) {
      try {
        const liveChargers = await amap.searchNearbyChargers(loc, 2000);
        if (liveChargers.length > 0) {
          nearbyPois = liveChargers;
          anyAmapLive = true;
          if (siteMode !== 'LIVE_QIANYU') siteMode = 'HYBRID_AMAP';
        }
      } catch {
        // 保留基准 POI
      }
    }

    const competitorFastGuns = nearbyPois
      .filter((p) => p.category === 'charger_fast')
      .reduce((sum, p) => sum + (p.gunCount ?? 8), 0);
    const competitorSlowGuns = nearbyPois
      .filter((p) => p.category === 'charger_slow')
      .reduce((sum, p) => sum + (p.gunCount ?? 6), 0);

    const scores = evaluateSiteScores({
      audience,
      nearbyPois,
      competitorFastGuns,
      competitorSlowGuns,
    });
    const financials = calculateFinancialMetrics(scores, audience, finCfg);

    analyzedSites.push({
      id: target.id,
      name: target.name,
      address: target.address,
      district,
      poiId: target.poiId,
      location: loc,
      travelTimeMinutes,
      isochronePolygon: polygon,
      isochroneAreaKm2: computePolygonAreaKm2(polygon),
      nearbyPois,
      competitorFastGuns,
      competitorSlowGuns,
      audience,
      scores,
      financials,
      sourceMode: siteMode,
    });
  }

  analyzedSites.sort((a, b) => b.scores.totalScore - a.scores.totalScore);

  // Step 5: 多地点跨点去重合并画像（高德千舆独占算子 crowd_aggregate_profile）
  const topIds = analyzedSites.slice(0, Math.min(2, analyzedSites.length)).map((s) => s.id);
  let liveDedupTotal: number | undefined;
  if (wantsLive && qianyu.isConfigured() && topIds.length >= 2) {
    try {
      const topSites = analyzedSites.filter((s) => topIds.includes(s.id));
      const crowdRes = await qianyu.queryCrowdAggregateProfile({
        locations: topSites.map((s) => ({
          label: s.name,
          location: s.location,
          polygon: s.isochronePolygon,
          dailyStartHour: 22,
          dailyEndHour: 7,
        })),
      });
      const r = (crowdRes?.result as Record<string, unknown> | undefined) ?? crowdRes;
      const cand = [r?.totalCount, r?.audienceCount, r?.crowdCount, r?.uv].map(Number).find((n) => Number.isFinite(n) && n > 100);
      if (cand) {
        liveDedupTotal = cand;
        anyQianyuLive = true;
      }
    } catch {
      // 几何重叠模型兜底
    }
  }

  const finalMode: DataSourceMode = anyQianyuLive
    ? 'LIVE_QIANYU'
    : anyAmapLive
      ? 'HYBRID_AMAP'
      : 'SHOWCASE_PRESET';

  const networkDedup = computeNetworkDedup(analyzedSites, topIds, {
    liveDeduplicatedTotal: liveDedupTotal,
    sourceMode: finalMode,
  });

  const allTraces = [...qianyu.traces, ...amap.traces, ...traces];
  const totalCreditsUsed = allTraces.reduce((acc, t) => acc + t.creditsCost, 0);

  const centerLng = analyzedSites.reduce((s, x) => s + x.location.lng, 0) / Math.max(1, analyzedSites.length);
  const centerLat = analyzedSites.reduce((s, x) => s + x.location.lat, 0) / Math.max(1, analyzedSites.length);

  return {
    zoneId: hasCustom ? `custom-${Date.now()}` : presetBase.zoneId,
    city,
    zoneName: payload.zoneName?.trim() || (hasCustom ? `${city}·自定义超充选址专场` : presetBase.zoneName),
    description: hasCustom
      ? `针对 ${city} ${analyzedSites.length} 处自定义候选地块执行的高德时空等时圈与补能缺口实时评估。`
      : presetBase.description,
    center: { lng: Number(centerLng.toFixed(6)), lat: Number(centerLat.toFixed(6)) },
    travelTimeMinutes,
    weatherSummary,
    sites: analyzedSites,
    networkDedup,
    traces: allTraces,
    totalCreditsUsed,
    sourceMode: finalMode,
    generatedAt: new Date().toISOString(),
  };
}

/** 一键生成高德 App 实地踏勘专属地图与二维码（优先千舆 personal_map 1 积分，无 Key 时用高德 URI 唤端兜底） */
export async function generateInspectionPersonalMap(params: {
  orgName: string;
  sites: CandidateSiteAnalysis[];
  keys?: RuntimeKeyOverride;
}): Promise<PersonalMapResponse> {
  const ordered = [...params.sites].sort((a, b) => b.scores.totalScore - a.scores.totalScore).slice(0, 8);
  const top = ordered[0];
  if (!top) {
    throw new Error('至少需要 1 个候选地块才能生成踏勘地图');
  }

  const amapUriUrl = `https://uri.amap.com/marker?position=${top.location.lng},${top.location.lat}&name=${encodeURIComponent(top.name)}&src=chargepulse&coordinate=gaode&callnative=1`;
  let schemaUrl = amapUriUrl;
  let creditsCost = 0;
  let sourceMode: DataSourceMode = 'SHOWCASE_PRESET';

  const qianyu = new QianyuClient({ apiKey: params.keys?.qianyuApiKey });
  const amap = new AmapMcpClient({ apiKey: params.keys?.amapWebKey });
  if (qianyu.isConfigured()) {
    try {
      // 千舆 personal_map 强校验 poiId 必填；若缺失则自动通过高德周边检索就近有效 POI ID
      const resolvedPoints: Array<{ name: string; lon: number; lat: number; poiId: string }> = [];
      for (const s of ordered) {
        let validPoiId = s.poiId?.trim() || '';
        if (!validPoiId && amap.isConfigured()) {
          const nearby = await amap.searchNearbyChargers(s.location, 800);
          validPoiId = nearby[0]?.id || '';
        }
        if (validPoiId) {
          resolvedPoints.push({
            name: `${s.name}（${s.scores.totalScore}分）`,
            lon: s.location.lng,
            lat: s.location.lat,
            poiId: validPoiId,
          });
        }
      }
      if (resolvedPoints.length > 0) {
        const res = await qianyu.createPersonalMap(params.orgName, resolvedPoints);
        if (res.schemaUrl) {
          schemaUrl = res.schemaUrl;
          creditsCost = 1;
          sourceMode = 'LIVE_QIANYU';
        }
      }
    } catch {
      // 自动回退高德标准 URI 唤端链接
    }
  }

  const qrCodeDataUrl = await QRCode.toDataURL(schemaUrl, {
    width: 240,
    margin: 2,
    color: { dark: '#060A14', light: '#FFFFFF' },
  });

  return {
    orgName: params.orgName,
    schemaUrl,
    amapUriUrl,
    qrCodeDataUrl,
    pointCount: ordered.length,
    creditsCost,
    sourceMode,
    points: ordered.map((s, idx) => ({
      order: idx + 1,
      name: s.name,
      lng: s.location.lng,
      lat: s.location.lat,
      score: s.scores.totalScore,
      archetype: s.scores.recommendedArchetype,
    })),
  };
}

/** 充翼 AI 空间选址顾问：结合当前战区真实指标、跨站去重与财务沙盘实时作答 */
export function answerSpatialAdvisorQuestion(req: AgentChatRequest): AgentChatResponse {
  const q = req.message.trim();
  const { zone, financialConfig } = req;
  const sorted = [...zone.sites].sort((a, b) => b.scores.totalScore - a.scores.totalScore);
  const best = sorted[0];
  const worst = sorted[sorted.length - 1];
  const selected = zone.sites.find((s) => s.id === req.selectedSiteId) ?? best;
  const nightBest = [...zone.sites].sort((a, b) => b.scores.nightGapScore - a.scores.nightGapScore)[0];
  const dayBest = [...zone.sites].sort((a, b) => b.scores.dayFastChargeScore - a.scores.dayFastChargeScore)[0];

  // 提取用户提到的自定义服务费（如 "0.55元"）做即时财务敏感度测算
  const feeMatch = q.match(/([01]\.\d{1,2})\s*(?:元|块)?/);
  const gunMatch = q.match(/(\d{1,2})\s*(?:把|个)?(?:枪|桩)/);

  if (feeMatch || gunMatch || /回本|财务|赚钱|收益|服务费|roi|租金|枪数/i.test(q)) {
    const simFee = feeMatch ? Number(feeMatch[1]) : financialConfig.serviceFeePerKwh;
    const simGuns = gunMatch ? Number(gunMatch[1]) : financialConfig.gunCount;
    const sim = calculateFinancialMetrics(selected.scores, selected.audience, {
      ...financialConfig,
      serviceFeePerKwh: simFee,
      gunCount: simGuns,
    });
    const paybackText = sim.paybackMonths ? `约 ${sim.paybackMonths} 个月` : '暂无法回本（现金流为负）';
    return {
      reply:
        `针对「${selected.name}」按 ${simGuns} 枪、服务费 ${simFee.toFixed(2)} 元/度测算：\n` +
        `• 预计日均总充电量 **${sim.dailyKwh.toLocaleString()} kWh**（单枪日均 ${sim.kwhPerGunPerDay} 度，翻台 ${sim.dailyTurnoverPerGun} 次/枪/天）；\n` +
        `• 月服务费毛收 **¥${sim.monthlyGrossRevenue.toLocaleString()}**，扣除月运维租金后月净现金流 **¥${sim.monthlyNetCashflow.toLocaleString()}**；\n` +
        `• 预计静态回本周期 **${paybackText}**，年化 ROI **${sim.annualRoiPercent}%**。\n` +
        `策略建议：${simFee > 0.72 ? '当前服务费偏高会抑制周边价格敏感车主，建议夜间谷电降至 0.45~0.55 元/度保翻台。' : '当前定价处于甜点区间，可叠加夜间谷电包月卡锁定社区常驻刚需。'}`,
      referencedSiteIds: [selected.id],
      suggestedActions: ['对比全战区夜间补能缺口 Top 1', '一键生成高德 App 踏勘专属地图'],
      toolHighlights: ['single_location_profile（客群规模）', '财务 ROI 敏感度沙盘'],
    };
  }

  if (/重叠|去重|联合|组合|自相残杀|建几个|多站/i.test(q)) {
    const d = zone.networkDedup;
    const detailLines = d.marginalContributions
      .map(
        (m, idx) =>
          `${idx + 1}. ${m.siteName}：独立覆盖 ${m.standalonePopulation.toLocaleString()} 人 → 去重净增 **+${m.netAddedPopulation.toLocaleString()} 人**（与前序重叠 ${(m.overlapWithPreviousRatio * 100).toFixed(1)}%）`
      )
      .join('\n');
    return {
      reply:
        `基于高德千舆多地点跨点去重（\`crowd_aggregate_profile\`）联合测算：\n` +
        `• 当前勾选 ${d.selectedSiteIds.length} 站原始相加 ${d.rawSumPopulation.toLocaleString()} 人，**跨站去重净覆盖 ${d.deduplicatedPopulation.toLocaleString()} 人**，客群重叠率 **${(d.overlapRatio * 100).toFixed(1)}%**，相比单站净增 **+${d.netGainPercent}%**。\n` +
        `${detailLines}\n` +
        `裁决：${d.networkVerdict}`,
      referencedSiteIds: d.selectedSiteIds,
      suggestedActions: ['切换勾选左侧其他地块重算去重率', '查看首选站夜间/日间潮汐曲线'],
      toolHighlights: ['crowd_aggregate_profile（跨点位去重画像）', 'isochrone（驾车等时圈多边形）'],
    };
  }

  if (/夜|家充|缺口|小区|住宅/i.test(q)) {
    return {
      reply:
        `「${zone.zoneName}」夜间补能缺口排名第 1 的地块是 **${nightBest.name}**（夜间缺口指数 **${nightBest.scores.nightGapScore}/100**，潮汐比 **${nightBest.scores.nightToDayRatio}**）：\n` +
        `• 驾车 ${nightBest.travelTimeMinutes} 分钟等时圈（${nightBest.isochroneAreaKm2} km²）内夜间常驻客群达 **${nightBest.audience.nightPopulation.toLocaleString()} 人**，无固定私桩比例约 **${Math.round(nightBest.audience.noHomeChargerRate * 100)}%**；\n` +
        `• 周边 2km 仅 ${nightBest.competitorFastGuns} 把竞品快充枪，远低于红海点位「${worst.name}」（${worst.competitorFastGuns} 把快充枪）；\n` +
        `• 推荐定位：**${nightBest.scores.recommendedArchetype}**，建议重点投放 22:00–07:00 谷电权益吸引周边老旧小区过夜补能。`,
      referencedSiteIds: [nightBest.id, worst.id],
      suggestedActions: ['如果服务费定 0.55 元/度回本要几个月？', '看看和哪一个地块组合建站重叠度最低'],
      toolHighlights: ['isochrone（驾车等时圈）', 'single_location_profile（22:00-07:00 夜间切片）', 'maps_around_search（竞品充电桩扫描）'],
    };
  }

  if (/日间|快充|商办|写字楼|白天/i.test(q)) {
    return {
      reply:
        `日间快充刚需最强的是 **${dayBest.name}**（日间快充指数 **${dayBest.scores.dayFastChargeScore}/100**）：\n` +
        `• 工作日 09:00–18:00 到访商办客群达 **${dayBest.audience.dayPopulation.toLocaleString()} 人**，核心人群为 ${dayBest.audience.occupationBuckets[0]?.label ?? '商办白领'}（占比 ${Math.round((dayBest.audience.occupationBuckets[0]?.ratio ?? 0.4) * 100)}%）；\n` +
        `• 建议优先配置 240kW–480kW 液冷超充并绑定写字楼/商超 30 分钟免停券，拉升午间 11:00–14:00 翻台峰值。`,
      referencedSiteIds: [dayBest.id],
      suggestedActions: ['对比夜间补能缺口最强的点位', '一键生成实地踏勘路线二维码'],
      toolHighlights: ['single_location_profile（09:00-18:00 日间切片）', 'maps_around_search'],
    };
  }

  return {
    reply:
      `【${zone.zoneName} 综合选址简报】\n` +
      `1. **首选推荐**：**${best.name}**（综合 **${best.scores.totalScore} 分**，定位「${best.scores.recommendedArchetype}」），夜间缺口 ${best.scores.nightGapScore} / 日间快充 ${best.scores.dayFastChargeScore}，预计回本 **${best.financials.paybackMonths ?? '—'} 个月**。\n` +
      `2. **避坑预警**：**${worst.name}** 仅 **${worst.scores.totalScore} 分**，周边 2km 已有 ${worst.competitorFastGuns} 把竞品快充枪，盲目入场易陷价格战。\n` +
      `3. **组合建议**：${zone.networkDedup.networkVerdict}\n` +
      `你可以继续追问：“如果服务费定 0.55 元/度、建 16 枪回本要几个月？”或“夜间补能缺口最大的点位在哪里？”。`,
    referencedSiteIds: [best.id, worst.id],
    suggestedActions: ['夜间补能缺口最大的是哪块地？', '多站联合去重覆盖率怎么看？', '按 16 枪 0.55 元/度算回本周期'],
    toolHighlights: ['isochrone', 'single_location_profile', 'crowd_aggregate_profile', 'maps_around_search'],
  };
}
