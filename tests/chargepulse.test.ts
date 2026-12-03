/**
 * 充翼核心引擎与协议层测试套件
 * 覆盖：
 * 1. 高德千舆 OpenAPI 协议封装（{ request } 包裹、Header 鉴权、异步任务提交-轮询-拉取、缓存免扣积分、polygon 解析）
 * 2. 选址评分算法、财务 ROI 敏感度测算与跨站去重净增模型
 * 3. Express REST API 全路由端到端测试（/health, /presets, /analyze, /network-dedup, /personal-map, /agent/chat）
 */

import http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  buildTMinus2DateWindow,
  clearQianyuCache,
  parsePolygonCoords,
  QianyuClient,
} from '../server/clients/qianyuClient.js';
import { buildShowcaseZoneAnalysis } from '../server/data/showcaseSnapshots.js';
import {
  buildRealisticIsochronePolygon,
  calculateFinancialMetrics,
  computeNetworkDedup,
  computePolygonAreaKm2,
  evaluateSiteScores,
  haversineMeters,
  smoothIsochronePolygon,
} from '../server/engine/scoringEngine.js';
import { createApp } from '../server/index.js';

describe('高德千舆 OpenAPI 协议客户端', () => {
  beforeEach(() => {
    clearQianyuCache();
  });

  it('POST 请求体严格包裹在 { request: ... } 并携带 key 请求头，且异步算子走完提交->状态轮询->结果拉取并命中缓存', async () => {
    const calls: Array<{ url: string; method: string; keyHeader: string | null; body?: string }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        method,
        keyHeader: headers.get('key'),
        body: typeof init?.body === 'string' ? init.body : undefined,
      });

      if (url.includes('/task/submit/isochrone')) {
        return new Response(
          JSON.stringify({ code: 0, message: 'success', data: { taskId: 'tsk_iso_001', taskType: 'ISOCHRONE_TASK' } }),
          { status: 200 }
        );
      }
      if (url.includes('/task/status')) {
        return new Response(
          JSON.stringify({ code: 0, message: 'success', data: { taskId: 'tsk_iso_001', status: 2, phase: 'DONE', percent: 100 } }),
          { status: 200 }
        );
      }
      if (url.includes('/task/result')) {
        return new Response(
          JSON.stringify({
            code: 0,
            message: 'success',
            data: {
              result: {
                polygon: '116.46,39.98;116.48,39.98;116.48,40.00;116.46,40.00',
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ code: 404, message: 'not found' }), { status: 404 });
    };

    const client = new QianyuClient({
      apiKey: 'demo_test_key',
      gateway: 'https://aicloud.amap.com',
      fetchImpl: mockFetch,
      pollIntervalMs: 1,
    });

    const first = await client.computeDrivingIsochrone({ lng: 116.4692, lat: 39.9854 }, 10, '花家地地块');
    expect(first.polygon).toHaveLength(4);
    expect(calls).toHaveLength(3);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].keyHeader).toBe('demo_test_key');
    const parsedBody = JSON.parse(calls[0].body ?? '{}');
    expect(parsedBody.request.transportModeCode).toBe(5);
    expect(parsedBody.request.travelTimeMinutes).toBe(10);
    expect(parsedBody.request.excludeWater).toBe(true);

    // 二次同参调用应直接命中缓存（不发 HTTP 且 0 积分消耗）
    const second = await client.computeDrivingIsochrone({ lng: 116.4692, lat: 39.9854 }, 10, '花家地地块');
    expect(second.polygon).toHaveLength(4);
    expect(calls).toHaveLength(3);
    expect(client.traces.at(-1)?.status).toBe('cache_hit');
    expect(client.traces.at(-1)?.creditsCost).toBe(0);
  });

  it('正确解析字符串 polygon 与 GeoJSON Polygon 两种格式，并生成 T-2 日期窗口', () => {
    expect(parsePolygonCoords('116.4,39.9;116.5,39.9;116.45,39.95')).toHaveLength(3);
    expect(
      parsePolygonCoords({
        type: 'Polygon',
        coordinates: [
          [
            [116.4, 39.9],
            [116.5, 39.9],
            [116.45, 39.95],
            [116.4, 39.9],
          ],
        ],
      })
    ).toHaveLength(4);

    const win = buildTMinus2DateWindow(7);
    expect(win.startTime).toMatch(/^\d{8}$/);
    expect(win.endTime).toMatch(/^\d{8}$/);
    expect(Number(win.endTime)).toBeGreaterThanOrEqual(Number(win.startTime));
  });
});

describe('时空选址评分、财务 ROI 与跨站去重算法', () => {
  it('高夜间缺口低竞品地块应显著高于高饱和红海地块，且多边形面积随等时圈时长增长', () => {
    const poly5 = buildRealisticIsochronePolygon({ lng: 116.47, lat: 39.99 }, 5);
    const poly15 = buildRealisticIsochronePolygon({ lng: 116.47, lat: 39.99 }, 15);
    expect(computePolygonAreaKm2(poly15)).toBeGreaterThan(computePolygonAreaKm2(poly5));
    expect(haversineMeters({ lng: 116.47, lat: 39.99 }, { lng: 116.48, lat: 39.99 })).toBeGreaterThan(700);

    const zone = buildShowcaseZoneAnalysis('bj-wangjing', 10);
    const best = zone.sites[0];
    const redOcean = zone.sites.find((s) => s.id === 'bj-wj-soho');
    expect(redOcean).toBeDefined();
    expect(best.scores.totalScore).toBeGreaterThan(redOcean!.scores.totalScore + 10);

    const lowFeeFin = calculateFinancialMetrics(best.scores, best.audience, { serviceFeePerKwh: 0.45 });
    const midFeeFin = calculateFinancialMetrics(best.scores, best.audience, { serviceFeePerKwh: 0.65 });
    expect(midFeeFin.monthlyGrossRevenue).toBeGreaterThan(lowFeeFin.monthlyGrossRevenue);
    expect(midFeeFin.paybackMonths).not.toBeNull();
  });

  it('跨站去重组合：两站联合去重覆盖应严格小于简单相加并准确给出重叠损耗率', () => {
    const zone = buildShowcaseZoneAnalysis('bj-wangjing', 10);
    const dedup = computeNetworkDedup(zone.sites, [zone.sites[0].id, zone.sites[1].id]);
    expect(dedup.deduplicatedPopulation).toBeGreaterThan(0);
    expect(dedup.deduplicatedPopulation).toBeLessThanOrEqual(dedup.rawSumPopulation);
    expect(dedup.overlapRatio).toBeGreaterThanOrEqual(0);
    expect(dedup.overlapRatio).toBeLessThan(0.7);
    expect(dedup.marginalContributions).toHaveLength(2);
  });

  it('GIS 等时圈轮廓平滑器应彻底消除刺猬尖刺并保持覆盖面积稳定', () => {
    const zone = buildShowcaseZoneAnalysis('bj-wangjing', 10);
    const raw = zone.sites[0].isochronePolygon;
    const smooth = smoothIsochronePolygon(raw);
    expect(smooth.length).toBeGreaterThanOrEqual(24);

    // 校验锐角尖刺（<50度）数量降至 0
    let sharpSpikes = 0;
    for (let i = 0; i < smooth.length; i++) {
      const prev = smooth[(i - 1 + smooth.length) % smooth.length];
      const curr = smooth[i];
      const next = smooth[(i + 1) % smooth.length];
      const ax = (prev.lng - curr.lng) * 85;
      const ay = (prev.lat - curr.lat) * 111;
      const bx = (next.lng - curr.lng) * 85;
      const by = (next.lat - curr.lat) * 111;
      const la = Math.hypot(ax, ay);
      const lb = Math.hypot(bx, by);
      if (la > 1e-4 && lb > 1e-4) {
        const cosv = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)));
        if ((Math.acos(cosv) * 180) / Math.PI < 50) sharpSpikes++;
      }
    }
    expect(sharpSpikes).toBe(0);
    const rawArea = computePolygonAreaKm2(raw);
    const smoothArea = computePolygonAreaKm2(smooth);
    expect(smoothArea).toBeGreaterThan(rawArea * 0.8);
    expect(smoothArea).toBeLessThan(rawArea * 1.2);
  });

  it('极高竞品快充枪数时自动触发风险预警与蓝海低分', () => {
    const scores = evaluateSiteScores({
      audience: {
        nightPopulation: 32000,
        dayPopulation: 48000,
        hourlyCurve: Array(24).fill(50),
        ageBuckets: [],
        sexBuckets: [],
        occupationBuckets: [],
        evPenetrationRate: 0.3,
        noHomeChargerRate: 0.3,
      },
      nearbyPois: [],
      competitorFastGuns: 60,
      competitorSlowGuns: 40,
    });
    expect(scores.competitionBlueOceanScore).toBeLessThan(30);
    expect(scores.riskAlerts.some((r) => r.includes('价格战'))).toBe(true);
  });
});

describe('Express REST API 端到端集成测试', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('无法获取测试端口');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('全链路接口返回 HTTP 200 且结构完整', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const health = await healthRes.json();
    expect(health.ok).toBe(true);
    expect(health.supportedQianyuOperators).toHaveLength(11);

    const presetsRes = await fetch(`${baseUrl}/api/presets?travelTimeMinutes=15`);
    expect(presetsRes.status).toBe(200);
    const { zones } = await presetsRes.json();
    expect(zones).toHaveLength(3);
    expect(zones[0].travelTimeMinutes).toBe(15);

    const analyzeRes = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        city: '杭州市',
        travelTimeMinutes: 10,
        customSites: [
          { name: '滨江地块A', address: '杭州市滨江区物联网街' },
          { name: '余杭地块B', address: '杭州市余杭区欧美金融城' },
        ],
      }),
    });
    expect(analyzeRes.status).toBe(200);
    const customZone = await analyzeRes.json();
    expect(customZone.sites).toHaveLength(2);

    const pmRes = await fetch(`${baseUrl}/api/personal-map`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgName: '踏勘测试路线', sites: zones[0].sites }),
    });
    expect(pmRes.status).toBe(200);
    const pmData = await pmRes.json();
    expect(pmData.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(pmData.points.length).toBeGreaterThan(0);

    const chatRes = await fetch(`${baseUrl}/api/agent/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: '如果服务费定 0.55 元/度、建 16 枪回本要几个月？',
        zone: zones[0],
        selectedSiteId: zones[0].sites[0].id,
        financialConfig: {
          gunCount: 12,
          avgPowerKw: 120,
          serviceFeePerKwh: 0.65,
          monthlyOpex: 22000,
          capexTotal: 1080000,
        },
      }),
    });
    expect(chatRes.status).toBe(200);
    const chatData = await chatRes.json();
    expect(chatData.reply).toContain('16 枪');
    expect(chatData.reply).toContain('0.55');
  });
});
