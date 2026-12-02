/**
 * 双模 3D / 暗黑矢量空间地图视窗
 * 1. 当配置了高德 JS API 2.0 Key 时，自动加载真实高德 3D 暗黑底图并绘制等时圈多边形、候选站点与竞品充电站；
 * 2. 未配置 JS Key 时，启用零配置高精经纬度矢量战术地理视窗（支持缩放、悬停、图层切换、多站去重连线），确保零白屏秒开。
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Compass, Layers, Maximize2, Minus, Plus, Zap } from 'lucide-react';
import type { CandidateSiteAnalysis, LngLat, TimeLayerMode } from '../../shared/types';

interface SpatialMapCanvasProps {
  city: string;
  zoneName: string;
  sites: CandidateSiteAnalysis[];
  selectedSiteId: string;
  dedupSiteIds: string[];
  timeLayer: TimeLayerMode;
  travelTimeMinutes: number;
  amapJsKey?: string;
  amapJsSecurityCode?: string;
  onSelectSite: (siteId: string) => void;
}

declare global {
  interface Window {
    _AMapSecurityConfig?: { securityJsCode: string };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    AMap?: any;
  }
}

const SITE_PALETTE = ['#22d3ee', '#f59e0b', '#a78bfa', '#fb7185', '#34d399'];

function getScoreColor(score: number): string {
  if (score >= 82) return '#22d3ee';
  if (score >= 70) return '#f59e0b';
  return '#fb7185';
}

export const SpatialMapCanvas: React.FC<SpatialMapCanvasProps> = ({
  city,
  zoneName,
  sites,
  selectedSiteId,
  dedupSiteIds,
  timeLayer,
  travelTimeMinutes,
  amapJsKey,
  amapJsSecurityCode,
  onSelectSite,
}) => {
  const [zoomScale, setZoomScale] = useState(1);
  const [hoveredPoi, setHoveredPoi] = useState<{ name: string; sub: string; x: number; y: number } | null>(null);
  const [amapLoaded, setAmapLoaded] = useState(false);
  const [amapError, setAmapError] = useState<string | null>(null);
  const amapContainerRef = useRef<HTMLDivElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const amapInstanceRef = useRef<any>(null);

  // 动态按需加载高德 JS API 2.0（仅在用户提供 amapJsKey 时触发）
  useEffect(() => {
    if (!amapJsKey?.trim()) {
      setAmapLoaded(false);
      setAmapError(null);
      return;
    }
    if (amapJsSecurityCode?.trim()) {
      window._AMapSecurityConfig = { securityJsCode: amapJsSecurityCode.trim() };
    }
    if (window.AMap) {
      setAmapLoaded(true);
      return;
    }

    const scriptId = 'amap-jsapi-v2-loader';
    const existing = document.getElementById(scriptId);
    if (existing) existing.remove();

    const script = document.createElement('script');
    script.id = scriptId;
    script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(amapJsKey.trim())}`;
    script.async = true;
    script.onload = () => {
      if (window.AMap) {
        setAmapLoaded(true);
        setAmapError(null);
      } else {
        setAmapError('高德 JSAPI 加载异常，已自动切换矢量地图');
      }
    };
    script.onerror = () => {
      setAmapError('无法连接高德 JSAPI，已自动切换矢量地图');
    };
    document.head.appendChild(script);
  }, [amapJsKey, amapJsSecurityCode]);

  // 当高德 JS API 就绪时渲染真实 3D 地图图层
  useEffect(() => {
    if (!amapLoaded || !window.AMap || !amapContainerRef.current || sites.length === 0) return;

    const AMap = window.AMap;
    const selected = sites.find((s) => s.id === selectedSiteId) ?? sites[0];

    if (!amapInstanceRef.current) {
      amapInstanceRef.current = new AMap.Map(amapContainerRef.current, {
        viewMode: '3D',
        pitch: 46,
        rotation: -12,
        zoom: 13.2,
        center: [selected.location.lng, selected.location.lat],
        mapStyle: 'amap://styles/darkblue',
        buildingAnimation: true,
      });
    } else {
      amapInstanceRef.current.clearMap();
      amapInstanceRef.current.setCenter([selected.location.lng, selected.location.lat]);
    }

    const map = amapInstanceRef.current;

    sites.forEach((site, idx) => {
      const isSelected = site.id === selectedSiteId;
      const color = SITE_PALETTE[idx % SITE_PALETTE.length];

      // 绘制真实驾车等时圈多边形
      if (site.isochronePolygon.length >= 3) {
        const poly = new AMap.Polygon({
          path: site.isochronePolygon.map((p) => [p.lng, p.lat]),
          fillColor: color,
          fillOpacity: isSelected ? 0.24 : 0.08,
          strokeColor: color,
          strokeWeight: isSelected ? 2.6 : 1.2,
          strokeStyle: isSelected ? 'solid' : 'dashed',
        });
        poly.on('click', () => onSelectSite(site.id));
        map.add(poly);
      }

      // 绘制候选超充站标牌
      const marker = new AMap.Marker({
        position: [site.location.lng, site.location.lat],
        title: site.name,
        content: `<div style="padding:4px 10px;border-radius:999px;background:${isSelected ? '#0891b2' : '#0f172a'};border:1.5px solid ${color};color:#fff;font-size:12px;font-weight:700;white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,0.6);">⚡ ${site.scores.totalScore}分 · ${site.name.slice(0, 8)}</div>`,
        offset: new AMap.Pixel(-55, -18),
      });
      marker.on('click', () => onSelectSite(site.id));
      map.add(marker);
    });
  }, [amapLoaded, sites, selectedSiteId, timeLayer, onSelectSite]);

  // 矢量地理投影边界计算
  const projection = useMemo(() => {
    const allPts: LngLat[] = [];
    for (const s of sites) {
      allPts.push(s.location);
      for (const pt of s.isochronePolygon) allPts.push(pt);
      for (const poi of s.nearbyPois) allPts.push({ lng: poi.lng, lat: poi.lat });
    }
    if (allPts.length === 0) {
      return {
        toXY: () => ({ x: 400, y: 260 }),
        boundsLabel: '—',
      };
    }
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const p of allPts) {
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
    }

    const padLng = Math.max(0.006, (maxLng - minLng) * 0.14);
    const padLat = Math.max(0.005, (maxLat - minLat) * 0.14);
    const spanLng = Math.max(0.001, maxLng - minLng + padLng * 2);
    const spanLat = Math.max(0.001, maxLat - minLat + padLat * 2);
    const centerLng = (minLng + maxLng) / 2;
    const centerLat = (minLat + maxLat) / 2;

    const width = 920;
    const height = 560;
    const cosLat = Math.cos((centerLat * Math.PI) / 180);
    const scaleX = (width * 0.86) / (spanLng * cosLat);
    const scaleY = (height * 0.84) / spanLat;
    const baseScale = Math.min(scaleX, scaleY) * zoomScale;

    return {
      toXY: (pt: LngLat) => ({
        x: width / 2 + (pt.lng - centerLng) * cosLat * baseScale,
        y: height / 2 - (pt.lat - centerLat) * baseScale,
      }),
      boundsLabel: `${centerLng.toFixed(4)}°E, ${centerLat.toFixed(4)}°N`,
    };
  }, [sites, zoomScale]);

  const selectedSite = sites.find((s) => s.id === selectedSiteId) ?? sites[0];

  // 计算跨站去重组合连线
  const dedupPairLines = useMemo(() => {
    const active = sites.filter((s) => dedupSiteIds.includes(s.id));
    const lines: Array<{ from: CandidateSiteAnalysis; to: CandidateSiteAnalysis }> = [];
    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        lines.push({ from: active[i], to: active[j] });
      }
    }
    return lines;
  }, [sites, dedupSiteIds]);

  return (
    <div className="relative h-full w-full overflow-hidden rounded-2xl border border-cyan-500/20 bg-[#050912] cyber-grid">
      {/* 顶部浮层状态栏 */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-cyan-500/25 bg-[#091122]/90 px-3 py-1.5 backdrop-blur-md">
          <Compass className="h-4 w-4 text-cyan-400" />
          <span className="text-xs font-semibold text-slate-100">{zoneName}</span>
          <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[11px] text-cyan-300">
            驾车 {travelTimeMinutes} 分钟等时圈
          </span>
          <span className="hidden text-[11px] text-slate-400 sm:inline">
            {amapLoaded ? '高德 JSAPI 2.0 · 3D 实时底图' : `GCJ-02 空间矢量视窗 · ${projection.boundsLabel}`}
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5 rounded-xl border border-slate-700/70 bg-[#091122]/90 px-2.5 py-1.5 text-[11px] text-slate-300 backdrop-blur-md">
          <Layers className="h-3.5 w-3.5 text-amber-400" />
          <span>
            当前图层：
            <strong className="ml-1 text-cyan-300">
              {timeLayer === 'night'
                ? '夜间家充缺口 (22:00-07:00)'
                : timeLayer === 'day'
                  ? '日间快充潮汐 (09:00-18:00)'
                  : '日夜双峰综合选址'}
            </strong>
          </span>
        </div>
      </div>

      {amapError && (
        <div className="absolute top-14 left-3 z-20 rounded-lg border border-amber-500/40 bg-amber-950/80 px-3 py-1 text-xs text-amber-200">
          {amapError}
        </div>
      )}

      {/* 模式 A：高德 JSAPI 2.0 3D 真实底图 */}
      {amapLoaded ? (
        <div ref={amapContainerRef} className="h-full w-full" />
      ) : (
        /* 模式 B：零配置交互式 GCJ-02 矢量地理视窗 */
        <svg viewBox="0 0 920 560" className="h-full w-full select-none">
          <defs>
            <radialGradient id="nightGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.42" />
              <stop offset="70%" stopColor="#0891b2" stopOpacity="0.12" />
              <stop offset="100%" stopColor="#0891b2" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="dayGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.44" />
              <stop offset="70%" stopColor="#d97706" stopOpacity="0.12" />
              <stop offset="100%" stopColor="#d97706" stopOpacity="0" />
            </radialGradient>
            <filter id="neonGlow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="3.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* 城市主干路网经纬参考线 */}
          {[110, 220, 330, 440].map((y) => (
            <line key={`h-${y}`} x1={0} y1={y} x2={920} y2={y} stroke="rgba(56,189,248,0.08)" strokeDasharray="4 6" />
          ))}
          {[160, 320, 480, 640, 800].map((x) => (
            <line key={`v-${x}`} x1={x} y1={0} x2={x} y2={560} stroke="rgba(56,189,248,0.08)" strokeDasharray="4 6" />
          ))}

          {/* 第一层：驾车等时圈多边形 + 时段潮汐光晕 */}
          {sites.map((site, idx) => {
            const isSelected = site.id === selectedSiteId;
            const isDedup = dedupSiteIds.includes(site.id);
            const color = SITE_PALETTE[idx % SITE_PALETTE.length];
            const centerXY = projection.toXY(site.location);
            const polyStr = site.isochronePolygon
              .map((pt) => {
                const { x, y } = projection.toXY(pt);
                return `${x.toFixed(1)},${y.toFixed(1)}`;
              })
              .join(' ');

            const intensityScore =
              timeLayer === 'night'
                ? site.scores.nightGapScore
                : timeLayer === 'day'
                  ? site.scores.dayFastChargeScore
                  : site.scores.totalScore;
            const glowRadius = 52 + (intensityScore / 100) * 62;

            return (
              <g key={site.id} className="cursor-pointer" onClick={() => onSelectSite(site.id)}>
                <circle
                  cx={centerXY.x}
                  cy={centerXY.y}
                  r={glowRadius}
                  fill={timeLayer === 'day' ? 'url(#dayGlow)' : 'url(#nightGlow)'}
                  opacity={isSelected ? 0.95 : 0.45}
                />
                {polyStr && (
                  <polygon
                    points={polyStr}
                    fill={color}
                    fillOpacity={isSelected ? 0.2 : isDedup ? 0.11 : 0.05}
                    stroke={color}
                    strokeWidth={isSelected ? 2.4 : isDedup ? 1.5 : 1}
                    strokeDasharray={isSelected ? undefined : '6 4'}
                    filter={isSelected ? 'url(#neonGlow)' : undefined}
                  />
                )}
              </g>
            );
          })}

          {/* 第二层：跨站去重联合覆盖连接虚线 */}
          {dedupPairLines.map(({ from, to }) => {
            const p1 = projection.toXY(from.location);
            const p2 = projection.toXY(to.location);
            return (
              <line
                key={`${from.id}-${to.id}`}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke="#38bdf8"
                strokeWidth={1.6}
                strokeDasharray="5 5"
                opacity={0.7}
              />
            );
          })}

          {/* 第三层：周边竞品充电站与商办/住宅 POI 分布 */}
          {sites.map((site) => {
            const isSelected = site.id === selectedSiteId;
            return site.nearbyPois.map((poi) => {
              const pt = projection.toXY({ lng: poi.lng, lat: poi.lat });
              const isCharger = poi.category === 'charger_fast' || poi.category === 'charger_slow';
              const fill =
                poi.category === 'charger_fast'
                  ? '#fb7185'
                  : poi.category === 'charger_slow'
                    ? '#f97316'
                    : poi.category === 'residential'
                      ? '#34d399'
                      : '#60a5fa';
              return (
                <circle
                  key={`${site.id}-${poi.id}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={isCharger ? (isSelected ? 5.2 : 3.8) : isSelected ? 4 : 2.8}
                  fill={fill}
                  stroke="#060a14"
                  strokeWidth={1.2}
                  opacity={isSelected ? 0.95 : 0.45}
                  className="cursor-pointer transition-all"
                  onMouseEnter={() =>
                    setHoveredPoi({
                      name: poi.name,
                      sub: isCharger
                        ? `竞品${poi.category === 'charger_fast' ? '快充' : '慢充'} · 约 ${poi.gunCount ?? 8} 枪 · 距候选点 ${poi.distanceMeters}m`
                        : `周边配套 · 距候选点 ${poi.distanceMeters}m`,
                      x: pt.x,
                      y: pt.y,
                    })
                  }
                  onMouseLeave={() => setHoveredPoi(null)}
                />
              );
            });
          })}

          {/* 第四层：候选超充站点 3D 评分立柱与交互标签 */}
          {sites.map((site, idx) => {
            const pt = projection.toXY(site.location);
            const isSelected = site.id === selectedSiteId;
            const color = getScoreColor(site.scores.totalScore);
            const barHeight =
              timeLayer === 'night'
                ? site.scores.nightGapScore * 0.48
                : timeLayer === 'day'
                  ? site.scores.dayFastChargeScore * 0.48
                  : site.scores.totalScore * 0.48;
            const badgeText = `#${idx + 1} ${site.name.slice(0, 7)} · ${site.scores.totalScore}分`;

            return (
              <g
                key={`marker-${site.id}`}
                className="cursor-pointer"
                onClick={() => onSelectSite(site.id)}
              >
                {/* 脉冲底座 */}
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isSelected ? 14 : 9}
                  fill={color}
                  fillOpacity={isSelected ? 0.24 : 0.14}
                  stroke={color}
                  strokeWidth={isSelected ? 2 : 1.2}
                />
                {/* 立体评分能量柱 */}
                <rect
                  x={pt.x - 4}
                  y={pt.y - barHeight}
                  width={8}
                  height={barHeight}
                  rx={3}
                  fill={color}
                  opacity={isSelected ? 0.95 : 0.65}
                  filter={isSelected ? 'url(#neonGlow)' : undefined}
                />
                <circle cx={pt.x} cy={pt.y} r={4.2} fill="#ffffff" />

                {/* 站点浮标名牌 */}
                <g transform={`translate(${pt.x + 12}, ${pt.y - barHeight - 6})`}>
                  <rect
                    x={0}
                    y={-15}
                    width={badgeText.length * 10.5 + 14}
                    height={22}
                    rx={6}
                    fill={isSelected ? 'rgba(8, 145, 178, 0.94)' : 'rgba(10, 17, 34, 0.88)'}
                    stroke={color}
                    strokeWidth={isSelected ? 1.5 : 1}
                  />
                  <text
                    x={8}
                    y={0}
                    fill="#f8fafc"
                    fontSize={11.5}
                    fontWeight={isSelected ? 700 : 500}
                  >
                    {badgeText}
                  </text>
                </g>
              </g>
            );
          })}

          {/* 悬停 POI 详情气泡 */}
          {hoveredPoi && (
            <g transform={`translate(${Math.min(640, Math.max(16, hoveredPoi.x + 12))}, ${Math.max(46, hoveredPoi.y - 26)})`}>
              <rect
                x={0}
                y={-22}
                width={256}
                height={42}
                rx={8}
                fill="rgba(7, 12, 24, 0.96)"
                stroke="rgba(56, 189, 248, 0.45)"
                strokeWidth={1}
              />
              <text x={10} y={-6} fill="#f1f5f9" fontSize={11.5} fontWeight={600}>
                {hoveredPoi.name}
              </text>
              <text x={10} y={11} fill="#94a3b8" fontSize={10}>
                {hoveredPoi.sub}
              </text>
            </g>
          )}
        </svg>
      )}

      {/* 左下角：当前选中地块空间速览 + 图例 */}
      <div className="absolute bottom-3 left-3 z-20 flex flex-col gap-2">
        {selectedSite && (
          <div className="rounded-xl border border-cyan-500/25 bg-[#091122]/92 px-3.5 py-2.5 backdrop-blur-md">
            <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
              <Zap className="h-3.5 w-3.5" />
              <span>{selectedSite.name}</span>
              <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] text-cyan-200">
                {selectedSite.scores.recommendedArchetype}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-300">
              <span>等时圈面积：<strong className="text-white">{selectedSite.isochroneAreaKm2} km²</strong></span>
              <span>夜间常驻：<strong className="text-cyan-300">{selectedSite.audience.nightPopulation.toLocaleString()}</strong></span>
              <span>日间到访：<strong className="text-amber-300">{selectedSite.audience.dayPopulation.toLocaleString()}</strong></span>
              <span>周边竞品快充：<strong className="text-rose-300">{selectedSite.competitorFastGuns} 枪</strong></span>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-700/70 bg-[#091122]/85 px-3 py-1.5 text-[11px] text-slate-300 backdrop-blur-md">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-cyan-400" /> 优选超充地块 (≥82)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400" /> 备选地块 (70-81)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-400" /> 竞品快充站 / 红海点
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" /> 高密住宅小区
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-blue-400" /> 商办 / 车场配套
          </span>
        </div>
      </div>

      {/* 右下角：矢量视窗缩放控件 */}
      {!amapLoaded && (
        <div className="absolute right-3 bottom-3 z-20 flex flex-col gap-1 rounded-xl border border-slate-700/70 bg-[#091122]/90 p-1.5 backdrop-blur-md">
          <button
            type="button"
            title="放大"
            onClick={() => setZoomScale((z) => Math.min(2.2, Number((z + 0.2).toFixed(2))))}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-cyan-500/20 hover:text-cyan-300"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="复位视角"
            onClick={() => setZoomScale(1)}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-cyan-500/20 hover:text-cyan-300"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="缩小"
            onClick={() => setZoomScale((z) => Math.max(0.6, Number((z - 0.2).toFixed(2))))}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-cyan-500/20 hover:text-cyan-300"
          >
            <Minus className="h-4 w-4" />
          </button>
          <div className="pt-0.5 text-center text-[10px] text-slate-500">{city.replace('市', '')}</div>
        </div>
      )}
    </div>
  );
};
