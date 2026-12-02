/**
 * 右侧四合一深度空间分析面板：
 * 1. 时空画像与24h潮汐（四维得分 + 24小时逐时负荷曲线 + 人群年龄/职业画像 + 风险提示）
 * 2. 财务 ROI 沙盘（实时滑块调枪数/功率/服务费/租金/CAPEX，即时输出回本周期与年化ROI）
 * 3. 高德能力调用链与积分账本（透明展示千舆 OpenAPI/MCP 与标准 MCP 调用记录与积分消耗）
 * 4. 充翼空间顾问（结合当前战区真实指标与财务参数自然语言作答）
 */

import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Calculator,
  CheckCircle2,
  Cpu,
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

interface AnalyticsPanelProps {
  zone: CityZoneAnalysis;
  selectedSite: CandidateSiteAnalysis;
  financialConfig: FinancialConfig;
  health: HealthStatusResponse | null;
  onChangeFinancialConfig: (next: FinancialConfig) => void;
  onOpenPersonalMap: () => void;
}

type PanelTab = 'profile' | 'finance' | 'traces' | 'advisor';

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
  onChangeFinancialConfig,
  onOpenPersonalMap,
}) => {
  const [activeTab, setActiveTab] = useState<PanelTab>('profile');
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: `你好，我是充翼空间选址顾问。已完成「${zone.zoneName}」等时圈、日夜客群切片与跨站去重测算。点击下方快捷提问，或直接输入服务费/枪数做财务压力测试。`,
      suggestions: [
        '夜间补能缺口最大的是哪块地？',
        '多站联合去重覆盖率怎么看？',
        '如果服务费定 0.55 元/度、建 16 枪回本要几个月？',
      ],
    },
  ]);

  const sendQuestion = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || chatLoading) return;
    setChatInput('');
    const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: 'user', text: trimmed };
    setMessages((prev) => [...prev, userMsg]);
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

  // 生成 24 小时 SVG 曲线路径
  const hourly = selectedSite.audience.hourlyCurve;
  const chartW = 340;
  const chartH = 96;
  const points = hourly.map((val, h) => {
    const x = (h / 23) * chartW;
    const y = chartH - (Math.max(0, Math.min(100, val)) / 100) * (chartH - 14) - 6;
    return { x, y };
  });
  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${chartW} ${chartH} L 0 ${chartH} Z`;

  return (
    <div className="glass-panel flex h-full flex-col overflow-hidden rounded-2xl">
      {/* 顶部四 Tab 切换 */}
      <div className="grid grid-cols-4 border-b border-cyan-500/15 bg-[#091122]/80 p-1.5 text-xs">
        {(
          [
            { id: 'profile', label: '时空画像', icon: Activity },
            { id: 'finance', label: '财务ROI', icon: Calculator },
            { id: 'traces', label: '算子账本', icon: Cpu },
            { id: 'advisor', label: 'AI顾问', icon: Bot },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`flex items-center justify-center gap-1 rounded-lg py-2 font-medium transition ${
              activeTab === id
                ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/40'
                : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* 主体内容区 */}
      <div className="flex-1 overflow-y-auto p-3.5">
        {activeTab === 'profile' && (
          <div className="space-y-4">
            {/* 头部裁决卡 */}
            <div className="rounded-xl border border-cyan-500/25 bg-cyan-950/20 p-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-white">{selectedSite.name}</h3>
                  <p className="mt-0.5 text-[11px] text-slate-400">{selectedSite.address}</p>
                </div>
                <div className="text-right">
                  <div className="text-2xl font-black text-cyan-300 leading-none">{selectedSite.scores.totalScore}</div>
                  <div className="mt-0.5 text-[10px] text-cyan-200/80">综合选址分</div>
                </div>
              </div>
              <p className="mt-2.5 text-xs leading-relaxed text-slate-200">{selectedSite.scores.verdictSummary}</p>
            </div>

            {/* 四维选址指标条 */}
            <div className="space-y-2.5 rounded-xl border border-slate-800 bg-[#070d1b] p-3">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
                <span>四维时空评分拆解</span>
                <span className="text-[11px] font-normal text-slate-400">
                  夜/日潮汐比 <strong className="text-cyan-300">{selectedSite.scores.nightToDayRatio}</strong>
                </span>
              </div>
              {[
                { label: '夜间补能缺口 (权重 38%)', val: selectedSite.scores.nightGapScore, color: 'bg-cyan-400' },
                { label: '日间快充刚需 (权重 28%)', val: selectedSite.scores.dayFastChargeScore, color: 'bg-amber-400' },
                { label: '竞品蓝海友好 (权重 22%)', val: selectedSite.scores.competitionBlueOceanScore, color: 'bg-emerald-400' },
                { label: '场地配套成熟 (权重 12%)', val: selectedSite.scores.facilityMatchScore, color: 'bg-violet-400' },
              ].map((item) => (
                <div key={item.label} className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-300">{item.label}</span>
                    <span className="font-mono font-semibold text-white">{item.val}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                    <div className={`h-full rounded-full ${item.color}`} style={{ width: `${item.val}%` }} />
                  </div>
                </div>
              ))}
            </div>

            {/* 24 小时逐时负荷潮汐曲线 */}
            <div className="rounded-xl border border-slate-800 bg-[#070d1b] p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">24h 补能客流潮汐负荷曲线</span>
                <div className="flex items-center gap-2 text-[10px] text-slate-400">
                  <span className="text-cyan-300">■ 夜间谷电区</span>
                  <span className="text-amber-300">■ 日间快充区</span>
                </div>
              </div>
              <svg viewBox={`0 0 ${chartW} ${chartH}`} className="w-full overflow-visible">
                <defs>
                  <linearGradient id="curveGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.45" />
                    <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.02" />
                  </linearGradient>
                </defs>
                {/* 夜间谷电时段底色 0-7 & 22-23 */}
                <rect x={0} y={0} width={(7 / 23) * chartW} height={chartH} fill="rgba(34,211,238,0.08)" />
                <rect x={(22 / 23) * chartW} y={0} width={(1 / 23) * chartW} height={chartH} fill="rgba(34,211,238,0.08)" />
                {/* 日间商办时段底色 9-18 */}
                <rect x={(9 / 23) * chartW} y={0} width={(9 / 23) * chartW} height={chartH} fill="rgba(245,158,11,0.08)" />
                <path d={areaPath} fill="url(#curveGrad)" />
                <path d={linePath} fill="none" stroke="#22d3ee" strokeWidth={2} />
              </svg>
              <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500">
                <span>00:00</span>
                <span>06:00</span>
                <span>12:00</span>
                <span>18:00</span>
                <span>23:00</span>
              </div>
            </div>

            {/* 千舆人群画像（年龄/职业/无私桩率） */}
            <div className="rounded-xl border border-slate-800 bg-[#070d1b] p-3">
              <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-200">
                <span className="flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-cyan-400" />
                  千舆等时圈人群画像
                </span>
                <span className="text-[11px] font-normal text-emerald-300">
                  无私桩率 {Math.round(selectedSite.audience.noHomeChargerRate * 100)}% · 绿牌渗透{' '}
                  {Math.round(selectedSite.audience.evPenetrationRate * 100)}%
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 text-[11px]">
                <div className="space-y-1.5">
                  <div className="text-[10px] text-slate-400">年龄段结构</div>
                  {selectedSite.audience.ageBuckets.map((b) => (
                    <div key={b.label} className="flex items-center justify-between">
                      <span className="text-slate-300">{b.label}</span>
                      <span className="font-mono text-cyan-300">{Math.round(b.ratio * 100)}%</span>
                    </div>
                  ))}
                </div>
                <div className="space-y-1.5">
                  <div className="text-[10px] text-slate-400">核心客群职业/场景</div>
                  {selectedSite.audience.occupationBuckets.map((b) => (
                    <div key={b.label} className="flex items-center justify-between gap-2">
                      <span className="truncate text-slate-300">{b.label}</span>
                      <span className="font-mono text-amber-300">{Math.round(b.ratio * 100)}%</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* 风险预警与踏勘 CTA */}
            <div className="space-y-2 rounded-xl border border-amber-500/20 bg-amber-950/15 p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>落地风险与现场核查要点</span>
              </div>
              <ul className="space-y-1 text-[11px] text-amber-100/90">
                {selectedSite.scores.riskAlerts.map((risk) => (
                  <li key={risk}>• {risk}</li>
                ))}
              </ul>
              <button
                type="button"
                onClick={onOpenPersonalMap}
                className="mt-1 w-full rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 py-2 text-xs font-bold text-white shadow-lg shadow-cyan-950/50 transition hover:brightness-110"
              >
                一键生成高德 App 实地踏勘专属地图二维码
              </button>
            </div>
          </div>
        )}

        {activeTab === 'finance' && (
          <div className="space-y-4">
            {/* 核心财务大数字 */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl border border-cyan-500/25 bg-[#070d1b] p-3">
                <div className="text-[11px] text-slate-400">预计静态回本周期</div>
                <div className="mt-1 text-2xl font-black text-cyan-300">
                  {selectedSite.financials.paybackMonths ? `${selectedSite.financials.paybackMonths} 月` : '难回本'}
                </div>
                <div className="mt-0.5 text-[10px] text-slate-400">
                  年化 ROI {selectedSite.financials.annualRoiPercent}%
                </div>
              </div>
              <div className="rounded-xl border border-amber-500/25 bg-[#070d1b] p-3">
                <div className="text-[11px] text-slate-400">预计月净现金流</div>
                <div
                  className={`mt-1 text-2xl font-black ${
                    selectedSite.financials.monthlyNetCashflow >= 0 ? 'text-emerald-300' : 'text-rose-400'
                  }`}
                >
                  ¥{selectedSite.financials.monthlyNetCashflow.toLocaleString()}
                </div>
                <div className="mt-0.5 text-[10px] text-slate-400">
                  月服务费毛收 ¥{selectedSite.financials.monthlyGrossRevenue.toLocaleString()}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#070d1b] p-3">
                <div className="text-[11px] text-slate-400">预计日均总充电量</div>
                <div className="mt-1 text-lg font-bold text-white">
                  {selectedSite.financials.dailyKwh.toLocaleString()} <span className="text-xs font-normal">kWh</span>
                </div>
                <div className="text-[10px] text-slate-400">
                  单枪 {selectedSite.financials.kwhPerGunPerDay} 度/天
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#070d1b] p-3">
                <div className="text-[11px] text-slate-400">单枪日均翻台率</div>
                <div className="mt-1 text-lg font-bold text-white">
                  {selectedSite.financials.dailyTurnoverPerGun} <span className="text-xs font-normal">次/枪/天</span>
                </div>
                <div className="text-[10px] text-slate-400">按车均补能 36 kWh 折算</div>
              </div>
            </div>

            {/* 交互调参沙盘 */}
            <div className="space-y-3 rounded-xl border border-slate-800 bg-[#070d1b] p-3.5 text-xs">
              <div className="font-semibold text-slate-200">单站财务压力测试沙盘（实时重算全战区）</div>

              <label className="block space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">规划超充枪数</span>
                  <span className="font-mono text-cyan-300">{financialConfig.gunCount} 把</span>
                </div>
                <input
                  type="range"
                  min={4}
                  max={32}
                  step={2}
                  value={financialConfig.gunCount}
                  onChange={(e) =>
                    onChangeFinancialConfig({ ...financialConfig, gunCount: Number(e.target.value) })
                  }
                  className="w-full accent-cyan-400"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">单枪峰值功率</span>
                  <span className="font-mono text-cyan-300">{financialConfig.avgPowerKw} kW</span>
                </div>
                <input
                  type="range"
                  min={60}
                  max={480}
                  step={60}
                  value={financialConfig.avgPowerKw}
                  onChange={(e) =>
                    onChangeFinancialConfig({ ...financialConfig, avgPowerKw: Number(e.target.value) })
                  }
                  className="w-full accent-cyan-400"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">充电服务费（含价格弹性）</span>
                  <span className="font-mono text-amber-300">{financialConfig.serviceFeePerKwh.toFixed(2)} 元/度</span>
                </div>
                <input
                  type="range"
                  min={0.3}
                  max={1.1}
                  step={0.05}
                  value={financialConfig.serviceFeePerKwh}
                  onChange={(e) =>
                    onChangeFinancialConfig({ ...financialConfig, serviceFeePerKwh: Number(e.target.value) })
                  }
                  className="w-full accent-amber-400"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">月场地租金与运维成本</span>
                  <span className="font-mono text-slate-200">¥{financialConfig.monthlyOpex.toLocaleString()} / 月</span>
                </div>
                <input
                  type="range"
                  min={8000}
                  max={60000}
                  step={2000}
                  value={financialConfig.monthlyOpex}
                  onChange={(e) =>
                    onChangeFinancialConfig({ ...financialConfig, monthlyOpex: Number(e.target.value) })
                  }
                  className="w-full accent-cyan-400"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">建站总投 CAPEX（含电力增容）</span>
                  <span className="font-mono text-slate-200">¥{(financialConfig.capexTotal / 10000).toFixed(0)} 万</span>
                </div>
                <input
                  type="range"
                  min={400000}
                  max={3000000}
                  step={100000}
                  value={financialConfig.capexTotal}
                  onChange={(e) =>
                    onChangeFinancialConfig({ ...financialConfig, capexTotal: Number(e.target.value) })
                  }
                  className="w-full accent-cyan-400"
                />
              </label>
            </div>
          </div>
        )}

        {activeTab === 'traces' && (
          <div className="space-y-3.5">
            <div className="flex items-center justify-between rounded-xl border border-cyan-500/20 bg-cyan-950/20 p-3 text-xs">
              <div>
                <div className="font-semibold text-cyan-200">高德空间智能双擎账本</div>
                <div className="mt-0.5 text-[11px] text-slate-400">
                  本次分析消耗 <strong className="text-white">{zone.totalCreditsUsed}</strong> 积分 · 缓存命中{' '}
                  {health?.cacheEntries ?? 0} 条
                </div>
              </div>
              <span className="rounded-lg bg-emerald-500/15 px-2 py-1 text-[11px] font-semibold text-emerald-300">
                {zone.sourceMode === 'LIVE_QIANYU'
                  ? '实时千舆引擎'
                  : zone.sourceMode === 'HYBRID_AMAP'
                    ? '高德 MCP 混合'
                    : '示范快照免扣'}
              </span>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-300">本次空间分析调用链路</div>
              {zone.traces.map((tr) => (
                <div key={tr.id} className="rounded-xl border border-slate-800 bg-[#070d1b] p-2.5 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">{tr.label}</span>
                    <span className="shrink-0 font-mono text-cyan-300">
                      {tr.creditsCost > 0 ? `-${tr.creditsCost} 积分` : '0 积分'}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                    <code className="text-slate-300">{tr.endpoint}</code>
                    <span>{tr.durationMs}ms</span>
                  </div>
                  <div className="mt-1 text-[10px] text-slate-400">{tr.detail}</div>
                </div>
              ))}
            </div>

            {health && (
              <div className="space-y-1.5 rounded-xl border border-slate-800 bg-[#070d1b] p-3">
                <div className="text-xs font-semibold text-slate-300">已内置高德千舆 11 项 OpenAPI / MCP 算子目录</div>
                <div className="divide-y divide-slate-800/80 text-[11px]">
                  {health.supportedQianyuOperators.map((op) => (
                    <div key={op.code} className="flex items-center justify-between py-1.5">
                      <div>
                        <span className="font-medium text-slate-200">{op.name}</span>
                        <span className="ml-1.5 font-mono text-[10px] text-slate-500">{op.code}</span>
                      </div>
                      <span className="font-mono text-amber-300">{op.unitCredits} 积分</span>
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
                  className={`rounded-xl p-3 text-xs leading-relaxed ${
                    m.role === 'user'
                      ? 'ml-6 bg-cyan-600/25 text-cyan-50 ring-1 ring-cyan-400/30'
                      : 'mr-2 border border-slate-800 bg-[#070d1b] text-slate-200'
                  }`}
                >
                  <div className="whitespace-pre-line">{m.text}</div>
                  {m.highlights && m.highlights.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {m.highlights.map((h) => (
                        <span
                          key={h}
                          className="inline-flex items-center gap-1 rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] text-cyan-300"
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
                          className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-[11px] text-cyan-200 hover:bg-cyan-500/20"
                        >
                          <Sparkles className="mr-1 inline h-3 w-3" />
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
              className="mt-auto flex items-center gap-2 rounded-xl border border-cyan-500/25 bg-[#070d1b] p-1.5"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="问顾问：服务费降到 0.55 元回本要几个月？"
                className="flex-1 bg-transparent px-2 text-xs text-white outline-none placeholder:text-slate-500"
              />
              <button
                type="submit"
                disabled={chatLoading || !chatInput.trim()}
                className="rounded-lg bg-cyan-500 p-2 text-slate-950 transition hover:bg-cyan-400 disabled:opacity-40"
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
