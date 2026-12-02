/**
 * 充翼 · 新能源超充站与夜间补能缺口时空选址官（ChargePulse AI）主驾驶舱
 */

import { useCallback, useEffect, useState } from 'react';
import {
  BatteryCharging,
  CloudSun,
  GitMerge,
  KeyRound,
  Moon,
  QrCode,
  RefreshCw,
  Sun,
  Timer,
  Zap,
} from 'lucide-react';
import type {
  CityZoneAnalysis,
  FinancialConfig,
  HealthStatusResponse,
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

export function App() {
  const [health, setHealth] = useState<HealthStatusResponse | null>(null);
  const [presetList, setPresetList] = useState<CityZoneAnalysis[]>([]);
  const [zone, setZone] = useState<CityZoneAnalysis | null>(null);
  const [selectedSiteId, setSelectedSiteId] = useState<string>('');
  const [dedupSiteIds, setDedupSiteIds] = useState<string[]>([]);
  const [travelTimeMinutes, setTravelTimeMinutes] = useState<number>(10);
  const [timeLayer, setTimeLayer] = useState<TimeLayerMode>('combined');
  const [financialConfig, setFinancialConfig] = useState<FinancialConfig>(INITIAL_FINANCIAL_CONFIG);

  const [runtimeKeys, setRuntimeKeys] = useState<RuntimeKeyOverride>({});
  const [useLiveApi, setUseLiveApi] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [configOpen, setConfigOpen] = useState(false);
  const [personalMapOpen, setPersonalMapOpen] = useState(false);
  const [personalMapLoading, setPersonalMapLoading] = useState(false);
  const [personalMapData, setPersonalMapData] = useState<PersonalMapResponse | null>(null);

  // 初始化拉取能力状态与三大标杆新能源战区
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

  // 重新运行当前战区分析（等时圈变化 / 财务调参 / 切换战区 / 开启实时模式）
  const reloadZone = useCallback(
    async (opts: {
      presetZoneId?: string;
      minutes?: number;
      finCfg?: FinancialConfig;
      keys?: RuntimeKeyOverride;
      live?: boolean;
    }) => {
      const targetPreset = opts.presetZoneId ?? (zone?.zoneId.startsWith('custom-') ? 'bj-wangjing' : zone?.zoneId ?? 'bj-wangjing');
      const targetMin = opts.minutes ?? travelTimeMinutes;
      const targetFin = opts.finCfg ?? financialConfig;
      const targetKeys = opts.keys ?? runtimeKeys;
      const targetLive = opts.live ?? useLiveApi;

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
    [zone?.zoneId, travelTimeMinutes, financialConfig, runtimeKeys, useLiveApi, presetList]
  );

  // 勾选或取消跨站去重组合站点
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

  // 一键生成高德 App 专属踏勘地图二维码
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

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#060a14] text-slate-100">
      {/* 顶部全局指挥控制栏 */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-500/20 bg-[#080f1f]/95 px-4 py-2.5 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-blue-600 text-slate-950 shadow-lg shadow-cyan-500/30">
            <BatteryCharging className="h-5 w-5 stroke-[2.4]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-black tracking-wide text-white sm:text-base">
                充翼 · 新能源超充站与夜间补能缺口时空选址官
              </h1>
              <span className="hidden rounded-full border border-cyan-400/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-semibold text-cyan-300 md:inline">
                高德千舆 OpenAPI × 标准 MCP 双擎驱动
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              <CloudSun className="h-3.5 w-3.5 text-amber-400" />
              <span className="truncate max-w-xl">{zone?.weatherSummary ?? '正在连接高德空间智能双擎…'}</span>
            </div>
          </div>
        </div>

        {/* 中右操作控件组 */}
        <div className="flex flex-wrap items-center gap-2">
          {/* 城市战区切换 */}
          <div className="flex items-center rounded-xl border border-slate-700/80 bg-[#0a1326] p-1 text-xs">
            {presetList.map((p) => (
              <button
                key={p.zoneId}
                type="button"
                onClick={() => void reloadZone({ presetZoneId: p.zoneId })}
                className={`rounded-lg px-2.5 py-1 font-medium transition ${
                  zone?.zoneId === p.zoneId
                    ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/40'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {p.city.replace('市', '')}·{p.zoneId === 'bj-wangjing' ? '望京' : p.zoneId === 'sh-zhangjiang' ? '张江' : '南山'}
              </button>
            ))}
          </div>

          {/* 驾车等时圈时长切换 */}
          <div className="flex items-center gap-1 rounded-xl border border-slate-700/80 bg-[#0a1326] px-2 py-1 text-xs">
            <Timer className="h-3.5 w-3.5 text-cyan-400" />
            {[5, 10, 15].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setTravelTimeMinutes(m);
                  void reloadZone({ minutes: m });
                }}
                className={`rounded-md px-2 py-0.5 font-mono transition ${
                  travelTimeMinutes === m
                    ? 'bg-cyan-500 text-slate-950 font-bold'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                {m}m
              </button>
            ))}
          </div>

          {/* 日夜图层切换 */}
          <div className="flex items-center rounded-xl border border-slate-700/80 bg-[#0a1326] p-1 text-xs">
            {(
              [
                { id: 'combined', label: '综合', icon: Zap },
                { id: 'night', label: '夜间缺口', icon: Moon },
                { id: 'day', label: '日间快充', icon: Sun },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTimeLayer(id)}
                className={`flex items-center gap-1 rounded-lg px-2 py-1 transition ${
                  timeLayer === id
                    ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/40'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="h-3 w-3" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setConfigOpen(true)}
            className="flex items-center gap-1.5 rounded-xl border border-cyan-500/35 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>{useLiveApi ? '实时双擎已启用' : '接入Key / 自定义地块'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleOpenPersonalMap()}
            className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-3 py-1.5 text-xs font-bold text-white shadow-md shadow-cyan-950/60 transition hover:brightness-110"
          >
            <QrCode className="h-3.5 w-3.5" />
            <span>高德踏勘地图</span>
          </button>
        </div>
      </header>

      {errorMsg && (
        <div className="flex items-center justify-between bg-rose-950/80 px-4 py-1.5 text-xs text-rose-200">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="underline">
            关闭
          </button>
        </div>
      )}

      {/* 主体三栏指挥舱 */}
      {!zone || !selectedSite ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-cyan-300">
          <RefreshCw className="h-4 w-4 animate-spin" />
          <span>正在加载高德空间智能选址数据…</span>
        </div>
      ) : (
        <main className="grid flex-1 grid-cols-1 gap-3 overflow-hidden p-3 lg:grid-cols-12">
          {/* 左栏：候选超充地块综合榜单 + 多站跨点去重合并评估 */}
          <section className="glass-panel flex flex-col gap-3 overflow-hidden rounded-2xl p-3 lg:col-span-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-xs font-bold text-white">候选超充地块评分榜</h2>
                <p className="text-[11px] text-slate-400">点击切换详情 · 勾选评估跨站去重净增</p>
              </div>
              {loading && <RefreshCw className="h-3.5 w-3.5 animate-spin text-cyan-400" />}
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
              {zone.sites.map((site, idx) => {
                const isSelected = site.id === selectedSite.id;
                const isDedup = dedupSiteIds.includes(site.id);
                const scoreColor =
                  site.scores.totalScore >= 82
                    ? 'text-cyan-300'
                    : site.scores.totalScore >= 70
                      ? 'text-amber-300'
                      : 'text-rose-400';

                return (
                  <div
                    key={site.id}
                    onClick={() => setSelectedSiteId(site.id)}
                    className={`cursor-pointer rounded-xl border p-2.5 transition ${
                      isSelected
                        ? 'border-cyan-400/60 bg-cyan-950/30 shadow-lg shadow-cyan-950/40'
                        : 'border-slate-800 bg-[#070d1b]/90 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={isDedup}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => void toggleDedupSite(site.id)}
                          title="勾选参与千舆多站点去重合并评估"
                          className="mt-0.5 h-3.5 w-3.5 accent-cyan-400"
                        />
                        <div>
                          <div className="text-xs font-bold text-slate-100">
                            <span className="mr-1 font-mono text-cyan-400">#{idx + 1}</span>
                            {site.name}
                          </div>
                          <div className="mt-0.5 text-[10px] text-slate-400">{site.scores.recommendedArchetype}</div>
                        </div>
                      </div>
                      <div className={`text-lg font-black leading-none ${scoreColor}`}>
                        {site.scores.totalScore}
                      </div>
                    </div>

                    <div className="mt-2 grid grid-cols-3 gap-1 text-center text-[10px]">
                      <div className="rounded bg-slate-900/90 py-1">
                        <div className="text-slate-400">夜间缺口</div>
                        <div className="font-mono font-bold text-cyan-300">{site.scores.nightGapScore}</div>
                      </div>
                      <div className="rounded bg-slate-900/90 py-1">
                        <div className="text-slate-400">竞品快充</div>
                        <div className="font-mono font-bold text-rose-300">{site.competitorFastGuns} 枪</div>
                      </div>
                      <div className="rounded bg-slate-900/90 py-1">
                        <div className="text-slate-400">预计回本</div>
                        <div className="font-mono font-bold text-emerald-300">
                          {site.financials.paybackMonths ? `${site.financials.paybackMonths}月` : '难回本'}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 底部：千舆多地点跨点去重净增覆盖面板 */}
            <div className="rounded-xl border border-cyan-500/25 bg-[#070d1b] p-3">
              <div className="flex items-center justify-between text-xs font-bold text-cyan-200">
                <span className="flex items-center gap-1.5">
                  <GitMerge className="h-3.5 w-3.5 text-cyan-400" />
                  跨站去重联合覆盖 ({zone.networkDedup.selectedSiteIds.length}站)
                </span>
                <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                  +{zone.networkDedup.netGainPercent}% 净增
                </span>
              </div>

              <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <div className="text-[10px] text-slate-400">去重净覆盖客群</div>
                  <div className="font-mono text-sm font-bold text-white">
                    {zone.networkDedup.deduplicatedPopulation.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">站点客群重叠损耗</div>
                  <div
                    className={`font-mono text-sm font-bold ${
                      zone.networkDedup.overlapRatio > 0.34 ? 'text-rose-400' : 'text-emerald-300'
                    }`}
                  >
                    {(zone.networkDedup.overlapRatio * 100).toFixed(1)}%
                  </div>
                </div>
              </div>

              <p className="mt-2 text-[11px] leading-relaxed text-slate-300">
                {zone.networkDedup.networkVerdict}
              </p>
            </div>
          </section>

          {/* 中栏：双模 3D / GCJ-02 矢量空间地图视窗 */}
          <section className="min-h-[380px] overflow-hidden lg:col-span-5">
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
              onSelectSite={(id) => setSelectedSiteId(id)}
            />
          </section>

          {/* 右栏：四维剖析、财务 ROI、算子账本与 AI 顾问 */}
          <section className="overflow-hidden lg:col-span-4">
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
            })
            .catch((err) => setErrorMsg(err instanceof Error ? err.message : '自定义分析失败'))
            .finally(() => setLoading(false));
        }}
      />
    </div>
  );
}

export default App;
