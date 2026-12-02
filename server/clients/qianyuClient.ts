/**
 * 高德千舆 OpenAPI & 千舆 MCP 客户端
 * 严格对齐官方 OpenAPI 契约（https://lbsai.amap.com/open-api）：
 * - 生产网关：https://aicloud.amap.com
 * - 路由前缀：/rest/api/qianyu
 * - POST 统一以 { request: ... } 包裹；GET 使用 Query String
 * - 鉴权 Header：key: <QIANYU_API_KEY>
 */

import crypto from 'node:crypto';
import type { LngLat, ToolTraceRecord } from '../../shared/types.js';

export const QIANYU_OPERATORS = [
  { code: 'geo', name: '地理编码', endpoint: '/rest/api/qianyu/lbs/geo', unitCredits: 15 },
  { code: 'regeocode', name: '逆地理编码（含AOI）', endpoint: '/rest/api/qianyu/lbs/regeocode', unitCredits: 15 },
  { code: 'text_search', name: '关键词地点搜索', endpoint: '/rest/api/qianyu/lbs/text-search', unitCredits: 15 },
  { code: 'direction', name: '路线规划', endpoint: '/rest/api/qianyu/lbs/direction', unitCredits: 1 },
  { code: 'ip_location', name: 'IP定位', endpoint: '/rest/api/qianyu/lbs/ip-location', unitCredits: 1 },
  { code: 'personal_map', name: '个人专属地图与二维码', endpoint: '/rest/api/qianyu/lbs/personal-map', unitCredits: 1 },
  { code: 'isochrone', name: '路网等时圈（驾车/步行）', endpoint: '/rest/api/qianyu/task/submit/isochrone', unitCredits: 250 },
  { code: 'single_location_profile', name: '单地点客群画像', endpoint: '/rest/api/qianyu/task/submit/traffic-profile', unitCredits: 500 },
  { code: 'crowd_aggregate_profile', name: '多地点跨点去重合并画像', endpoint: '/rest/api/qianyu/task/submit/crowd-profile', unitCredits: 500 },
  { code: 'get_task_status', name: '异步任务状态查询', endpoint: '/rest/api/qianyu/task/status', unitCredits: 0 },
  { code: 'get_task_result', name: '异步任务结果拉取', endpoint: '/rest/api/qianyu/task/result', unitCredits: 0 },
] as const;

export interface QianyuApiResponse<T = unknown> {
  code: number;
  message: string;
  traceId?: string;
  data: T;
}

export interface QianyuTaskSubmitData {
  taskId: string;
  taskType?: string;
  type?: string;
}

export interface QianyuTaskStatusData {
  taskId: string;
  status: number;
  statusName?: string;
  phase?: string;
  type?: string;
  percent?: number;
}

export interface QianyuPersonalMapResult {
  schemaUrl: string;
  qrCodeUrl?: string;
}

export interface QianyuClientOptions {
  apiKey?: string;
  gateway?: string;
  fetchImpl?: typeof fetch;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
}

/** 简单内存结果缓存，避免演示或反复刷新时重复扣减参赛积分 */
const responseCache = new Map<string, { expiresAt: number; data: unknown }>();
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 分钟缓存

let globalSessionCredits = 0;

export function getQianyuSessionStats() {
  return {
    sessionCreditsUsed: globalSessionCredits,
    cacheEntries: responseCache.size,
  };
}

export function clearQianyuCache() {
  responseCache.clear();
  globalSessionCredits = 0;
}

/** 将千舆等时圈响应中的 polygon 字符串或 GeoJSON 规范解析为 LngLat[] */
export function parsePolygonCoords(raw: unknown): LngLat[] {
  if (!raw) return [];
  if (typeof raw === 'string') {
    // 格式：lng1,lat1;lng2,lat2;...（或以 | 分隔多环，取主环）
    const primaryRing = raw.split('|')[0] ?? raw;
    return primaryRing
      .split(';')
      .map((pair) => pair.trim().split(','))
      .filter((parts) => parts.length >= 2)
      .map(([lngStr, latStr]) => ({ lng: Number(lngStr), lat: Number(latStr) }))
      .filter((p) => Number.isFinite(p.lng) && Number.isFinite(p.lat));
  }
  if (typeof raw === 'object' && raw !== null) {
    const obj = raw as Record<string, unknown>;
    if (obj.type === 'Polygon' && Array.isArray(obj.coordinates)) {
      const ring = obj.coordinates[0];
      if (Array.isArray(ring)) {
        return ring
          .filter((pt): pt is [number, number] => Array.isArray(pt) && pt.length >= 2)
          .map(([lng, lat]) => ({ lng: Number(lng), lat: Number(lat) }))
          .filter((p) => Number.isFinite(p.lng) && Number.isFinite(p.lat));
      }
    }
    if (obj.type === 'Feature' && obj.geometry) {
      return parsePolygonCoords(obj.geometry);
    }
    if (obj.type === 'FeatureCollection' && Array.isArray(obj.features) && obj.features.length > 0) {
      return parsePolygonCoords(obj.features[0]);
    }
    if (obj.polygon) return parsePolygonCoords(obj.polygon);
    if (obj.geojson) return parsePolygonCoords(obj.geojson);
    if (obj.boundary) return parsePolygonCoords(obj.boundary);
  }
  return [];
}

/** 计算 T-2 截止的近 7 天查询日期区间（符合千舆 single_location_profile 要求） */
export function buildTMinus2DateWindow(days = 7): { startTime: string; endTime: string } {
  const now = new Date();
  const end = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
  const start = new Date(end.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
  const fmt = (d: Date) =>
    `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return { startTime: fmt(start), endTime: fmt(end) };
}

export class QianyuClient {
  private readonly apiKey: string;
  private readonly gateway: string;
  private readonly fetchImpl: typeof fetch;
  private readonly pollIntervalMs: number;
  private readonly maxPollAttempts: number;
  public readonly traces: ToolTraceRecord[] = [];

  constructor(options: QianyuClientOptions = {}) {
    this.apiKey = (options.apiKey ?? process.env.QIANYU_API_KEY ?? '').trim();
    this.gateway = (options.gateway ?? process.env.QIANYU_GATEWAY ?? 'https://aicloud.amap.com').replace(/\/$/, '');
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.pollIntervalMs = options.pollIntervalMs ?? 1200;
    this.maxPollAttempts = options.maxPollAttempts ?? 25;
  }

  public isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  /** 构建标准 POST 请求体（严格遵循官方 Bo(e): { request: payload }） */
  public buildPostBody(payload: Record<string, unknown>): { request: Record<string, unknown> } {
    return { request: payload };
  }

  private makeCacheKey(endpoint: string, payload: Record<string, unknown>): string {
    const hash = crypto
      .createHash('sha256')
      .update(`${endpoint}:${JSON.stringify(payload)}`)
      .digest('hex')
      .slice(0, 16);
    return `${endpoint}:${hash}`;
  }

  private pushTrace(record: Omit<ToolTraceRecord, 'id' | 'timestamp'>) {
    this.traces.push({
      id: `tr_${crypto.randomBytes(4).toString('hex')}`,
      timestamp: new Date().toISOString(),
      ...record,
    });
  }

  private async requestJson<T>(
    method: 'GET' | 'POST',
    subPath: string,
    payload: Record<string, unknown>,
    meta: { toolName: string; label: string; unitCredits: number; cacheable?: boolean }
  ): Promise<T> {
    if (!this.isConfigured()) {
      throw new Error('未配置 QIANYU_API_KEY，无法发起实时千舆 OpenAPI 调用');
    }

    const endpoint = `/rest/api/qianyu/${subPath.replace(/^\//, '')}`;
    const cacheKey = this.makeCacheKey(endpoint, payload);

    if (meta.cacheable !== false) {
      const hit = responseCache.get(cacheKey);
      if (hit && hit.expiresAt > Date.now()) {
        this.pushTrace({
          provider: 'local_cache',
          toolName: meta.toolName,
          label: `${meta.label}（命中缓存免扣积分）`,
          endpoint,
          creditsCost: 0,
          durationMs: 1,
          status: 'cache_hit',
          detail: '命中 30 分钟本地结果缓存，节省参赛积分',
        });
        return hit.data as T;
      }
    }

    const startedAt = Date.now();
    const url = new URL(`${this.gateway}${endpoint}`);
    const init: RequestInit = {
      method,
      headers: {
        key: this.apiKey,
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
    };

    if (method === 'GET') {
      for (const [k, v] of Object.entries(payload)) {
        if (v !== undefined && v !== null) {
          url.searchParams.set(k, String(v));
        }
      }
    } else {
      init.body = JSON.stringify(this.buildPostBody(payload));
    }

    const resp = await this.fetchImpl(url.toString(), init);
    const durationMs = Date.now() - startedAt;
    if (!resp.ok) {
      throw new Error(`千舆接口 HTTP ${resp.status} (${endpoint})`);
    }
    const json = (await resp.json()) as QianyuApiResponse<T>;
    if (json.code !== 0) {
      throw new Error(`千舆业务错误 [${json.code}]: ${json.message} (${endpoint})`);
    }

    globalSessionCredits += meta.unitCredits;
    if (meta.cacheable !== false) {
      responseCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: json.data });
    }

    this.pushTrace({
      provider: 'qianyu_openapi',
      toolName: meta.toolName,
      label: meta.label,
      endpoint,
      creditsCost: meta.unitCredits,
      durationMs,
      status: 'live_ok',
      detail: json.traceId ? `traceId=${json.traceId}` : '实时计算成功',
    });

    return json.data;
  }

  /** 地理编码：地址 -> GCJ-02 经纬度（15 积分） */
  async geocode(address: string, city?: string) {
    return this.requestJson<{ geocodes?: Array<{ location: string; formattedAddress?: string; district?: string }> }>(
      'POST',
      'lbs/geo',
      { address, ...(city ? { city } : {}) },
      { toolName: 'geo', label: `千舆地理编码：${address}`, unitCredits: 15 }
    );
  }

  /** 关键词地点搜索（15 积分） */
  async textSearch(keywords: string, city?: string, offset = 15) {
    return this.requestJson<{
      result?: { pois?: Array<{ id: string; name: string; location: string; address?: string; type?: string }> };
    }>(
      'POST',
      'lbs/text-search',
      { keywords, ...(city ? { city, cityLimit: true } : {}), offset, page: 1 },
      { toolName: 'text_search', label: `千舆POI搜索：${keywords}`, unitCredits: 15 }
    );
  }

  /** 生成高德 App 个人专属地图链接与二维码（1 积分） */
  async createPersonalMap(
    orgName: string,
    points: Array<{ name: string; lon: number; lat: number; poiId?: string }>
  ): Promise<QianyuPersonalMapResult> {
    return this.requestJson<QianyuPersonalMapResult>(
      'POST',
      'lbs/personal-map',
      {
        orgName,
        sceneType: 1,
        lineList: [
          {
            title: '超充站实地踏勘主路线',
            pointInfoList: points.slice(0, 16),
          },
        ],
      },
      { toolName: 'personal_map', label: '生成高德专属踏勘地图', unitCredits: 1, cacheable: false }
    );
  }

  /** 异步空间分析任务通用提交与轮询 */
  private async submitAndPollTask<T>(
    subPath: string,
    payload: Record<string, unknown>,
    meta: { toolName: string; label: string; unitCredits: number }
  ): Promise<T> {
    const cacheKey = this.makeCacheKey(`/rest/api/qianyu/${subPath}`, payload);
    const hit = responseCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      this.pushTrace({
        provider: 'local_cache',
        toolName: meta.toolName,
        label: `${meta.label}（命中缓存免扣积分）`,
        endpoint: `/rest/api/qianyu/${subPath}`,
        creditsCost: 0,
        durationMs: 1,
        status: 'cache_hit',
        detail: '命中 30 分钟本地算子缓存',
      });
      return hit.data as T;
    }

    const requestId = `cp_${crypto.randomBytes(6).toString('hex')}`;
    const submitData = await this.requestJson<QianyuTaskSubmitData>(
      'POST',
      subPath,
      { ...payload, requestId },
      { ...meta, cacheable: false }
    );

    const taskId = submitData.taskId;
    const taskType = submitData.taskType ?? submitData.type;
    if (!taskId) {
      throw new Error(`千舆异步任务未返回 taskId (${subPath})`);
    }

    // 轮询任务状态（0 积分）
    for (let attempt = 0; attempt < this.maxPollAttempts; attempt++) {
      const statusData = await this.requestJson<QianyuTaskStatusData>(
        'GET',
        'task/status',
        { taskId, ...(taskType ? { taskType } : {}) },
        { toolName: 'get_task_status', label: `轮询任务状态 (${taskId.slice(0, 8)})`, unitCredits: 0, cacheable: false }
      );
      if (
        statusData.phase === 'COMPLETED' ||
        statusData.phase === 'DONE' ||
        statusData.status === 2 ||
        statusData.percent === 100
      ) {
        break;
      }
      if (statusData.phase === 'FAILED' || statusData.status === 3 || statusData.status === -1) {
        throw new Error(`千舆空间算子任务执行失败 (${taskId}): ${statusData.statusName ?? 'FAILED'}`);
      }
      await new Promise((r) => setTimeout(r, this.pollIntervalMs));
    }

    const resultData = await this.requestJson<T>(
      'GET',
      'task/result',
      { taskId, ...(taskType ? { taskType } : {}) },
      { toolName: 'get_task_result', label: `拉取算子结果 (${meta.toolName})`, unitCredits: 0, cacheable: false }
    );

    responseCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: resultData });
    return resultData;
  }

  /**
   * 独占算子 1：驾车路网等时圈（250 积分/任务）
   * transportModeCode: 5 = 驾车距离，calculateMethod: 3 = 融合
   */
  async computeDrivingIsochrone(
    origin: LngLat,
    travelTimeMinutes: number,
    originName: string
  ): Promise<{ polygon: LngLat[]; raw: unknown }> {
    const raw = await this.submitAndPollTask<Record<string, unknown>>(
      'task/submit/isochrone',
      {
        location: `${origin.lng},${origin.lat}`,
        travelTimeMinutes: Math.max(1, Math.min(60, Math.round(travelTimeMinutes))),
        transportModeCode: 5,
        calculateMethod: 3,
        smooth: true,
        excludeWater: true,
        originName: originName.slice(0, 128),
      },
      { toolName: 'isochrone', label: `驾车 ${travelTimeMinutes} 分钟等时圈：${originName}`, unitCredits: 250 }
    );
    const polygon = parsePolygonCoords(raw?.result ?? raw);
    return { polygon, raw };
  }

  /**
   * 独占算子 2：单地点客群画像（500 积分/任务）
   * 支持将等时圈 polygon 直接作为围栏传入，查询真实到访规模与人群画像
   */
  async querySingleLocationProfile(params: {
    label: string;
    location: LngLat;
    polygon?: LngLat[];
    radius?: number;
    startTime?: string;
    endTime?: string;
  }) {
    const win = params.startTime && params.endTime ? { startTime: params.startTime, endTime: params.endTime } : buildTMinus2DateWindow(7);
    const area =
      params.polygon && params.polygon.length >= 3
        ? { polygon: params.polygon.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';') }
        : { location: `${params.location.lng},${params.location.lat}`, radius: params.radius ?? 1500 };

    return this.submitAndPollTask<Record<string, unknown>>(
      'task/submit/traffic-profile',
      {
        area,
        startTime: win.startTime,
        endTime: win.endTime,
        profileKeys: ['sex', 'age', 'occupation'],
        exact: true,
      },
      { toolName: 'single_location_profile', label: `单地点客群画像：${params.label}`, unitCredits: 500 }
    );
  }

  /**
   * 独占算子 3：多地点合并去重人群画像（500 积分/任务）
   * 一次传入 1-200 个候选点围栏 + 可选日/夜时段（如 22-7 跨午夜），返回跨站点去重后的联合客群
   */
  async queryCrowdAggregateProfile(params: {
    locations: Array<{
      label: string;
      location: LngLat;
      polygon?: LngLat[];
      radius?: number;
      dailyStartHour?: number;
      dailyEndHour?: number;
    }>;
    startTime?: string;
    endTime?: string;
  }) {
    const win = params.startTime && params.endTime ? { startTime: params.startTime, endTime: params.endTime } : buildTMinus2DateWindow(7);
    const formattedLocations = params.locations.slice(0, 200).map((loc) => ({
      label: loc.label,
      area:
        loc.polygon && loc.polygon.length >= 3
          ? { polygon: loc.polygon.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';') }
          : { location: `${loc.location.lng},${loc.location.lat}`, radius: loc.radius ?? 1500 },
      ...(loc.dailyStartHour !== undefined && loc.dailyEndHour !== undefined
        ? { dailyStartHour: loc.dailyStartHour, dailyEndHour: loc.dailyEndHour }
        : {}),
    }));

    return this.submitAndPollTask<Record<string, unknown>>(
      'task/submit/crowd-profile',
      {
        locations: formattedLocations,
        startTime: win.startTime,
        endTime: win.endTime,
        profileKeys: ['sex', 'age', 'occupation'],
      },
      {
        toolName: 'crowd_aggregate_profile',
        label: `多地点跨点去重合并画像（${formattedLocations.length} 处）`,
        unitCredits: 500,
      }
    );
  }
}
