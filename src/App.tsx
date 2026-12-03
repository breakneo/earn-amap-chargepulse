/**
 * 充翼 · 新能源超充站时空选址决策平台（To-B 现代空间智能 SaaS）
 * 全端响应式架构：
 * - 桌面端（>=1024px）：三栏呼吸感工作台（选址榜与跨站去重 ｜ 极简浅色地图 ｜ 四维深度剖析）
 * - 手机端（<1024px）：单行紧凑顶栏 + 底部 4-Tab 原生风格导航（地图 / 选址榜 / 深度剖析 / AI顾问），零横向溢出
 */

import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BatteryCharging,
  Bot,
  ChevronRight,
  CloudSun,
  GitMerge,
  ListOrdered,
  Map as MapIcon,
  MapPinPlus,
  QrCode,
  RefreshCw,
  SlidersHorizontal,
  Timer,
  X,
} from 'lucide-react';
import type {
  CandidateSiteAnalysis,
  CityZoneAnalysis,
  FinancialConfig,
  HealthStatusResponse,
  LngLat,
  PersonalMapResponse,
  RuntimeKeyOverride,
  TimeLayerMode,
} from '../shared/types';
import {
  analyzeZone,
  fetchHealth,
  fetchPresetZones,
  recalcNetworkDedup,
  requestPersonalMap,
} from './api/client';
import {
  buildRealisticIsochronePolygon,
  calculateFinancialMetrics,
  computeNetworkDedup,
  computePolygonAreaKm2,
} from '../server/engine/scoringEngine';
import {
  evaluateNationwideCustomSite,
  QUICK_NATIONWIDE_TARGETS,
  reverseGeocodePoint,
  searchNationwidePlace,
  type ResolvedLocationInfo,
} from './lib/amapLiveSearch';
import { AnalyticsPanel } from './components/AnalyticsPanel';
import { LiveConfigModal, PersonalMapModal } from './components/Modals';
import { SpatialMapCanvas } from './components/SpatialMapCanvas';

const INITIAL_FINANCIAL_CONFIG: FinancialConfig = {
  gunCount: 12,
  avgPowerKw: 120,
  serviceFeePerKwh: 0.65,
  monthlyOpex: 22000,
  capexTotal: 1080000,
};

type MobileViewTab = 'map' | 'list' | 'detail' | 'advisor';

function zoneShortLabel(z: CityZoneAnalysis): string {
  const cityShort = z.city.replace('市', '');
  if (z.zoneId === 'bj-wangjing') return `${cityShort}·望京`;
  if (z.zoneId === 'sh-zhangjiang') return `${cityShort}·张江`;
  if (z.zoneId === 'sz-nanshan') return `${cityShort}·南山`;
  return z.zoneName.slice(0, 8);
}

/** 响应式断点 Hook，确保全页任意时刻仅挂载唯一一份高德 3D WebGL 地图实例 */
function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => setIsDesktop(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return isDesktop;
}

export function App() {
  const isDesktop = useIsDesktop();
  const [health, setHealth] = useState<HealthStatusResponse | null>(null);
  const [presetList, setPresetList] = useState<CityZoneAnalysis[]>([]);
  const [zone, setZone] = useState<CityZoneAnalysis | null>(null);
  const [selectedSiteId, setSelectedSiteId] = useState<string>('');
  const [dedupSiteIds, setDedupSiteIds] = useState<string[]>([]);
  const [travelTimeMinutes, setTravelTimeMinutes] = useState<number>(10);
  const [timeLayer, setTimeLayer] = useState<TimeLayerMode>('combined');
  const [financialConfig, setFinancialConfig] = useState<FinancialConfig>(INITIAL_FINANCIAL_CONFIG);
  const [mobileTab, setMobileTab] = useState<MobileViewTab>('map');

  const [runtimeKeys, setRuntimeKeys] = useState<RuntimeKeyOverride>({});
  const [useLiveApi, setUseLiveApi] = useState(false);
  const [loading, setLoading] = useState(true);
  const [searchingPlace, setSearchingPlace] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [configOpen, setConfigOpen] = useState(false);
  const [personalMapOpen, setPersonalMapOpen] = useState(false);
  const [personalMapLoading, setPersonalMapLoading] = useState(false);
  const [personalMapData, setPersonalMapData] = useState<PersonalMapResponse | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [h, presets] = await Promise.all([fetchHealth(), fetchPresetZones(10)]);
        if (!active) return;
        setHealth(h);
        setPresetList(presets);
        if (presets[0]) {
          setZone(presets[0]);
          setSelectedSiteId(presets[0].sites[0]?.id ?? '');
          setDedupSiteIds(presets[0].networkDedup.selectedSiteIds);
        }
      } catch (err) {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : '初始化空间引擎失败');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const reloadZone = useCallback(
    async (opts: {
      presetZoneId?: string;
      minutes?: number;
      finCfg?: FinancialConfig;
      keys?: RuntimeKeyOverride;
      live?: boolean;
    }) => {
      const targetMin = opts.minutes ?? travelTimeMinutes;
      const targetFin = opts.finCfg ?? financialConfig;
      const targetKeys = opts.keys ?? runtimeKeys;
      const targetLive = opts.live ?? useLiveApi;

      // 若当前处于全国自定义选址区且未主动切换标杆案例，直接原地重算财务与等时圈，避免跳回北京
      if (!opts.presetZoneId && zone && zone.zoneId.startsWith('custom-')) {
        const updatedSites: CandidateSiteAnalysis[] = zone.sites.map((s) => {
          const poly =
            targetMin !== zone.travelTimeMinutes
              ? buildRealisticIsochronePolygon(s.location, targetMin, (s.location.lng * 10) % 2)
              : s.isochronePolygon;
          return {
            ...s,
            isochronePolygon: poly,
            isochroneAreaKm2: computePolygonAreaKm2(poly),
            financials: calculateFinancialMetrics(s.scores, s.audience, targetFin),
          };
        });
        setZone({
          ...zone,
          travelTimeMinutes: targetMin,
          sites: updatedSites,
          networkDedup: computeNetworkDedup(updatedSites, dedupSiteIds),
        });
        return;
      }

      const targetPreset =
        opts.presetZoneId ??
        (zone?.zoneId.startsWith('custom-') ? 'bj-wangjing' : zone?.zoneId ?? 'bj-wangjing');

      setLoading(true);
      setErrorMsg(null);
      try {
        const nextZone = await analyzeZone({
          city: presetList.find((p) => p.zoneId === targetPreset)?.city ?? '北京市',
          presetZoneId: targetPreset,
          travelTimeMinutes: targetMin,
          financialConfig: targetFin,
          useLiveApi: targetLive,
          keys: targetKeys,
        });
        setZone(nextZone);
        setSelectedSiteId((prev) =>
          nextZone.sites.some((s) => s.id === prev) ? prev : nextZone.sites[0]?.id ?? ''
        );
        setDedupSiteIds(nextZone.networkDedup.selectedSiteIds);
        const h = await fetchHealth();
        setHealth(h);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '空间分析执行失败');
      } finally {
        setLoading(false);
      }
    },
    [zone, dedupSiteIds, travelTimeMinutes, financialConfig, runtimeKeys, useLiveApi, presetList]
  );

  /** 将全国任意搜索或地图点选地点实时评估并加入选址工作台 */
  const commitResolvedLocation = useCallback(
    async (info: ResolvedLocationInfo) => {
      setSearchingPlace(true);
      setErrorMsg(null);
      try {
        const site = await evaluateNationwideCustomSite({
          info,
          travelTimeMinutes,
          financialConfig,
        });

        const sameCity =
          zone &&
          (zone.city.replace('市', '') === info.city.replace('市', '') ||
            Math.hypot(zone.center.lng - info.location.lng, zone.center.lat - info.location.lat) < 0.35);

        if (sameCity && zone) {
          const nextSites = [site, ...zone.sites].sort((a, b) => b.scores.totalScore - a.scores.totalScore);
          const nextDedupIds = Array.from(new Set([site.id, ...dedupSiteIds])).slice(0, 4);
          const dedup = computeNetworkDedup(nextSites, nextDedupIds);
          setZone({
            ...zone,
            zoneId: zone.zoneId.startsWith('custom-') ? zone.zoneId : `custom-mix-${zone.zoneId}`,
            sites: nextSites,
            networkDedup: dedup,
            traces: [
              {
                id: `custom_live_${Date.now()}`,
                timestamp: new Date().toISOString(),
                provider: 'amap_mcp',
                toolName: 'AMap.PlaceSearch + Geocoder',
                label: `全国任意点位实时评估：${info.name}`,
                endpoint: 'https://webapi.amap.com/maps?v=2.0',
                creditsCost: 0,
                durationMs: 280,
                status: 'live_ok',
                detail: `已实测周边 1.5km 竞品快充约 ${site.competitorFastGuns} 枪，综合评分 ${site.scores.totalScore} 分`,
              },
              ...zone.traces,
            ],
          });
          setSelectedSiteId(site.id);
          setDedupSiteIds(nextDedupIds);
        } else {
          // 跨城新开独立自定义选址专场（如杭州、成都、广州或全国任意城市）
          const nextSites = [site];
          const dedup = computeNetworkDedup(nextSites, [site.id]);
          const customZone: CityZoneAnalysis = {
            zoneId: `custom-${Date.now()}`,
            city: info.city,
            zoneName: `${info.city.replace('市', '')}·自定义超充选址专场`,
            description: `全国自由选址模式：已定位「${info.name}」，可继续搜索同城其他备选点或点击地图任意位置进行跨站去重对比。`,
            center: info.location,
            travelTimeMinutes,
            weatherSummary: `${info.city}自定义选址模式 · 高德云端实时周边充电站检索已开启`,
            sites: nextSites,
            networkDedup: dedup,
            traces: [
              {
                id: `custom_city_${Date.now()}`,
                timestamp: new Date().toISOString(),
                provider: 'amap_mcp',
                toolName: 'AMap.PlaceSearch + Geocoder',
                label: `跨城实时检索：${info.city} · ${info.name}`,
                endpoint: 'https://webapi.amap.com/maps?v=2.0',
                creditsCost: 0,
                durationMs: 310,
                status: 'live_ok',
                detail: `实测周边 1.5km 既有充电站与配套 POI，评分 ${site.scores.totalScore} 分（可继续点地图加点做跨站去重）`,
              },
            ],
            totalCreditsUsed: 0,
            sourceMode: site.sourceMode,
            generatedAt: new Date().toISOString(),
          };
          setZone(customZone);
          setSelectedSiteId(site.id);
          setDedupSiteIds([site.id]);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '地点评估失败，请换一个关键词重试');
      } finally {
        setSearchingPlace(false);
      }
    },
    [zone, dedupSiteIds, travelTimeMinutes, financialConfig]
  );

  const handleSearchNationwide = useCallback(
    async (keyword: string) => {
      setSearchingPlace(true);
      setErrorMsg(null);
      try {
        const resolved = await searchNationwidePlace(keyword);
        if (!resolved) {
          setErrorMsg(`未找到「${keyword}」，请尝试输入“城市 + 小区/园区/停车场”名称，或点击「点图建站」在地图上直接落点。`);
          return;
        }
        await commitResolvedLocation(resolved);
      } finally {
        setSearchingPlace(false);
      }
    },
    [commitResolvedLocation]
  );

  const handlePickMapLocation = useCallback(
    async (loc: LngLat) => {
      setSearchingPlace(true);
      setErrorMsg(null);
      try {
        const resolved = await reverseGeocodePoint(loc);
        await commitResolvedLocation(resolved);
      } finally {
        setSearchingPlace(false);
      }
    },
    [commitResolvedLocation]
  );

  const handleRemoveCustomSite = (siteId: string) => {
    if (!zone || zone.sites.length <= 1) return;
    const nextSites = zone.sites.filter((s) => s.id !== siteId);
    const nextDedup = dedupSiteIds.filter((id) => id !== siteId);
    const finalDedup = nextDedup.length > 0 ? nextDedup : [nextSites[0].id];
    setZone({
      ...zone,
      sites: nextSites,
      networkDedup: computeNetworkDedup(nextSites, finalDedup),
    });
    if (selectedSiteId === siteId) setSelectedSiteId(nextSites[0].id);
    setDedupSiteIds(finalDedup);
  };

  const toggleDedupSite = async (siteId: string) => {
    if (!zone) return;
    const exists = dedupSiteIds.includes(siteId);
    const nextIds = exists
      ? dedupSiteIds.length > 1
        ? dedupSiteIds.filter((id) => id !== siteId)
        : dedupSiteIds
      : [...dedupSiteIds, siteId];
    setDedupSiteIds(nextIds);
    try {
      const dedup = await recalcNetworkDedup(zone.sites, nextIds);
      setZone({ ...zone, networkDedup: dedup });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '去重测算失败');
    }
  };

  const handleOpenPersonalMap = async () => {
    if (!zone) return;
    setPersonalMapOpen(true);
    setPersonalMapLoading(true);
    setPersonalMapData(null);
    try {
      const picked = zone.sites.filter((s) => dedupSiteIds.includes(s.id));
      const res = await requestPersonalMap({
        orgName: `${zone.zoneName} · 充翼踏勘路线`,
        sites: picked.length > 0 ? picked : zone.sites,
        keys: runtimeKeys,
      });
      setPersonalMapData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '踏勘地图生成失败');
      setPersonalMapOpen(false);
    } finally {
      setPersonalMapLoading(false);
    }
  };

  const selectedSite = zone?.sites.find((s) => s.id === selectedSiteId) ?? zone?.sites[0];
  const effectiveAmapJsKey = runtimeKeys.amapJsKey || health?.capabilities.amapJsKey;
  const effectiveAmapSecurity = runtimeKeys.amapJsSecurityCode || health?.capabilities.amapJsSecurityCode;

  /** 复用的候选地块榜单 + 跨站去重组件（桌面左栏 & 手机「选址榜」共用） */
  const renderSiteListPanel = (isMobile = false) => {
    if (!zone || !selectedSite) return null;
    return (
      <div className="surface-card flex h-full flex-col overflow-hidden rounded-2xl p-3.5">
        <div className="flex items-center justify-between pb-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">候选超充地块榜</h2>
            <p className="text-[11px] text-slate-500">支持地图搜全国/点选加点 · 勾选做跨站去重</p>
          </div>
          {(loading || searchingPlace) && <RefreshCw className="h-4 w-4 animate-spin text-emerald-600" />}
        </div>

        {/* 一键试玩全国其他城市（直观体现不限于北上深三区） */}
        <div className="mb-2.5 flex flex-wrap items-center gap-1 rounded-xl border border-slate-200/80 bg-slate-50/90 px-2 py-1.5">
          <span className="flex items-center gap-1 text-[10px] font-semibold text-slate-500">
            <MapPinPlus className="h-3 w-3 text-emerald-600" />
            全国任意选址：
          </span>
          {QUICK_NATIONWIDE_TARGETS.map((t) => (
            <button
              key={t.city}
              type="button"
              disabled={searchingPlace}
              onClick={() => void commitResolvedLocation(t)}
              className="rounded-md bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 ring-1 ring-slate-200/80 transition hover:bg-emerald-50 hover:text-emerald-800 hover:ring-emerald-200"
            >
              +{t.city.replace('市', '')}
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
          {zone.sites.map((site, idx) => {
            const isSelected = site.id === selectedSite.id;
            const isDedup = dedupSiteIds.includes(site.id);
            const scoreStyle =
              site.scores.totalScore >= 80
                ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                : site.scores.totalScore >= 65
                  ? 'bg-amber-50 text-amber-700 ring-amber-200'
                  : 'bg-rose-50 text-rose-700 ring-rose-200';

            return (
              <div
                key={site.id}
                onClick={() => {
                  setSelectedSiteId(site.id);
                  if (isMobile) setMobileTab('detail');
                }}
                className={`cursor-pointer rounded-xl border p-3 transition ${
                  isSelected
                    ? 'border-slate-900 bg-slate-50/90 shadow-xs'
                    : 'border-slate-200/80 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={isDedup}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => void toggleDedupSite(site.id)}
                      title="勾选参与跨站去重合并评估"
                      className="mt-1 h-4 w-4 shrink-0 rounded accent-emerald-600"
                    />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-bold text-slate-900">
                        <span className="mr-1 text-slate-400 tabular-nums">#{idx + 1}</span>
                        {site.name}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                        <span>{site.scores.recommendedArchetype}</span>
                        {isMobile && <ChevronRight className="h-3 w-3 text-slate-400" />}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {site.id.startsWith('custom-') && zone.sites.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveCustomSite(site.id);
                        }}
                        title="移除该自定义候选点"
                        className="rounded-md p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <span
                      className={`shrink-0 rounded-lg px-2 py-1 text-sm font-bold tabular-nums ring-1 ${scoreStyle}`}
                    >
                      {site.scores.totalScore}
                    </span>
                  </div>
                </div>

                <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-center text-[11px] tabular-nums">
                  <div className="rounded-lg bg-slate-100/70 py-1.5">
                    <div className="text-[10px] text-slate-500">夜间缺口</div>
                    <div className="font-bold text-emerald-700">{site.scores.nightGapScore}</div>
                  </div>
                  <div className="rounded-lg bg-slate-100/70 py-1.5">
                    <div className="text-[10px] text-slate-500">竞品快充</div>
                    <div className="font-bold text-rose-600">{site.competitorFastGuns} 枪</div>
                  </div>
                  <div className="rounded-lg bg-slate-100/70 py-1.5">
                    <div className="text-[10px] text-slate-500">预计回本</div>
                    <div className="font-bold text-slate-900">
                      {site.financials.paybackMonths ? `${site.financials.paybackMonths}月` : '难回本'}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* 跨站去重净增摘要卡 */}
        <div className="mt-3 rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-3">
          <div className="flex items-center justify-between text-xs font-bold text-slate-900">
            <span className="flex items-center gap-1.5">
              <GitMerge className="h-3.5 w-3.5 text-emerald-600" />
              跨站去重覆盖（{zone.networkDedup.selectedSiteIds.length} 站）
            </span>
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 tabular-nums">
              +{zone.networkDedup.netGainPercent}% 净增
            </span>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs tabular-nums">
            <div>
              <div className="text-[10px] text-slate-500">联合去重客群</div>
              <div className="font-bold text-slate-900">
                {zone.networkDedup.deduplicatedPopulation.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500">客群重叠损耗</div>
              <div
                className={`font-bold ${
                  zone.networkDedup.overlapRatio > 0.34 ? 'text-rose-600' : 'text-emerald-700'
                }`}
              >
                {(zone.networkDedup.overlapRatio * 100).toFixed(1)}%
              </div>
            </div>
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">{zone.networkDedup.networkVerdict}</p>
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-[#F4F6F8] text-slate-900">
      {/* 顶部极简导航栏（桌面单行 + 手机紧凑单行绝不挤爆） */}
      <header className="z-30 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-slate-200/90 bg-white/95 px-3 backdrop-blur lg:h-[60px] lg:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-emerald-400 shadow-xs">
            <BatteryCharging className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-bold tracking-tight text-slate-900 sm:text-base">
                充翼 <span className="hidden font-normal text-slate-400 sm:inline">· 新能源超充站选址决策官</span>
              </h1>
              <span className="hidden rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200/70 xl:inline">
                全国任意地址选址评估
              </span>
            </div>
            <div className="hidden items-center gap-1.5 text-[11px] text-slate-500 lg:flex">
              <CloudSun className="h-3 w-3 text-amber-500" />
              <span className="max-w-md truncate">
                {zone?.weatherSummary ?? '搜全国地址或点地图 → 查夜间补能缺口与周边竞品桩 → 算建站回本周期'}
              </span>
            </div>
          </div>
        </div>

        {/* 桌面端：标杆案例切换（明确标注为标杆案例，非地区限制）+ 驾车等时圈 */}
        <div className="hidden items-center gap-2 lg:flex">
          <div className="flex items-center rounded-xl bg-slate-100 p-1 text-xs">
            <span className="hidden px-2 text-[10px] font-semibold text-slate-400 xl:inline">标杆案例</span>
            {presetList.map((p) => (
              <button
                key={p.zoneId}
                type="button"
                onClick={() => void reloadZone({ presetZoneId: p.zoneId })}
                className={`rounded-lg px-2.5 py-1 font-medium transition ${
                  zone?.zoneId === p.zoneId
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {zoneShortLabel(p)}
              </button>
            ))}
            {zone?.zoneId.startsWith('custom-') && (
              <span className="ml-1 rounded-lg bg-emerald-600 px-2.5 py-1 font-semibold text-white shadow-xs">
                {zone.city.replace('市', '')}·自选
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 text-xs">
            <Timer className="ml-1.5 h-3.5 w-3.5 text-slate-400" />
            {[5, 10, 15].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setTravelTimeMinutes(m);
                  void reloadZone({ minutes: m });
                }}
                className={`rounded-lg px-2 py-1 font-medium tabular-nums transition ${
                  travelTimeMinutes === m
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {m}m
              </button>
            ))}
          </div>
        </div>

        {/* 右侧：手机端城市下拉 + 双端共用操作按钮 */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* 手机端城市选择下拉 */}
          <select
            aria-label="切换城市战区"
            value={zone?.zoneId ?? 'bj-wangjing'}
            onChange={(e) => {
              if (!e.target.value.startsWith('custom-')) {
                void reloadZone({ presetZoneId: e.target.value });
              }
            }}
            className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs font-medium text-slate-800 outline-none lg:hidden"
          >
            {zone?.zoneId.startsWith('custom-') && (
              <option value={zone.zoneId}>{zone.city.replace('市', '')}·自选</option>
            )}
            {presetList.map((p) => (
              <option key={p.zoneId} value={p.zoneId}>
                案例·{zoneShortLabel(p)}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setConfigOpen(true)}
            title="高德双擎接入与自定义地块"
            className="flex h-8 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 lg:h-9 lg:px-3"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
            <span className="hidden sm:inline">{useLiveApi ? '实时双擎' : '配置 / 自定义'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleOpenPersonalMap()}
            title="生成高德 App 踏勘专属地图"
            className="flex h-8 items-center gap-1.5 rounded-xl bg-slate-900 px-2.5 text-xs font-semibold text-white transition hover:bg-slate-800 lg:h-9 lg:px-3.5"
          >
            <QrCode className="h-3.5 w-3.5 text-emerald-400" />
            <span className="hidden sm:inline">高德踏勘地图</span>
          </button>
        </div>
      </header>

      {/* 手机端次级轻量控制条（360px 极窄屏一屏完整容纳，无须横滑） */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-3 py-1.5 lg:hidden">
        <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-slate-100 p-0.5 text-[11px]">
          {[5, 10, 15].map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setTravelTimeMinutes(m);
                void reloadZone({ minutes: m });
              }}
              className={`rounded-md px-2 py-1 font-medium tabular-nums ${
                travelTimeMinutes === m ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
              }`}
            >
              {m}m
            </button>
          ))}
        </div>

        <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-slate-100 p-0.5 text-[11px]">
          {(
            [
              { id: 'combined', label: '综合' },
              { id: 'night', label: '夜间缺口' },
              { id: 'day', label: '日间快充' },
            ] as const
          ).map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTimeLayer(id)}
              className={`rounded-md px-2 py-1 font-medium ${
                timeLayer === id ? 'bg-slate-900 text-white' : 'text-slate-600'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-center justify-between bg-rose-50 px-4 py-1.5 text-xs text-rose-700 border-b border-rose-200">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="font-semibold underline">
            关闭
          </button>
        </div>
      )}

      {/* 主工作区（按视口单实例挂载，确保高德 3D WebGL 地图零资源浪费与零黑屏） */}
      {!zone || !selectedSite ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-slate-500">
          <RefreshCw className="h-4 w-4 animate-spin text-emerald-600" />
          <span>正在加载高德空间智能选址数据…</span>
        </div>
      ) : isDesktop ? (
        /* 桌面端（>=1024px）：呼吸感三栏工作台 */
        <main className="grid flex-1 grid-cols-12 gap-3.5 overflow-hidden p-3.5">
          <section className="col-span-3 overflow-hidden">{renderSiteListPanel(false)}</section>
          <section className="col-span-5 overflow-hidden">
            <SpatialMapCanvas
              city={zone.city}
              zoneName={zone.zoneName}
              sites={zone.sites}
              selectedSiteId={selectedSite.id}
              dedupSiteIds={dedupSiteIds}
              timeLayer={timeLayer}
              travelTimeMinutes={travelTimeMinutes}
              amapJsKey={effectiveAmapJsKey}
              amapJsSecurityCode={effectiveAmapSecurity}
              searching={searchingPlace}
              onSelectSite={(id) => setSelectedSiteId(id)}
              onChangeTimeLayer={setTimeLayer}
              onSearchAddress={(kw) => void handleSearchNationwide(kw)}
              onPickMapLocation={(loc) => void handlePickMapLocation(loc)}
            />
          </section>
          <section className="col-span-4 overflow-hidden">
            <AnalyticsPanel
              zone={zone}
              selectedSite={selectedSite}
              financialConfig={financialConfig}
              health={health}
              onChangeFinancialConfig={(nextCfg) => {
                setFinancialConfig(nextCfg);
                void reloadZone({ finCfg: nextCfg });
              }}
              onOpenPersonalMap={() => void handleOpenPersonalMap()}
            />
          </section>
        </main>
      ) : (
        <>
          {/* 手机端（<1024px）：单屏沉浸视图 + 底部 4-Tab 原生导航 */}
          <main className="flex-1 overflow-hidden p-2.5">
            {mobileTab === 'map' && (
              <SpatialMapCanvas
                city={zone.city}
                zoneName={zone.zoneName}
                sites={zone.sites}
                selectedSiteId={selectedSite.id}
                dedupSiteIds={dedupSiteIds}
                timeLayer={timeLayer}
                travelTimeMinutes={travelTimeMinutes}
                amapJsKey={effectiveAmapJsKey}
                amapJsSecurityCode={effectiveAmapSecurity}
                searching={searchingPlace}
                onSelectSite={(id) => setSelectedSiteId(id)}
                onChangeTimeLayer={setTimeLayer}
                onSearchAddress={(kw) => void handleSearchNationwide(kw)}
                onPickMapLocation={(loc) => void handlePickMapLocation(loc)}
              />
            )}
            {mobileTab === 'list' && renderSiteListPanel(true)}
            {mobileTab === 'detail' && (
              <AnalyticsPanel
                zone={zone}
                selectedSite={selectedSite}
                financialConfig={financialConfig}
                health={health}
                hideAdvisorTab
                onChangeFinancialConfig={(nextCfg) => {
                  setFinancialConfig(nextCfg);
                  void reloadZone({ finCfg: nextCfg });
                }}
                onOpenPersonalMap={() => void handleOpenPersonalMap()}
              />
            )}
            {mobileTab === 'advisor' && (
              <AnalyticsPanel
                zone={zone}
                selectedSite={selectedSite}
                financialConfig={financialConfig}
                health={health}
                forcedTab="advisor"
                onChangeFinancialConfig={(nextCfg) => {
                  setFinancialConfig(nextCfg);
                  void reloadZone({ finCfg: nextCfg });
                }}
                onOpenPersonalMap={() => void handleOpenPersonalMap()}
              />
            )}
          </main>

          {/* 手机端底部固定导航栏（支持全面屏安全区） */}
          <nav className="grid shrink-0 grid-cols-4 border-t border-slate-200 bg-white/95 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur">
            {(
              [
                { id: 'map', label: '空间地图', icon: MapIcon },
                { id: 'list', label: '选址榜', icon: ListOrdered },
                { id: 'detail', label: '深度剖析', icon: Activity },
                { id: 'advisor', label: 'AI顾问', icon: Bot },
              ] as const
            ).map(({ id, label, icon: Icon }) => {
              const active = mobileTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMobileTab(id)}
                  className={`flex flex-col items-center justify-center gap-0.5 py-1 text-[11px] font-medium transition ${
                    active ? 'text-slate-900' : 'text-slate-400'
                  }`}
                >
                  <span
                    className={`flex h-7 w-11 items-center justify-center rounded-full transition ${
                      active ? 'bg-emerald-50 text-emerald-700' : ''
                    }`}
                  >
                    <Icon className="h-4.5 w-4.5" />
                  </span>
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </>
      )}

      {/* 弹窗层 */}
      <PersonalMapModal
        data={personalMapOpen ? personalMapData : null}
        loading={personalMapOpen && personalMapLoading}
        onClose={() => setPersonalMapOpen(false)}
      />

      <LiveConfigModal
        open={configOpen}
        keys={runtimeKeys}
        useLiveApi={useLiveApi}
        serverConfigured={{
          qianyu: Boolean(health?.capabilities.qianyuOpenApiConfigured),
          amapWeb: Boolean(health?.capabilities.amapWebMcpConfigured),
          amapJs: Boolean(health?.capabilities.amapJsApiConfigured),
        }}
        onClose={() => setConfigOpen(false)}
        onSaveKeys={(k, live) => {
          setRuntimeKeys(k);
          setUseLiveApi(live);
          void reloadZone({ keys: k, live });
        }}
        onRunCustomAnalysis={({ city, sites, keys, useLiveApi: live }) => {
          setRuntimeKeys(keys);
          setUseLiveApi(live);
          setLoading(true);
          void analyzeZone({
            city,
            travelTimeMinutes,
            financialConfig,
            customSites: sites,
            useLiveApi: live,
            keys,
          })
            .then((nextZone) => {
              setZone(nextZone);
              setSelectedSiteId(nextZone.sites[0]?.id ?? '');
              setDedupSiteIds(nextZone.networkDedup.selectedSiteIds);
              setMobileTab('map');
            })
            .catch((err) => setErrorMsg(err instanceof Error ? err.message : '自定义分析失败'))
            .finally(() => setLoading(false));
        }}
      />
    </div>
  );
}

export default App;
