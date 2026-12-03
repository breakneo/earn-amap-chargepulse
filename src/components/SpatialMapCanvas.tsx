/**
 * 现代浅色精密空间地图画布（高德 JS API 2.0 真 3D 建筑模式 + 零配置矢量兜底双引擎）
 * - 配置 AMAP_JS_KEY + AMAP_JS_SECURITY_CODE 后，启用高德 JS API 2.0 雅灰 3D 白模建筑地图、
 *   真实路网等时圈多边形、高德实测周边竞品充电站交互散点（点击弹窗）、跨站去重连线、2D/3D 一键视角切换与自适应视野；
 * - 未配置 JS Key 时自动启用浅色 GCJ-02 交互矢量视窗，确保零白屏。
 */

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Box, Crosshair, Loader2, LocateFixed, Minus, Moon, Plus, Search, Sun, Zap } from 'lucide-react';
import type { CandidateSiteAnalysis, LngLat, TimeLayerMode } from '../../shared/types';
import { smoothIsochronePolygon } from '../../server/engine/scoringEngine';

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
  searching?: boolean;
  onSelectSite: (siteId: string) => void;
  onChangeTimeLayer: (mode: TimeLayerMode) => void;
  onSearchAddress?: (keyword: string) => void;
  onPickMapLocation?: (loc: LngLat) => void;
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

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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
  searching = false,
  onSelectSite,
  onChangeTimeLayer,
  onSearchAddress,
  onPickMapLocation,
}) => {
  const uid = useId().replace(/:/g, '');
  const nightHeatId = `nightHeat_${uid}`;
  const dayHeatId = `dayHeat_${uid}`;
  const shadowId = `cardShadow_${uid}`;

  const [zoomScale, setZoomScale] = useState(1);
  const [is3D, setIs3D] = useState(true);
  const [pickMode, setPickMode] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [hoveredPoi, setHoveredPoi] = useState<{ name: string; sub: string; x: number; y: number } | null>(null);
  const [amapLoaded, setAmapLoaded] = useState(false);
  const [amapError, setAmapError] = useState<string | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({ width: 720, height: 640 });
  const pickModeRef = useRef(false);
  const onPickRef = useRef(onPickMapLocation);
  pickModeRef.current = pickMode;
  onPickRef.current = onPickMapLocation;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const amapContainerRef = useRef<HTMLDivElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const amapInstanceRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const infoWindowRef = useRef<any>(null);
  const lastCityRef = useRef<string>('');

  // 自适应容器尺寸（仅用于矢量兜底画布）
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

  // 按需动态加载高德 JS API 2.0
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
    script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(amapJsKey.trim())}&plugin=AMap.PlaceSearch,AMap.Geocoder`;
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

  // 组件卸载时销毁高德地图实例，防止 WebGL 上下文泄漏
  useEffect(() => {
    return () => {
      if (amapInstanceRef.current) {
        try {
          amapInstanceRef.current.destroy();
        } catch {
          // 忽略销毁异常
        }
        amapInstanceRef.current = null;
      }
    };
  }, []);

  // 2D / 3D 俯仰角平滑切换
  useEffect(() => {
    const map = amapInstanceRef.current;
    if (!map) return;
    try {
      map.setPitch(is3D ? 48 : 0);
      map.setRotation(is3D ? -10 : 0);
    } catch {
      // 忽略
    }
  }, [is3D]);

  // 高德 JS API 2.0 3D 真地图图层渲染与数据联动
  useEffect(() => {
    if (!amapLoaded || !window.AMap || !amapContainerRef.current || sites.length === 0) return;

    const AMap = window.AMap;
    const selected = sites.find((s) => s.id === selectedSiteId) ?? sites[0];

    if (!amapInstanceRef.current) {
      amapInstanceRef.current = new AMap.Map(amapContainerRef.current, {
        viewMode: '3D',
        pitch: is3D ? 42 : 0,
        rotation: is3D ? -8 : 0,
        zoom: 13.8,
        center: [selected.location.lng, selected.location.lat],
        mapStyle: 'amap://styles/normal',
        showBuildingBlock: true,
        buildingAnimation: true,
      });
      infoWindowRef.current = new AMap.InfoWindow({
        offset: new AMap.Pixel(0, -14),
        isCustom: false,
      });
      // 支持开启「地图点选建站」后，点击全国任意位置即刻落点评估
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      amapInstanceRef.current.on('click', (ev: any) => {
        if (!pickModeRef.current || !onPickRef.current || !ev?.lnglat) return;
        const lng = typeof ev.lnglat.getLng === 'function' ? ev.lnglat.getLng() : Number(ev.lnglat.lng);
        const lat = typeof ev.lnglat.getLat === 'function' ? ev.lnglat.getLat() : Number(ev.lnglat.lat);
        if (Number.isFinite(lng) && Number.isFinite(lat)) {
          setPickMode(false);
          onPickRef.current({ lng: Number(lng.toFixed(6)), lat: Number(lat.toFixed(6)) });
        }
      });
    }

    const map = amapInstanceRef.current;
    map.setDefaultCursor(pickMode ? 'crosshair' : 'grab');
    map.clearMap();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fitTargets: any[] = [];

    // 1. 绘制经 GIS 平滑去刺处理后的驾车可达等时圈轮廓（支持综合/夜间缺口/日间快充三态语义着色）
    sites.forEach((site, idx) => {
      const isSelected = site.id === selectedSiteId;
      const isDedup = dedupSiteIds.includes(site.id);
      const basePalette = ISOCHRONE_PALETTE[idx % ISOCHRONE_PALETTE.length];
      const strokeColor =
        timeLayer === 'night'
          ? site.scores.nightGapScore >= 85
            ? '#059669'
            : '#0d9488'
          : timeLayer === 'day'
            ? site.scores.dayFastChargeScore >= 85
              ? '#d97706'
              : '#f59e0b'
            : basePalette.stroke;
      const fillColor =
        timeLayer === 'night' ? '#10b981' : timeLayer === 'day' ? '#f59e0b' : basePalette.fill;

      if (site.isochronePolygon.length >= 3) {
        const smoothRing = smoothIsochronePolygon(site.isochronePolygon);
        const poly = new AMap.Polygon({
          path: smoothRing.map((p) => [p.lng, p.lat]),
          fillColor,
          fillOpacity: isSelected ? 0.16 : isDedup ? 0.06 : 0.025,
          strokeColor,
          strokeOpacity: isSelected ? 0.82 : isDedup ? 0.45 : 0.25,
          strokeWeight: isSelected ? 2.4 : isDedup ? 1.4 : 1,
          strokeStyle: isSelected ? 'solid' : 'dashed',
          lineJoin: 'round',
          lineCap: 'round',
          zIndex: isSelected ? 25 : 12,
        });
        poly.on('click', (ev: unknown) => {
          if (pickModeRef.current) {
            // 点图建站模式下允许穿透多边形落点
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const ll = (ev as any)?.lnglat;
            if (ll && onPickRef.current) {
              const lng = typeof ll.getLng === 'function' ? ll.getLng() : Number(ll.lng);
              const lat = typeof ll.getLat === 'function' ? ll.getLat() : Number(ll.lat);
              setPickMode(false);
              onPickRef.current({ lng: Number(lng.toFixed(6)), lat: Number(lat.toFixed(6)) });
            }
            return;
          }
          onSelectSite(site.id);
        });
        map.add(poly);
        if (isSelected) fitTargets.push(poly);
      }
    });

    // 2. 绘制跨站去重组合虚线连线
    const activeDedupSites = sites.filter((s) => dedupSiteIds.includes(s.id));
    for (let i = 0; i < activeDedupSites.length; i++) {
      for (let j = i + 1; j < activeDedupSites.length; j++) {
        const line = new AMap.Polyline({
          path: [
            [activeDedupSites[i].location.lng, activeDedupSites[i].location.lat],
            [activeDedupSites[j].location.lng, activeDedupSites[j].location.lat],
          ],
          strokeColor: '#059669',
          strokeWeight: 2.2,
          strokeStyle: 'dashed',
          strokeOpacity: 0.75,
          zIndex: 30,
        });
        map.add(line);
      }
    }

    // 3. 绘制高德实测周边竞品充电站与配套圆点（点击弹出真实详情 InfoWindow）
    sites.forEach((site) => {
      const isSelected = site.id === selectedSiteId;
      site.nearbyPois.forEach((poi) => {
        const isCharger = poi.category === 'charger_fast' || poi.category === 'charger_slow';
        const fillColor =
          poi.category === 'charger_fast'
            ? '#e11d48'
            : poi.category === 'charger_slow'
              ? '#f97316'
              : poi.category === 'residential'
                ? '#10b981'
                : '#3b82f6';
        const circle = new AMap.CircleMarker({
          center: [poi.lng, poi.lat],
          radius: isCharger ? (isSelected ? 6 : 4) : isSelected ? 5 : 3.5,
          strokeColor: '#ffffff',
          strokeWeight: 1.5,
          fillColor,
          fillOpacity: isSelected ? 0.92 : 0.45,
          zIndex: isSelected ? 40 : 20,
          cursor: 'pointer',
        });
        circle.on('click', () => {
          if (!infoWindowRef.current) return;
          const badge = isCharger
            ? poi.category === 'charger_fast'
              ? '高德实测竞品快充站'
              : '高德实测竞品慢充站'
            : '周边商办/社区配套';
          infoWindowRef.current.setContent(
            `<div style="padding:4px 2px;font-family:-apple-system,PingFang SC,sans-serif;min-width:180px;">
              <div style="font-size:12px;font-weight:700;color:#0f172a;">${escapeHtml(poi.name)}</div>
              <div style="margin-top:4px;font-size:11px;color:#475569;">${badge} · 距候选点 <strong>${poi.distanceMeters}m</strong></div>
              ${poi.address ? `<div style="margin-top:2px;font-size:10px;color:#94a3b8;">${escapeHtml(poi.address)}</div>` : ''}
            </div>`
          );
          infoWindowRef.current.open(map, [poi.lng, poi.lat]);
        });
        map.add(circle);
      });
    });

    // 4. 绘制候选超充站现代胶囊标牌
    sites.forEach((site, idx) => {
      const isSelected = site.id === selectedSiteId;
      const dot = scoreDotColor(site.scores.totalScore);
      const label = isSelected
        ? `#${idx + 1} ${escapeHtml(site.name.slice(0, 8))} · ${site.scores.totalScore}分`
        : `#${idx + 1} · ${site.scores.totalScore}分`;

      const marker = new AMap.Marker({
        position: [site.location.lng, site.location.lat],
        title: site.name,
        zIndex: isSelected ? 120 : 80,
        content: `<div style="display:inline-flex;align-items:center;gap:6px;padding:5px 11px;border-radius:999px;background:${isSelected ? '#0f172a' : '#ffffff'};color:${isSelected ? '#ffffff' : '#0f172a'};border:1.5px solid ${isSelected ? '#0f172a' : '#e2e8f0'};font-size:12px;font-weight:700;white-space:nowrap;box-shadow:0 6px 18px rgba(15,23,42,0.18);cursor:pointer;"><span style="width:8px;height:8px;border-radius:999px;background:${dot};display:inline-block;"></span><span>${label}</span></div>`,
        anchor: 'bottom-center',
        offset: new AMap.Pixel(0, -6),
      });
      marker.on('click', () => onSelectSite(site.id));
      map.add(marker);
      fitTargets.push(marker);
    });

    // 切换城市或首次进入时自动适配视野；同城点选则平滑飞镜
    if (lastCityRef.current !== `${city}:${zoneName}`) {
      lastCityRef.current = `${city}:${zoneName}`;
      try {
        map.setFitView(fitTargets, false, [80, 120, 60, 60], 14);
      } catch {
        map.setCenter([selected.location.lng, selected.location.lat]);
      }
    } else {
      map.panTo([selected.location.lng, selected.location.lat]);
    }
  }, [amapLoaded, sites, selectedSiteId, dedupSiteIds, timeLayer, city, zoneName, onSelectSite, is3D, pickMode]);

  const projection = useMemo(() => {
    const allPts: LngLat[] = [];
    for (const s of sites) {
      allPts.push(s.location);
      for (const pt of s.isochronePolygon) allPts.push(pt);
      for (const poi of s.nearbyPois) allPts.push({ lng: poi.lng, lat: poi.lat });
    }
    if (allPts.length === 0) {
      return { toXY: () => ({ x: 360, y: 300 }), centerLabel: '—' };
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

  const handleZoomIn = () => {
    if (amapLoaded && amapInstanceRef.current) {
      amapInstanceRef.current.zoomIn();
    } else {
      setZoomScale((z) => Math.min(2.2, Number((z + 0.2).toFixed(2))));
    }
  };

  const handleZoomOut = () => {
    if (amapLoaded && amapInstanceRef.current) {
      amapInstanceRef.current.zoomOut();
    } else {
      setZoomScale((z) => Math.max(0.6, Number((z - 0.2).toFixed(2))));
    }
  };

  const handleResetView = () => {
    if (amapLoaded && amapInstanceRef.current) {
      try {
        amapInstanceRef.current.setFitView(undefined, false, [80, 120, 60, 60], 14);
      } catch {
        if (selectedSite) {
          amapInstanceRef.current.setZoomAndCenter(13.2, [selectedSite.location.lng, selectedSite.location.lat]);
        }
      }
    } else {
      setZoomScale(1);
    }
  };

  return (
    <div ref={containerRef} className="surface-card relative h-full w-full overflow-hidden rounded-2xl map-paper-grid">
      {/* 顶部悬浮搜索栏（支持全国任意地点搜索与地图自由点选建站）+ 日夜图层切换 */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 z-20 flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* 全国任意地址一键搜索与地图点选 */}
          {onSearchAddress && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (searchInput.trim()) {
                  onSearchAddress(searchInput.trim());
                }
              }}
              className="pointer-events-auto flex min-w-0 flex-1 items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/95 py-1 pr-1 pl-3 shadow-sm backdrop-blur sm:max-w-md"
            >
              <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="搜全国任意城市/小区/停车场建超充站…"
                className="min-w-0 flex-1 bg-transparent text-xs text-slate-900 placeholder:text-slate-400 outline-none"
              />
              <button
                type="submit"
                disabled={searching || !searchInput.trim()}
                className="flex shrink-0 items-center gap-1 rounded-full bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40"
              >
                {searching ? <Loader2 className="h-3 w-3 animate-spin" /> : '评估'}
              </button>
              {onPickMapLocation && amapLoaded && (
                <button
                  type="button"
                  onClick={() => setPickMode((v) => !v)}
                  title="开启后点击地图任意位置即刻评估建站"
                  className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                    pickMode
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <Crosshair className="h-3 w-3" />
                  <span>{pickMode ? '请点地图' : '点图建站'}</span>
                </button>
              )}
            </form>
          )}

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

        {/* 次级状态轻胶囊：当前区域 + 驾车可达等时圈 + 点图引导 */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white/90 px-2.5 py-1 text-[11px] shadow-xs backdrop-blur">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            <span className="max-w-[175px] truncate font-semibold text-slate-800 sm:max-w-none">{zoneName}</span>
            <span className="text-slate-400">·</span>
            <span className="font-medium text-slate-600 tabular-nums">驾车 {travelTimeMinutes} 分钟可达轮廓</span>
            <span className="hidden text-emerald-700 xl:inline">
              · {amapLoaded ? `高德 JSAPI 2.0 ${is3D ? '3D' : '2D'}` : projection.centerLabel}
            </span>
          </div>
          {pickMode && (
            <div className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white shadow-sm">
              <Crosshair className="h-3 w-3" />
              <span>点击地图任意位置，即刻评估在此建超充站的客流与回本周期</span>
            </div>
          )}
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

          <g stroke="#ffffff" strokeLinecap="round" opacity="0.88">
            <path d={`M -20 ${canvasSize.height * 0.24} Q ${canvasSize.width * 0.35} ${canvasSize.height * 0.3} ${canvasSize.width * 0.65} ${canvasSize.height * 0.22} T ${canvasSize.width + 20} ${canvasSize.height * 0.27}`} fill="none" strokeWidth="7" />
            <path d={`M -20 ${canvasSize.height * 0.66} Q ${canvasSize.width * 0.4} ${canvasSize.height * 0.61} ${canvasSize.width * 0.72} ${canvasSize.height * 0.69} T ${canvasSize.width + 20} ${canvasSize.height * 0.63}`} fill="none" strokeWidth="6" />
            <path d={`M ${canvasSize.width * 0.28} -20 Q ${canvasSize.width * 0.32} ${canvasSize.height * 0.45} ${canvasSize.width * 0.25} ${canvasSize.height + 20}`} fill="none" strokeWidth="6" />
            <path d={`M ${canvasSize.width * 0.68} -20 Q ${canvasSize.width * 0.64} ${canvasSize.height * 0.48} ${canvasSize.width * 0.72} ${canvasSize.height + 20}`} fill="none" strokeWidth="7" />
            <path d={`M ${canvasSize.width * 0.48} -20 L ${canvasSize.width * 0.51} ${canvasSize.height + 20}`} fill="none" strokeWidth="3.5" opacity="0.7" />
            <path d={`M -20 ${canvasSize.height * 0.46} L ${canvasSize.width + 20} ${canvasSize.height * 0.48}`} fill="none" strokeWidth="3.5" opacity="0.7" />
          </g>

          {sites.map((site, idx) => {
            const isSelected = site.id === selectedSiteId;
            const isDedup = dedupSiteIds.includes(site.id);
            const palette = ISOCHRONE_PALETTE[idx % ISOCHRONE_PALETTE.length];
            const centerXY = projection.toXY(site.location);
            const polyStr = smoothIsochronePolygon(site.isochronePolygon)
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
                    fillOpacity={isSelected ? 0.14 : isDedup ? 0.06 : 0.025}
                    stroke={palette.stroke}
                    strokeWidth={isSelected ? 2.2 : isDedup ? 1.3 : 1}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    strokeDasharray={isSelected ? undefined : '5 4'}
                  />
                )}
              </g>
            );
          })}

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

          {sites.map((site, idx) => {
            const pt = projection.toXY(site.location);
            const isSelected = site.id === selectedSiteId;
            const dot = scoreDotColor(site.scores.totalScore);
            const shortName = site.name.slice(0, 6);
            const pillText = isSelected ? `#${idx + 1} ${shortName} · ${site.scores.totalScore}分` : `#${idx + 1} · ${site.scores.totalScore}分`;
            const pillW = isSelected ? pillText.length * 10.6 + 26 : pillText.length * 9.5 + 24;
            const offsetY = isSelected ? -38 : idx % 2 === 0 ? -34 : 12;

            return (
              <g key={`pin-${site.id}`} className="cursor-pointer" onClick={() => onSelectSite(site.id)}>
                <circle cx={pt.x} cy={pt.y} r={isSelected ? 12 : 8} fill={dot} fillOpacity={isSelected ? 0.2 : 0.12} />
                <circle cx={pt.x} cy={pt.y} r={isSelected ? 5.5 : 4.2} fill={dot} stroke="#ffffff" strokeWidth={2.2} />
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
                  <text x={21} y={17} fill={isSelected ? '#ffffff' : '#0f172a'} fontSize={11.5} fontWeight={600}>
                    {pillText}
                  </text>
                </g>
              </g>
            );
          })}

          {hoveredPoi && (
            <g
              transform={`translate(${Math.min(Math.max(16, canvasSize.width - 270), Math.max(16, hoveredPoi.x + 12))}, ${Math.max(54, hoveredPoi.y - 30)})`}
              filter={`url(#${shadowId})`}
            >
              <rect x={0} y={-22} width={260} height={44} rx={10} fill="#ffffff" stroke="#e2e8f0" strokeWidth={1} />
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

      {/* 左下角：当前选中地块精炼摘要卡（底部预留空间完整露出高德地图版权标识） */}
      {selectedSite && (
        <div
          className={`absolute right-14 left-3 z-20 max-w-md rounded-2xl border border-slate-200/90 bg-white/95 px-3.5 py-2.5 shadow-md backdrop-blur sm:right-auto ${
            amapLoaded ? 'bottom-8' : 'bottom-3'
          }`}
        >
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
              <span className="h-2 w-2 rounded-full bg-rose-500" /> 高德实测竞品快充（可点击）
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-blue-500" /> 商办/配套
            </span>
            <span className="ml-auto text-slate-400">
              {amapLoaded ? '高德 3D 实时底图' : 'GCJ-02 矢量底图'}
            </span>
          </div>
        </div>
      )}

      {/* 右下角：统一地图操控按钮组（真地图与矢量地图均支持，含 2D/3D 切换） */}
      <div className="absolute right-3 bottom-3 z-20 flex flex-col overflow-hidden rounded-xl border border-slate-200/90 bg-white/95 shadow-sm backdrop-blur">
        {amapLoaded && (
          <button
            type="button"
            title={is3D ? '切换 2D 俯视视角' : '切换 3D 立体视角'}
            onClick={() => setIs3D((v) => !v)}
            className={`flex h-9 w-9 items-center justify-center border-b border-slate-100 text-[11px] font-bold transition ${
              is3D ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {is3D ? '3D' : <Box className="h-3.5 w-3.5" />}
          </button>
        )}
        <button
          type="button"
          title="放大"
          onClick={handleZoomIn}
          className="flex h-9 w-9 items-center justify-center text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          title="适配全部地块视野"
          onClick={handleResetView}
          className="flex h-9 w-9 items-center justify-center border-y border-slate-100 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        >
          <LocateFixed className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="缩小"
          onClick={handleZoomOut}
          className="flex h-9 w-9 items-center justify-center text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        >
          <Minus className="h-4 w-4" />
        </button>
        <div className="border-t border-slate-100 py-1 text-center text-[10px] font-medium text-slate-400">
          {city.replace('市', '')}
        </div>
      </div>
    </div>
  );
};
