/**
 * 现代浅色精密地图画布（对标 Apple Maps / 高德雅灰极简 3D 风格）
 * 1. 配置 AMAP_JS_KEY 后自动切换高德 JS API 2.0 极简浅色 3D 建筑地图；
 * 2. 未配置 JS Key 时展示现代浅色 GCJ-02 矢量地理视窗（清晰路网网格、半透明等时圈多边形、白底悬浮药丸标牌），桌面与手机单指均可顺滑交互。
 */

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { LocateFixed, Minus, Moon, Plus, Sun, Zap } from 'lucide-react';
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
  onChangeTimeLayer: (mode: TimeLayerMode) => void;
}

declare global {
  interface Window {
    _AMapSecurityConfig?: { securityJsCode: string };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    AMap?: any;
  }
}

const ISOCHRONE_PALETTE = [
  { stroke: '#059669', fill: '#10b981' },
  { stroke: '#2563eb', fill: '#3b82f6' },
  { stroke: '#d97706', fill: '#f59e0b' },
  { stroke: '#e11d48', fill: '#f43f5e' },
  { stroke: '#7c3aed', fill: '#8b5cf6' },
];

function scoreDotColor(score: number): string {
  if (score >= 80) return '#059669';
  if (score >= 65) return '#d97706';
  return '#e11d48';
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
  onChangeTimeLayer,
}) => {
  const uid = useId().replace(/:/g, '');
  const nightHeatId = `nightHeat_${uid}`;
  const dayHeatId = `dayHeat_${uid}`;
  const shadowId = `cardShadow_${uid}`;
  const [zoomScale, setZoomScale] = useState(1);
  const [hoveredPoi, setHoveredPoi] = useState<{ name: string; sub: string; x: number; y: number } | null>(null);
  const [amapLoaded, setAmapLoaded] = useState(false);
  const [amapError, setAmapError] = useState<string | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({ width: 720, height: 640 });
  const containerRef = useRef<HTMLDivElement | null>(null);
  const amapContainerRef = useRef<HTMLDivElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const amapInstanceRef = useRef<any>(null);

  // 动态响应容器尺寸，确保桌面横屏与手机竖屏下地图 100% 铺满且比例精准不裁切
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 120 && rect.height > 120) {
        setCanvasSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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
        setAmapError('高德 JSAPI 加载异常，已自动切回浅色矢量地图');
      }
    };
    script.onerror = () => setAmapError('高德 JSAPI 暂不可达，已使用内置矢量地图');
    document.head.appendChild(script);
  }, [amapJsKey, amapJsSecurityCode]);

  useEffect(() => {
    if (!amapLoaded || !window.AMap || !amapContainerRef.current || sites.length === 0) return;

    const AMap = window.AMap;
    const selected = sites.find((s) => s.id === selectedSiteId) ?? sites[0];

    if (!amapInstanceRef.current) {
      amapInstanceRef.current = new AMap.Map(amapContainerRef.current, {
        viewMode: '3D',
        pitch: 42,
        rotation: -8,
        zoom: 13.4,
        center: [selected.location.lng, selected.location.lat],
        mapStyle: 'amap://styles/whitesmoke',
        buildingAnimation: true,
      });
    } else {
      amapInstanceRef.current.clearMap();
      amapInstanceRef.current.setCenter([selected.location.lng, selected.location.lat]);
    }

    const map = amapInstanceRef.current;

    sites.forEach((site, idx) => {
      const isSelected = site.id === selectedSiteId;
      const palette = ISOCHRONE_PALETTE[idx % ISOCHRONE_PALETTE.length];

      if (site.isochronePolygon.length >= 3) {
        const poly = new AMap.Polygon({
          path: site.isochronePolygon.map((p) => [p.lng, p.lat]),
          fillColor: palette.fill,
          fillOpacity: isSelected ? 0.2 : 0.06,
          strokeColor: palette.stroke,
          strokeWeight: isSelected ? 2.5 : 1.2,
          strokeStyle: isSelected ? 'solid' : 'dashed',
        });
        poly.on('click', () => onSelectSite(site.id));
        map.add(poly);
      }

      const dot = scoreDotColor(site.scores.totalScore);
      const marker = new AMap.Marker({
        position: [site.location.lng, site.location.lat],
        title: site.name,
        content: `<div style="display:flex;align-items:center;gap:6px;padding:5px 10px;border-radius:999px;background:${isSelected ? '#0f172a' : '#ffffff'};color:${isSelected ? '#ffffff' : '#0f172a'};border:1.5px solid ${isSelected ? '#0f172a' : '#e2e8f0'};font-size:12px;font-weight:600;white-space:nowrap;box-shadow:0 4px 14px rgba(15,23,42,0.14);"><span style="width:8px;height:8px;border-radius:999px;background:${dot};display:inline-block;"></span><span>${site.scores.totalScore}分 · ${site.name.slice(0, 7)}</span></div>`,
        offset: new AMap.Pixel(-55, -18),
      });
      marker.on('click', () => onSelectSite(site.id));
      map.add(marker);
    });
  }, [amapLoaded, sites, selectedSiteId, timeLayer, onSelectSite]);

  const projection = useMemo(() => {
    const allPts: LngLat[] = [];
    for (const s of sites) {
      allPts.push(s.location);
      for (const pt of s.isochronePolygon) allPts.push(pt);
      for (const poi of s.nearbyPois) allPts.push({ lng: poi.lng, lat: poi.lat });
    }
    if (allPts.length === 0) {
      return { toXY: () => ({ x: 460, y: 290 }), centerLabel: '—' };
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
    const padLat = Math.max(0.005, (maxLat - minLat) * 0.15);
    const spanLng = Math.max(0.001, maxLng - minLng + padLng * 2);
    const spanLat = Math.max(0.001, maxLat - minLat + padLat * 2);
    const centerLng = (minLng + maxLng) / 2;
    const centerLat = (minLat + maxLat) / 2;

    const { width, height } = canvasSize;
    const cosLat = Math.cos((centerLat * Math.PI) / 180);
    const scaleX = (width * 0.84) / (spanLng * cosLat);
    const scaleY = (height * 0.72) / spanLat;
    const baseScale = Math.min(scaleX, scaleY) * zoomScale;

    return {
      toXY: (pt: LngLat) => ({
        x: width / 2 + (pt.lng - centerLng) * cosLat * baseScale,
        y: height * 0.46 - (pt.lat - centerLat) * baseScale,
      }),
      centerLabel: `${centerLng.toFixed(4)}°E, ${centerLat.toFixed(4)}°N`,
    };
  }, [sites, zoomScale, canvasSize]);

  const selectedSite = sites.find((s) => s.id === selectedSiteId) ?? sites[0];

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
    <div ref={containerRef} className="surface-card relative h-full w-full overflow-hidden rounded-2xl map-paper-grid">
      {/* 顶部悬浮信息胶囊 + 日夜图层分段切换器 */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-slate-200/90 bg-white/95 px-3 py-1.5 shadow-sm backdrop-blur">
          <span className="h-2 w-2 rounded-full bg-emerald-500" />
          <span className="max-w-[170px] truncate text-xs font-semibold text-slate-900 sm:max-w-none">
            {zoneName}
          </span>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums">
            驾车 {travelTimeMinutes} 分钟等时圈
          </span>
          <span className="hidden text-[11px] text-slate-400 xl:inline">
            {amapLoaded ? '高德 JSAPI 2.0 3D 底图' : `GCJ-02 · ${projection.centerLabel}`}
          </span>
        </div>

        {/* 桌面端地图内悬浮图层切换 */}
        <div className="pointer-events-auto hidden items-center rounded-full border border-slate-200/90 bg-white/95 p-0.5 shadow-sm backdrop-blur sm:flex">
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
              onClick={() => onChangeTimeLayer(id)}
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition ${
                timeLayer === id
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3 w-3" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {amapError && (
        <div className="absolute top-14 left-3 z-20 rounded-lg border border-amber-200 bg-amber-50/95 px-3 py-1 text-xs text-amber-800 shadow-xs">
          {amapError}
        </div>
      )}

      {amapLoaded ? (
        <div ref={amapContainerRef} className="h-full w-full" />
      ) : (
        <svg viewBox={`0 0 ${canvasSize.width} ${canvasSize.height}`} className="h-full w-full select-none">
          <defs>
            <radialGradient id={nightHeatId} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.26" />
              <stop offset="65%" stopColor="#10b981" stopOpacity="0.06" />
              <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
            </radialGradient>
            <radialGradient id={dayHeatId} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.28" />
              <stop offset="65%" stopColor="#f59e0b" stopOpacity="0.07" />
              <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
            </radialGradient>
            <filter id={shadowId} x="-20%" y="-20%" width="140%" height="150%">
              <feDropShadow dx="0" dy="3" stdDeviation="4" floodColor="#0f172a" floodOpacity="0.14" />
            </filter>
          </defs>

          {/* 现代城市底图主干道示意肌理（按画布尺寸自适应铺满） */}
          <g stroke="#ffffff" strokeLinecap="round" opacity="0.88">
            <path d={`M -20 ${canvasSize.height * 0.24} Q ${canvasSize.width * 0.35} ${canvasSize.height * 0.3} ${canvasSize.width * 0.65} ${canvasSize.height * 0.22} T ${canvasSize.width + 20} ${canvasSize.height * 0.27}`} fill="none" strokeWidth="7" />
            <path d={`M -20 ${canvasSize.height * 0.66} Q ${canvasSize.width * 0.4} ${canvasSize.height * 0.61} ${canvasSize.width * 0.72} ${canvasSize.height * 0.69} T ${canvasSize.width + 20} ${canvasSize.height * 0.63}`} fill="none" strokeWidth="6" />
            <path d={`M ${canvasSize.width * 0.28} -20 Q ${canvasSize.width * 0.32} ${canvasSize.height * 0.45} ${canvasSize.width * 0.25} ${canvasSize.height + 20}`} fill="none" strokeWidth="6" />
            <path d={`M ${canvasSize.width * 0.68} -20 Q ${canvasSize.width * 0.64} ${canvasSize.height * 0.48} ${canvasSize.width * 0.72} ${canvasSize.height + 20}`} fill="none" strokeWidth="7" />
            <path d={`M ${canvasSize.width * 0.48} -20 L ${canvasSize.width * 0.51} ${canvasSize.height + 20}`} fill="none" strokeWidth="3.5" opacity="0.7" />
            <path d={`M -20 ${canvasSize.height * 0.46} L ${canvasSize.width + 20} ${canvasSize.height * 0.48}`} fill="none" strokeWidth="3.5" opacity="0.7" />
          </g>

          {/* 1. 驾车等时圈多边形（含真实千舆 97 点高精度轮廓） */}
          {sites.map((site, idx) => {
            const isSelected = site.id === selectedSiteId;
            const isDedup = dedupSiteIds.includes(site.id);
            const palette = ISOCHRONE_PALETTE[idx % ISOCHRONE_PALETTE.length];
            const centerXY = projection.toXY(site.location);
            const polyStr = site.isochronePolygon
              .map((pt) => {
                const { x, y } = projection.toXY(pt);
                return `${x.toFixed(1)},${y.toFixed(1)}`;
              })
              .join(' ');
            const intensity =
              timeLayer === 'night'
                ? site.scores.nightGapScore
                : timeLayer === 'day'
                  ? site.scores.dayFastChargeScore
                  : site.scores.totalScore;
            const r = 56 + (intensity / 100) * 64;

            return (
              <g key={site.id} className="cursor-pointer" onClick={() => onSelectSite(site.id)}>
                <circle
                  cx={centerXY.x}
                  cy={centerXY.y}
                  r={r}
                  fill={timeLayer === 'day' ? `url(#${dayHeatId})` : `url(#${nightHeatId})`}
                  opacity={isSelected ? 1 : 0.45}
                />
                {polyStr && (
                  <polygon
                    points={polyStr}
                    fill={palette.fill}
                    fillOpacity={isSelected ? 0.16 : isDedup ? 0.08 : 0.03}
                    stroke={palette.stroke}
                    strokeWidth={isSelected ? 2.4 : isDedup ? 1.4 : 1}
                    strokeDasharray={isSelected ? undefined : '5 4'}
                  />
                )}
              </g>
            );
          })}

          {/* 2. 多站跨点去重连线 */}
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
                stroke="#059669"
                strokeWidth={1.6}
                strokeDasharray="4 4"
                opacity={0.65}
              />
            );
          })}

          {/* 3. 真实周边竞品充电站与配套散点 */}
          {sites.map((site) => {
            const isSelected = site.id === selectedSiteId;
            return site.nearbyPois.map((poi) => {
              const pt = projection.toXY({ lng: poi.lng, lat: poi.lat });
              const isCharger = poi.category === 'charger_fast' || poi.category === 'charger_slow';
              const fill =
                poi.category === 'charger_fast'
                  ? '#e11d48'
                  : poi.category === 'charger_slow'
                    ? '#f97316'
                    : poi.category === 'residential'
                      ? '#10b981'
                      : '#3b82f6';
              return (
                <circle
                  key={`${site.id}-${poi.id}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={isCharger ? (isSelected ? 5 : 3.6) : isSelected ? 4 : 2.8}
                  fill={fill}
                  stroke="#ffffff"
                  strokeWidth={1.6}
                  opacity={isSelected ? 0.95 : 0.42}
                  className="cursor-pointer transition-all"
                  onMouseEnter={() =>
                    setHoveredPoi({
                      name: poi.name,
                      sub: isCharger
                        ? `真实竞品${poi.category === 'charger_fast' ? '快充' : '慢充'} · 距候选点 ${poi.distanceMeters}m`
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

          {/* 4. 现代 Apple Maps 风格标牌（选中展开全名黑底胶囊，未选中用紧凑防遮挡白底胶囊） */}
          {sites.map((site, idx) => {
            const pt = projection.toXY(site.location);
            const isSelected = site.id === selectedSiteId;
            const dot = scoreDotColor(site.scores.totalScore);
            const shortName = site.name.slice(0, 6);
            const pillText = isSelected ? `#${idx + 1} ${shortName} · ${site.scores.totalScore}分` : `#${idx + 1} · ${site.scores.totalScore}分`;
            const pillW = isSelected ? pillText.length * 10.6 + 26 : pillText.length * 9.5 + 24;
            // 对垂直距离偏近的点位按序号做微幅错峰偏移，避免标牌叠加
            const offsetY = isSelected ? -38 : idx % 2 === 0 ? -34 : 12;

            return (
              <g key={`pin-${site.id}`} className="cursor-pointer" onClick={() => onSelectSite(site.id)}>
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isSelected ? 12 : 8}
                  fill={dot}
                  fillOpacity={isSelected ? 0.2 : 0.12}
                />
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isSelected ? 5.5 : 4.2}
                  fill={dot}
                  stroke="#ffffff"
                  strokeWidth={2.2}
                />

                <g transform={`translate(${pt.x - pillW / 2}, ${pt.y + offsetY})`} filter={`url(#${shadowId})`}>
                  <rect
                    x={0}
                    y={0}
                    width={pillW}
                    height={26}
                    rx={13}
                    fill={isSelected ? '#0f172a' : '#ffffff'}
                    stroke={isSelected ? '#0f172a' : '#e2e8f0'}
                    strokeWidth={1.2}
                  />
                  <circle cx={12} cy={13} r={3.6} fill={dot} />
                  <text
                    x={21}
                    y={17}
                    fill={isSelected ? '#ffffff' : '#0f172a'}
                    fontSize={11.5}
                    fontWeight={600}
                  >
                    {pillText}
                  </text>
                </g>
              </g>
            );
          })}

          {/* 悬停 POI 详情卡 */}
          {hoveredPoi && (
            <g
              transform={`translate(${Math.min(640, Math.max(16, hoveredPoi.x + 12))}, ${Math.max(54, hoveredPoi.y - 30)})`}
              filter={`url(#${shadowId})`}
            >
              <rect
                x={0}
                y={-22}
                width={260}
                height={44}
                rx={10}
                fill="#ffffff"
                stroke="#e2e8f0"
                strokeWidth={1}
              />
              <text x={11} y={-5} fill="#0f172a" fontSize={11.5} fontWeight={600}>
                {hoveredPoi.name.slice(0, 20)}
              </text>
              <text x={11} y={12} fill="#64748b" fontSize={10.5}>
                {hoveredPoi.sub}
              </text>
            </g>
          )}
        </svg>
      )}

      {/* 左下角：当前选中地块精炼摘要卡 */}
      {selectedSite && (
        <div className="absolute right-14 bottom-3 left-3 z-20 max-w-md rounded-2xl border border-slate-200/90 bg-white/95 px-3.5 py-2.5 shadow-md backdrop-blur sm:right-auto">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 truncate text-xs font-bold text-slate-900">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: scoreDotColor(selectedSite.scores.totalScore) }}
              />
              <span className="truncate">{selectedSite.name}</span>
            </div>
            <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
              {selectedSite.scores.recommendedArchetype}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-3.5 gap-y-1 text-[11px] text-slate-500 tabular-nums">
            <span>
              覆盖 <strong className="text-slate-900">{selectedSite.isochroneAreaKm2} km²</strong>
            </span>
            <span>
              夜间 <strong className="text-emerald-700">{selectedSite.audience.nightPopulation.toLocaleString()}</strong>
            </span>
            <span>
              日间 <strong className="text-amber-700">{selectedSite.audience.dayPopulation.toLocaleString()}</strong>
            </span>
            <span>
              竞品快充 <strong className="text-rose-600">{selectedSite.competitorFastGuns} 枪</strong>
            </span>
          </div>
          <div className="mt-1.5 hidden flex-wrap items-center gap-3 border-t border-slate-100 pt-1.5 text-[10px] text-slate-500 sm:flex">
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-emerald-600" /> 优选地块
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-rose-500" /> 高德实测竞品快充
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-blue-500" /> 商办/配套
            </span>
            <span className="ml-auto text-slate-400">
              {selectedSite.sourceMode === 'LIVE_QIANYU'
                ? '千舆实测等时圈 + 高德实测充电站'
                : selectedSite.sourceMode === 'HYBRID_AMAP'
                  ? '高德实测周边充电站'
                  : '示范数据集'}
            </span>
          </div>
        </div>
      )}

      {/* 右下角：极简白色缩放按钮组 */}
      {!amapLoaded && (
        <div className="absolute right-3 bottom-3 z-20 flex flex-col overflow-hidden rounded-xl border border-slate-200/90 bg-white/95 shadow-sm backdrop-blur">
          <button
            type="button"
            title="放大"
            onClick={() => setZoomScale((z) => Math.min(2.2, Number((z + 0.2).toFixed(2))))}
            className="flex h-9 w-9 items-center justify-center text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="复位"
            onClick={() => setZoomScale(1)}
            className="flex h-9 w-9 items-center justify-center border-y border-slate-100 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          >
            <LocateFixed className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="缩小"
            onClick={() => setZoomScale((z) => Math.max(0.6, Number((z - 0.2).toFixed(2))))}
            className="flex h-9 w-9 items-center justify-center text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          >
            <Minus className="h-4 w-4" />
          </button>
          <div className="border-t border-slate-100 py-1 text-center text-[10px] font-medium text-slate-400">
            {city.replace('市', '')}
          </div>
        </div>
      )}
    </div>
  );
};
