/**
 * 全国任意地点高德实时检索与地图点选评估引擎（基于高德 JS API 2.0 PlaceSearch / Geocoder）
 * - 支持用户输入全国任意城市/商圈/小区/停车场名称，或直接在 3D 地图上点击任意坐标；
 * - 实时调用高德云端检索真实坐标、标准行政区划与周边 1.5km 既有充电站/商办社区配套；
 * - 结合充翼四维选址评分与财务 ROI 沙盘，零冷启动秒级生成完整选址剖析卡片并纳入跨站去重对比。
 */

import type {
  CandidateSiteAnalysis,
  FinancialConfig,
  LngLat,
  NearbyPoi,
  SiteAudienceProfile,
} from '../../shared/types';
import {
  buildRealisticIsochronePolygon,
  calculateFinancialMetrics,
  computePolygonAreaKm2,
  evaluateSiteScores,
  haversineMeters,
} from '../../server/engine/scoringEngine';

export interface ResolvedLocationInfo {
  name: string;
  address: string;
  city: string;
  district: string;
  location: LngLat;
  fromLiveAmap: boolean;
}

/** 常见新一线/核心城市快捷体验锚点（支持无插件离线兜底与一键试玩） */
export const QUICK_NATIONWIDE_TARGETS: ResolvedLocationInfo[] = [
  {
    name: '杭州·未来科技城EFC欧美金融城',
    address: '浙江省杭州市余杭区景兴路与向往街交叉口',
    city: '杭州市',
    district: '余杭区',
    location: { lng: 120.0029, lat: 30.2788 },
    fromLiveAmap: false,
  },
  {
    name: '成都·天府软件园与大源社区',
    address: '四川省成都市武侯区天府大道中段1268号',
    city: '成都市',
    district: '高新区',
    location: { lng: 104.0665, lat: 30.5426 },
    fromLiveAmap: false,
  },
  {
    name: '广州·琶洲数字经济区与赤岗社区',
    address: '广东省广州市海珠区阅江中路与新港东路交界',
    city: '广州市',
    district: '海珠区',
    location: { lng: 113.3624, lat: 23.1066 },
    fromLiveAmap: false,
  },
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function loadAmapPlugin(pluginName: string): Promise<any> {
  return new Promise((resolve) => {
    const AMap = window.AMap;
    if (!AMap) {
      resolve(null);
      return;
    }
    if (AMap[pluginName.replace('AMap.', '')]) {
      resolve(AMap);
      return;
    }
    try {
      AMap.plugin([pluginName], () => resolve(window.AMap || null));
    } catch {
      resolve(null);
    }
  });
}

/** 通过高德 JSAPI PlaceSearch 实时搜索全国任意关键词 */
export async function searchNationwidePlace(keyword: string): Promise<ResolvedLocationInfo | null> {
  const q = keyword.trim();
  if (!q) return null;

  // 若高德 JSAPI 在线，优先走真实高德云端全国 POI 检索
  const AMap = await loadAmapPlugin('AMap.PlaceSearch');
  if (AMap?.PlaceSearch) {
    const live = await new Promise<ResolvedLocationInfo | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 5000);
      try {
        const ps = new AMap.PlaceSearch({ pageSize: 5, pageIndex: 1, extensions: 'all' });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ps.search(q, (status: string, result: any) => {
          clearTimeout(timer);
          const poi = result?.poiList?.pois?.[0];
          if (status === 'complete' && poi?.location) {
            const lng = typeof poi.location.getLng === 'function' ? poi.location.getLng() : Number(poi.location.lng);
            const lat = typeof poi.location.getLat === 'function' ? poi.location.getLat() : Number(poi.location.lat);
            resolve({
              name: poi.name || q,
              address: poi.address || `${poi.cityname || ''}${poi.adname || ''}${poi.name || q}`,
              city: poi.cityname || poi.pname || '全国自定义城市',
              district: poi.adname || '',
              location: { lng: Number(lng.toFixed(6)), lat: Number(lat.toFixed(6)) },
              fromLiveAmap: true,
            });
            return;
          }
          resolve(null);
        });
      } catch {
        clearTimeout(timer);
        resolve(null);
      }
    });
    if (live) return live;
  }

  // 兜底匹配内置快捷城市锚点
  const quickHit = QUICK_NATIONWIDE_TARGETS.find(
    (t) => t.name.includes(q) || t.city.includes(q) || q.includes(t.city.replace('市', ''))
  );
  if (quickHit) return quickHit;

  return null;
}

/** 地图自由点选：通过高德 Geocoder 逆地理编码真实地址与城市 */
export async function reverseGeocodePoint(location: LngLat): Promise<ResolvedLocationInfo> {
  const fallback: ResolvedLocationInfo = {
    name: `自定义候选点 (${location.lng.toFixed(4)}, ${location.lat.toFixed(4)})`,
    address: `GCJ-02 经度 ${location.lng.toFixed(5)}，纬度 ${location.lat.toFixed(5)}`,
    city: '自定义选址区',
    district: '地图点选',
    location,
    fromLiveAmap: false,
  };

  const AMap = await loadAmapPlugin('AMap.Geocoder');
  if (!AMap?.Geocoder) return fallback;

  return new Promise<ResolvedLocationInfo>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), 4500);
    try {
      const geocoder = new AMap.Geocoder({ radius: 500, extensions: 'all' });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      geocoder.getAddress([location.lng, location.lat], (status: string, result: any) => {
        clearTimeout(timer);
        const regeo = result?.regeocode;
        if (status === 'complete' && regeo) {
          const comp = regeo.addressComponent || {};
          const topPoi = regeo.pois?.[0];
          const city = (Array.isArray(comp.city) ? comp.province : comp.city) || comp.province || '自定义城市';
          const district = comp.district || '';
          const road = comp.street || comp.township || '';
          const poiName = topPoi?.name ? `${topPoi.name}周边地块` : `${district || road || '地图点选'}备选车场`;
          resolve({
            name: poiName,
            address: regeo.formattedAddress || `${city}${district}${road}`,
            city,
            district,
            location,
            fromLiveAmap: true,
          });
          return;
        }
        resolve(fallback);
      });
    } catch {
      clearTimeout(timer);
      resolve(fallback);
    }
  });
}

/** 实时查询指定坐标周边 1.5km 既有公共充电站与配套 POI */
export async function queryLiveNearbyEnvironment(location: LngLat): Promise<{
  totalChargers: number;
  chargers: NearbyPoi[];
  contextPois: NearbyPoi[];
  liveFetched: boolean;
}> {
  const AMap = await loadAmapPlugin('AMap.PlaceSearch');
  if (!AMap?.PlaceSearch) {
    return { totalChargers: 0, chargers: [], contextPois: [], liveFetched: false };
  }

  const searchNear = (keyword: string, radius: number, pageSize: number) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    new Promise<{ count: number; pois: any[] }>((resolve) => {
      const timer = setTimeout(() => resolve({ count: 0, pois: [] }), 4500);
      try {
        const ps = new AMap.PlaceSearch({ pageSize, pageIndex: 1 });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ps.searchNearBy(keyword, [location.lng, location.lat], radius, (status: string, result: any) => {
          clearTimeout(timer);
          if (status === 'complete' && result?.poiList) {
            resolve({
              count: Number(result.poiList.count || result.poiList.pois?.length || 0),
              pois: result.poiList.pois || [],
            });
            return;
          }
          resolve({ count: 0, pois: [] });
        });
      } catch {
        clearTimeout(timer);
        resolve({ count: 0, pois: [] });
      }
    });

  const [chargerRes, livingRes] = await Promise.all([
    searchNear('充电站', 1500, 12),
    searchNear('小区|写字楼|商场', 1200, 8),
  ]);

  const chargers: NearbyPoi[] = chargerRes.pois
    .filter((p) => p?.location)
    .slice(0, 10)
    .map((p, i) => {
      const lng = typeof p.location.getLng === 'function' ? p.location.getLng() : Number(p.location.lng);
      const lat = typeof p.location.getLat === 'function' ? p.location.getLat() : Number(p.location.lat);
      const isSlow = /慢充|交流|目的地/i.test(`${p.name || ''} ${p.type || ''}`);
      return {
        id: p.id || `live-chg-${i}`,
        name: p.name || '周边公共充电站',
        category: isSlow ? 'charger_slow' : 'charger_fast',
        lng,
        lat,
        distanceMeters: Math.round(haversineMeters(location, { lng, lat })),
        address: p.address || '',
      };
    });

  const contextPois: NearbyPoi[] = livingRes.pois
    .filter((p) => p?.location)
    .slice(0, 6)
    .map((p, i) => {
      const lng = typeof p.location.getLng === 'function' ? p.location.getLng() : Number(p.location.lng);
      const lat = typeof p.location.getLat === 'function' ? p.location.getLat() : Number(p.location.lat);
      const raw = `${p.name || ''} ${p.type || ''}`;
      const category: NearbyPoi['category'] = /写字楼|大厦|软件园|科技园|中心/i.test(raw)
        ? 'office'
        : /广场|商场|万达|购物|银泰/i.test(raw)
          ? 'mall'
          : 'residential';
      return {
        id: p.id || `live-ctx-${i}`,
        name: p.name || '周边配套',
        category,
        lng,
        lat,
        distanceMeters: Math.round(haversineMeters(location, { lng, lat })),
        address: p.address || '',
      };
    });

  return {
    totalChargers: chargerRes.count,
    chargers,
    contextPois,
    liveFetched: chargerRes.pois.length > 0 || livingRes.pois.length > 0,
  };
}

/** 将任意全国搜索或地图点选地点组装为完整可评估的 CandidateSiteAnalysis */
export async function evaluateNationwideCustomSite(params: {
  info: ResolvedLocationInfo;
  travelTimeMinutes: number;
  financialConfig: FinancialConfig;
}): Promise<CandidateSiteAnalysis> {
  const { info, travelTimeMinutes, financialConfig } = params;
  const env = await queryLiveNearbyEnvironment(info.location);

  // 基于真实高德周边充电站数量估算等效竞品快/慢充枪数
  const totalStations = env.totalChargers;
  const competitorFastGuns =
    totalStations > 0
      ? Math.max(8, Math.min(72, Math.round(totalStations * 0.42)))
      : 16;
  const competitorSlowGuns = Math.max(6, Math.round(competitorFastGuns * 0.6));

  // 基于周边真实小区 vs 商办密度自动推导日夜潮汐曲线与无私桩缺口特征
  const residentialCnt = env.contextPois.filter((p) => p.category === 'residential').length;
  const officeMallCnt = env.contextPois.filter((p) => p.category === 'office' || p.category === 'mall').length;
  const isResidentialHeavy = residentialCnt >= officeMallCnt;

  const timeScale = Math.pow(Math.max(5, Math.min(30, travelTimeMinutes)) / 10, 0.72);
  const seedHash = Math.abs(Math.sin(info.location.lng * 12.9898 + info.location.lat * 78.233));
  const dailyCore = Math.round((155000 + seedHash * 75000) * timeScale);
  const nightRatio = isResidentialHeavy ? 0.58 : 0.44;
  const noHomeChargerRate = isResidentialHeavy ? 0.68 : 0.56;
  const evPenetrationRate = /深圳|广州|杭州|上海|北京/.test(info.city) ? 0.39 : 0.33;

  const hourlyCurve = isResidentialHeavy
    ? [78, 72, 66, 61, 58, 60, 68, 76, 80, 74, 70, 72, 74, 71, 69, 73, 81, 88, 95, 99, 96, 91, 86, 82]
    : [38, 32, 28, 25, 24, 28, 42, 65, 86, 94, 92, 88, 90, 88, 86, 84, 86, 90, 82, 68, 56, 48, 44, 40];

  const audience: SiteAudienceProfile = {
    nightPopulation: Math.round(dailyCore * nightRatio),
    dayPopulation: Math.round(dailyCore * (1 - nightRatio)),
    hourlyCurve,
    ageBuckets: [
      { label: '25-34岁', ratio: 0.43 },
      { label: '35-44岁', ratio: 0.25 },
      { label: '19-24岁', ratio: 0.14 },
      { label: '45岁以上', ratio: 0.18 },
    ],
    sexBuckets: [
      { label: '男', ratio: 0.62 },
      { label: '女', ratio: 0.38 },
    ],
    occupationBuckets: isResidentialHeavy
      ? [
          { label: '社区常驻白领', ratio: 0.48 },
          { label: '网约/出租/货运司机', ratio: 0.15 },
          { label: '商业/生活服务业', ratio: 0.22 },
          { label: '个体及其他', ratio: 0.15 },
        ]
      : [
          { label: '科技/商办白领', ratio: 0.54 },
          { label: '商业/生活服务业', ratio: 0.21 },
          { label: '网约/出租/货运司机', ratio: 0.12 },
          { label: '科研/医疗及其他', ratio: 0.13 },
        ],
    evPenetrationRate,
    noHomeChargerRate,
  };

  const nearbyPois: NearbyPoi[] = [...env.chargers, ...env.contextPois];
  const polygon = buildRealisticIsochronePolygon(info.location, travelTimeMinutes, seedHash * 2.4);
  const scores = evaluateSiteScores({
    audience,
    nearbyPois,
    competitorFastGuns,
    competitorSlowGuns,
  });
  const financials = calculateFinancialMetrics(scores, audience, financialConfig);

  return {
    id: `custom-${Date.now()}-${Math.round(seedHash * 1000)}`,
    name: info.name,
    address: info.address,
    district: info.district || info.city,
    location: info.location,
    travelTimeMinutes,
    isochronePolygon: polygon,
    isochroneAreaKm2: computePolygonAreaKm2(polygon),
    audience,
    nearbyPois,
    competitorFastGuns,
    competitorSlowGuns,
    scores,
    financials,
    sourceMode: env.liveFetched ? 'HYBRID_AMAP' : 'SHOWCASE_PRESET',
  };
}
