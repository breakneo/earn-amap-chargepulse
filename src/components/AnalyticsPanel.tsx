/**
 * 现代 SaaS 风格四维深度分析面板
 * 支持桌面端独立四 Tab 切换，以及手机端按需直达「深度剖析」或「AI 顾问」全屏视图
 */

import React, { useEffect, useId, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Bot,
  Calculator,
  CheckCircle2,
  Cpu,
  MapPinned,
  Send,
  Sparkles,
  Users,
} from 'lucide-react';
import type {
  CandidateSiteAnalysis,
  CityZoneAnalysis,
  FinancialConfig,
  HealthStatusResponse,
} from '../../shared/types';
import { askSpatialAdvisor } from '../api/client';

export type AnalyticsTabId = 'profile' | 'finance' | 'traces' | 'advisor';

interface AnalyticsPanelProps {
  zone: CityZoneAnalysis;
  selectedSite: CandidateSiteAnalysis;
  financialConfig: FinancialConfig;
  health: HealthStatusResponse | null;
  forcedTab?: AnalyticsTabId;
  hideAdvisorTab?: boolean;
  onChangeFinancialConfig: (next: FinancialConfig) => void;
  onOpenPersonalMap: () => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  highlights?: string[];
  suggestions?: string[];
}

export const AnalyticsPanel: React.FC<AnalyticsPanelProps> = ({
  zone,
  selectedSite,
  financialConfig,
  health,
  forcedTab,
  hideAdvisorTab,
  onChangeFinancialConfig,
  onOpenPersonalMap,
}) => {
  const curveGradId = `curveFill_${useId().replace(/:/g, '')}`;
  const [activeTab, setActiveTab] = useState<AnalyticsTabId>(forcedTab ?? 'profile');
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: `你好，我是充翼空间选址顾问。已完成「${zone.zoneName}」驾车等时圈、日夜客群切片与跨站去重测算。可直接点下方快捷提问，或输入任意服务费与枪数进行财务敏感度推演。`,
      suggestions: [
        '夜间补能缺口最大的是哪块地？',
        '多站联合去重覆盖率怎么看？',
        '如果服务费定 0.55 元/度、建 16 枪回本要几个月？',
      ],
    },
  ]);

  useEffect(() => {
    if (forcedTab) {
      setActiveTab(forcedTab);
    }
  }, [forcedTab]);

  // 切换城市战区时温和刷新欢迎语（保持已聊记录）
  useEffect(() => {
    setMessages((prev) => {
      if (prev.length === 1 && prev[0].id === 'welcome') {
        return [
          {
            ...prev[0],
            text: `你好，我是充翼空间选址顾问。已完成「${zone.zoneName}」驾车等时圈、日夜客群切片与跨站去重测算。可直接点下方快捷提问，或输入任意服务费与枪数进行财务敏感度推演。`,
          },
        ];
      }
      return prev;
    });
  }, [zone.zoneId, zone.zoneName]);

  const sendQuestion = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || chatLoading) return;
    setChatInput('');
    setMessages((prev) => [...prev, { id: `u_${Date.now()}`, role: 'user', text: trimmed }]);
    setChatLoading(true);
    try {
      const res = await askSpatialAdvisor({
        message: trimmed,
        zone,
        selectedSiteId: selectedSite.id,
        financialConfig,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          highlights: res.toolHighlights,
          suggestions: res.suggestedActions,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? `推演异常：${err.message}` : '推演失败，请重试',
        },
      ]);
    } finally {
      setChatLoading(false);
    }
  };

  // 生成 24h SVG 负荷曲线
  const hourly = selectedSite.audience.hourlyCurve;
  const chartW = 340;
  const chartH = 92;
  const pts = hourly.map((val, h) => ({
    x: (h / 23) * chartW,
    y: chartH - (Math.max(0, Math.min(100, val)) / 100) * (chartH - 14) - 6,
  }));
  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${chartW} ${chartH} L 0 ${chartH} Z`;

  const tabs: Array<{ id: AnalyticsTabId; label: string; icon: typeof Activity }> = [
    { id: 'profile', label: '时空画像', icon: Activity },
    { id: 'finance', label: '财务ROI', icon: Calculator },
    { id: 'traces', label: '算子账本', icon: Cpu },
    ...(hideAdvisorTab ? [] : [{ id: 'advisor' as const, label: 'AI顾问', icon: Bot }]),
  ];

  const isAdvisorOnly = forcedTab === 'advisor';

  return (
    <div className="surface-card flex h-full flex-col overflow-hidden rounded-2xl">
      {/* 顶部现代分段控制器 */}
      {!isAdvisorOnly && (
        <div className="border-b border-slate-100 bg-slate-50/70 p-2">
          <div
            className="grid gap-1 rounded-xl bg-slate-200/60 p-1 text-xs"
            style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
          >
            {tabs.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`flex items-center justify-center gap-1 rounded-lg py-1.5 font-medium transition ${
                  activeTab === id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 内容主体 */}
      <div className="flex-1 overflow-y-auto p-4">
        {activeTab === 'profile' && (
          <div className="space-y-4">
            {/* 地块结论卡 */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex items-center rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200/80">
                      {selectedSite.scores.recommendedArchetype}
                    </span>
                  </div>
                  <h3 className="mt-1.5 text-sm font-bold text-slate-900">{selectedSite.name}</h3>
                  <p className="mt-0.5 text-xs text-slate-500">{selectedSite.address}</p>
                </div>
                <div className="shrink-0 rounded-xl bg-white px-3 py-2 text-right ring-1 ring-slate-200/80">
                  <div className="text-2xl font-bold tracking-tight text-slate-900 tabular-nums leading-none">
                    {selectedSite.scores.totalScore}
                  </div>
                  <div className="mt-1 text-[10px] font-medium text-slate-400">选址总分</div>
                </div>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-slate-600">{selectedSite.scores.verdictSummary}</p>
            </div>

            {/* 四维选址指标 */}
            <div className="space-y-3 rounded-xl border border-slate-200/80 bg-white p-3.5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-900">
                <span>四维空间选址拆解</span>
                <span className="font-normal text-slate-500 tabular-nums">
                  夜/日潮汐比 <strong className="text-emerald-700">{selectedSite.scores.nightToDayRatio}</strong>
                </span>
              </div>
              {[
                { label: '夜间补能缺口 (38%)', val: selectedSite.scores.nightGapScore, bar: 'bg-emerald-500' },
                { label: '日间快充刚需 (28%)', val: selectedSite.scores.dayFastChargeScore, bar: 'bg-amber-500' },
                { label: '竞品蓝海空间 (22%)', val: selectedSite.scores.competitionBlueOceanScore, bar: 'bg-blue-500' },
                { label: '场地配套成熟 (12%)', val: selectedSite.scores.facilityMatchScore, bar: 'bg-slate-700' },
              ].map((row) => (
                <div key={row.label} className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600">{row.label}</span>
                    <span className="font-semibold text-slate-900 tabular-nums">{row.val}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                    <div className={`h-full rounded-full ${row.bar}`} style={{ width: `${row.val}%` }} />
                  </div>
                </div>
              ))}
            </div>

            {/* 24 小时逐时潮汐负荷曲线 */}
            <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">24 小时补能负荷潮汐</span>
                <div className="flex items-center gap-2.5 text-[11px] text-slate-500">
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-xs bg-emerald-500/40" /> 夜间谷电
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-xs bg-amber-400/40" /> 日间快充
                  </span>
                </div>
              </div>
              <svg viewBox={`0 0 ${chartW} ${chartH}`} className="w-full overflow-visible">
                <defs>
                  <linearGradient id={curveGradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#059669" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="#059669" stopOpacity="0.01" />
                  </linearGradient>
                </defs>
                <rect x={0} y={0} width={(7 / 23) * chartW} height={chartH} fill="#ecfdf5" />
                <rect x={(22 / 23) * chartW} y={0} width={(1 / 23) * chartW} height={chartH} fill="#ecfdf5" />
                <rect x={(9 / 23) * chartW} y={0} width={(9 / 23) * chartW} height={chartH} fill="#fffbeb" />
                <path d={areaPath} fill={`url(#${curveGradId})`} />
                <path d={linePath} fill="none" stroke="#059669" strokeWidth={2.2} strokeLinejoin="round" />
              </svg>
              <div className="mt-1.5 flex justify-between text-[10px] text-slate-400 tabular-nums">
                <span>00:00</span>
                <span>06:00</span>
                <span>12:00</span>
                <span>18:00</span>
                <span>23:00</span>
              </div>
            </div>

            {/* 人群画像 */}
            <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-900">
                <span className="flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-emerald-600" />
                  千舆等时圈人群画像
                </span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums">
                  无私桩 {Math.round(selectedSite.audience.noHomeChargerRate * 100)}% · 绿牌渗透{' '}
                  {Math.round(selectedSite.audience.evPenetrationRate * 100)}%
                </span>
              </div>
              <div className="grid grid-cols-2 gap-4 text-xs">
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-400">年龄段结构</div>
                  {selectedSite.audience.ageBuckets.map((b) => (
                    <div key={b.label} className="flex items-center justify-between">
                      <span className="text-slate-600">{b.label}</span>
                      <span className="font-semibold text-slate-900 tabular-nums">{Math.round(b.ratio * 100)}%</span>
                    </div>
                  ))}
                </div>
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-400">核心客群场景</div>
                  {selectedSite.audience.occupationBuckets.map((b) => (
                    <div key={b.label} className="flex items-center justify-between gap-2">
                      <span className="truncate text-slate-600">{b.label}</span>
                      <span className="font-semibold text-slate-900 tabular-nums">{Math.round(b.ratio * 100)}%</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* 风险提示与高德踏勘 CTA */}
            <div className="space-y-2.5 rounded-xl border border-amber-200/90 bg-amber-50/70 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                <AlertCircle className="h-3.5 w-3.5 text-amber-600" />
                <span>落地风险与现场核查要点</span>
              </div>
              <ul className="space-y-1 text-xs text-amber-900/85">
                {selectedSite.scores.riskAlerts.map((risk) => (
                  <li key={risk}>• {risk}</li>
                ))}
              </ul>
              <button
                type="button"
                onClick={onOpenPersonalMap}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 py-2.5 text-xs font-semibold text-white transition hover:bg-slate-800"
              >
                <MapPinned className="h-3.5 w-3.5" />
                <span>生成高德 App 实地踏勘专属地图</span>
              </button>
            </div>
          </div>
        )}

        {activeTab === 'finance' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="text-xs text-slate-500">静态回本周期</div>
                <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                  {selectedSite.financials.paybackMonths ? `${selectedSite.financials.paybackMonths} 月` : '难回本'}
                </div>
                <div className="mt-0.5 text-[11px] font-medium text-emerald-700 tabular-nums">
                  年化 ROI {selectedSite.financials.annualRoiPercent}%
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="text-xs text-slate-500">月净现金流</div>
                <div
                  className={`mt-1 text-2xl font-bold tabular-nums ${
                    selectedSite.financials.monthlyNetCashflow >= 0 ? 'text-emerald-700' : 'text-rose-600'
                  }`}
                >
                  ¥{selectedSite.financials.monthlyNetCashflow.toLocaleString()}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                  月毛收 ¥{selectedSite.financials.monthlyGrossRevenue.toLocaleString()}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="text-[11px] text-slate-500">预计日充电量</div>
                <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                  {selectedSite.financials.dailyKwh.toLocaleString()} <span className="text-xs font-normal text-slate-500">kWh</span>
                </div>
                <div className="text-[11px] text-slate-400 tabular-nums">
                  单枪 {selectedSite.financials.kwhPerGunPerDay} 度/天
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="text-[11px] text-slate-500">单枪日均翻台</div>
                <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                  {selectedSite.financials.dailyTurnoverPerGun} <span className="text-xs font-normal text-slate-500">次/天</span>
                </div>
                <div className="text-[11px] text-slate-400">车均 36 kWh 折算</div>
              </div>
            </div>

            <div className="space-y-3.5 rounded-xl border border-slate-200 bg-white p-4 text-xs">
              <div className="font-semibold text-slate-900">投资参数压力测试（拖动实时重算）</div>

              {[
                {
                  label: '规划超充枪数',
                  valueText: `${financialConfig.gunCount} 把`,
                  min: 4,
                  max: 32,
                  step: 2,
                  value: financialConfig.gunCount,
                  onChange: (v: number) => onChangeFinancialConfig({ ...financialConfig, gunCount: v }),
                },
                {
                  label: '单枪峰值功率',
                  valueText: `${financialConfig.avgPowerKw} kW`,
                  min: 60,
                  max: 480,
                  step: 60,
                  value: financialConfig.avgPowerKw,
                  onChange: (v: number) => onChangeFinancialConfig({ ...financialConfig, avgPowerKw: v }),
                },
                {
                  label: '充电服务费（含弹性）',
                  valueText: `${financialConfig.serviceFeePerKwh.toFixed(2)} 元/度`,
                  min: 0.3,
                  max: 1.1,
                  step: 0.05,
                  value: financialConfig.serviceFeePerKwh,
                  onChange: (v: number) => onChangeFinancialConfig({ ...financialConfig, serviceFeePerKwh: v }),
                },
                {
                  label: '月场地租金与运维',
                  valueText: `¥${financialConfig.monthlyOpex.toLocaleString()}`,
                  min: 8000,
                  max: 60000,
                  step: 2000,
                  value: financialConfig.monthlyOpex,
                  onChange: (v: number) => onChangeFinancialConfig({ ...financialConfig, monthlyOpex: v }),
                },
                {
                  label: '建站总投 CAPEX',
                  valueText: `¥${(financialConfig.capexTotal / 10000).toFixed(0)} 万`,
                  min: 400000,
                  max: 3000000,
                  step: 100000,
                  value: financialConfig.capexTotal,
                  onChange: (v: number) => onChangeFinancialConfig({ ...financialConfig, capexTotal: v }),
                },
              ].map((slider) => (
                <label key={slider.label} className="block space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-slate-600">{slider.label}</span>
                    <span className="font-semibold text-slate-900 tabular-nums">{slider.valueText}</span>
                  </div>
                  <input
                    type="range"
                    min={slider.min}
                    max={slider.max}
                    step={slider.step}
                    value={slider.value}
                    onChange={(e) => slider.onChange(Number(e.target.value))}
                    className="h-1.5 w-full cursor-pointer accent-emerald-600"
                  />
                </label>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'traces' && (
          <div className="space-y-3.5">
            <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-xs">
              <div>
                <div className="font-semibold text-slate-900">高德双擎算子账本</div>
                <div className="mt-0.5 text-[11px] text-slate-600 tabular-nums">
                  本次实时消耗 <strong>{zone.totalCreditsUsed}</strong> 积分 · 缓存命中 {health?.cacheEntries ?? 0} 条
                </div>
              </div>
              <span className="rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                {zone.sourceMode === 'LIVE_QIANYU'
                  ? '千舆实测快照'
                  : zone.sourceMode === 'HYBRID_AMAP'
                    ? '高德 MCP 实测'
                    : '示范模式'}
              </span>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700">本次空间计算调用链</div>
              {zone.traces.map((tr) => (
                <div key={tr.id} className="rounded-xl border border-slate-200/80 bg-white p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{tr.label}</span>
                    <span className="shrink-0 font-mono text-[11px] font-semibold text-emerald-700">
                      {tr.creditsCost > 0 ? `${tr.creditsCost} 积分` : '0 积分'}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                    <code className="truncate text-slate-500">{tr.endpoint}</code>
                    <span className="shrink-0 tabular-nums">{tr.durationMs}ms</span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">{tr.detail}</div>
                </div>
              ))}
            </div>

            {health && (
              <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
                <div className="mb-2 text-xs font-semibold text-slate-900">已集成高德千舆 11 项 OpenAPI / MCP 算子</div>
                <div className="divide-y divide-slate-100 text-xs">
                  {health.supportedQianyuOperators.map((op) => (
                    <div key={op.code} className="flex items-center justify-between py-1.5">
                      <div className="truncate">
                        <span className="font-medium text-slate-800">{op.name}</span>
                        <span className="ml-1.5 font-mono text-[10px] text-slate-400">{op.code}</span>
                      </div>
                      <span className="shrink-0 font-medium text-slate-600 tabular-nums">{op.unitCredits} 积分</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'advisor' && (
          <div className="flex h-full flex-col justify-between gap-3">
            <div className="space-y-3">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-2xl p-3.5 text-xs leading-relaxed ${
                    m.role === 'user'
                      ? 'ml-8 bg-slate-900 text-white'
                      : 'mr-2 border border-slate-200/80 bg-slate-50/70 text-slate-700'
                  }`}
                >
                  <div className="whitespace-pre-line">{m.text}</div>
                  {m.highlights && m.highlights.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {m.highlights.map((h) => (
                        <span
                          key={h}
                          className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-slate-200"
                        >
                          <CheckCircle2 className="h-2.5 w-2.5" />
                          {h}
                        </span>
                      ))}
                    </div>
                  )}
                  {m.suggestions && m.suggestions.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {m.suggestions.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => void sendQuestion(s)}
                          className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800"
                        >
                          <Sparkles className="mr-1 inline h-3 w-3 text-emerald-600" />
                          {s}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendQuestion(chatInput);
              }}
              className="mt-auto flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xs focus-within:border-slate-400"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="问顾问：0.55元服务费、建16枪回本要几个月？"
                className="flex-1 bg-transparent px-2.5 py-1.5 text-xs text-slate-900 outline-none placeholder:text-slate-400"
              />
              <button
                type="submit"
                disabled={chatLoading || !chatInput.trim()}
                className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-900 text-white transition hover:bg-slate-800 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
