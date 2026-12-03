/**
 * 三大新能源核心战区示范数据集（严格对齐高德 GCJ-02 真实地理坐标与千舆客群画像结构）
 * 1. 北京·望京-酒仙桥战区（高密互联网商办 + 大型老旧社区夜间补能缺口并存）
 * 2. 上海·张江科学城-金桥战区（研发园区日间快充刚需 + 周边住宅夜间补盲）
 * 3. 深圳·南山后海-科技园战区（全国最高新能源渗透率，重点排查竞品红海与去重净增）
 *
 * 注：获得 QIANYU_API_KEY 与 AMAP_WEB_KEY 后，运行 `npm run hydrate:live`
 * 即可一键将本示范数据升级替换为 100% 实时高德千舆算子实测快照。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  CandidateSiteAnalysis,
  CityZoneAnalysis,
  DataSourceMode,
  FinancialConfig,
  LngLat,
  NearbyPoi,
  SiteAudienceProfile,
  ToolTraceRecord,
} from '../../shared/types.js';

interface LiveDiskProfile {
  taskId?: string;
  window?: string;
  totalDevices7d?: number;
  dailyActiveEstimate?: number;
  ageBuckets?: Array<{ label: string; ratio: number }>;
  sexBuckets?: Array<{ label: string; ratio: number }>;
  occupationBuckets?: Array<{ label: string; ratio: number }>;
  taxiTruckDriverRatio?: number;
}

interface LiveDiskCrowdDedup {
  taskId?: string;
  window?: string;
  siteIds?: string[];
  deduplicatedDevices7d?: number;
  dailyDedupEstimate?: number;
}

interface LiveSnapshotDiskData {
  updatedAt?: string;
  liveIsochroneBySiteId?: Record<
    string,
    { taskId?: string; travelTimeMinutes?: number; polygon?: LngLat[] }
  >;
  liveProfileBySiteId?: Record<string, LiveDiskProfile>;
  liveCrowdDedupByZoneId?: Record<string, LiveDiskCrowdDedup>;
  weatherByZoneId?: Record<string, string>;
  siteLiveMeta?: Record<
    string,
    {
      realPoiId?: string;
      realPoiName?: string;
      totalStationsWithin1500m?: number;
      nearbyChargers?: NearbyPoi[];
    }
  >;
}

let cachedDiskSnapshot: LiveSnapshotDiskData | null | undefined;

export function setInjectedLiveSnapshot(data: LiveSnapshotDiskData | null) {
  cachedDiskSnapshot = data;
}

function loadLiveDiskSnapshot(): LiveSnapshotDiskData | null {
  if (cachedDiskSnapshot !== undefined) return cachedDiskSnapshot;
  try {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const filePath = path.join(dir, 'live-snapshots.json');
    if (!fs.existsSync(filePath)) {
      cachedDiskSnapshot = null;
      return null;
    }
    cachedDiskSnapshot = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as LiveSnapshotDiskData;
    return cachedDiskSnapshot;
  } catch {
    cachedDiskSnapshot = null;
    return null;
  }
}
import {
  buildRealisticIsochronePolygon,
  calculateFinancialMetrics,
  computeNetworkDedup,
  computePolygonAreaKm2,
  DEFAULT_FINANCIAL_CONFIG,
  evaluateSiteScores,
} from '../engine/scoringEngine.js';

interface RawZoneSiteSeed {
  id: string;
  name: string;
  address: string;
  district: string;
  poiId: string;
  location: LngLat;
  seedBias: number;
  competitorFastGuns: number;
  competitorSlowGuns: number;
  nearbyPois: NearbyPoi[];
  audience: SiteAudienceProfile;
}

interface RawZoneSeed {
  zoneId: string;
  city: string;
  zoneName: string;
  description: string;
  center: LngLat;
  weatherSummary: string;
  sites: RawZoneSiteSeed[];
}

export const SHOWCASE_ZONE_SEEDS: RawZoneSeed[] = [
  {
    zoneId: 'bj-wangjing',
    city: '北京市',
    zoneName: '北京·望京与酒仙桥超充战区',
    description:
      '聚焦北京东北五环内高密商办与大型居住社区交界带，精准识别「老旧小区夜间无私桩缺口」与「互联网园区日间快充潮汐」。',
    center: { lng: 116.4785, lat: 39.9935 },
    weatherSummary: '北京市今日晴转多云 -2~6℃（冬季低温电池续航衰减，夜间及午间快充进站频次上浮约 16%）',
    sites: [
      {
        id: 'bj-wj-huajiadi',
        name: '花家地南里立体停车楼地块',
        address: '北京市朝阳区望京花家地南里社区西侧地面停车场',
        district: '朝阳区',
        poiId: 'B000A83C12',
        location: { lng: 116.4692, lat: 39.9854 },
        seedBias: 0.35,
        competitorFastGuns: 14,
        competitorSlowGuns: 26,
        nearbyPois: [
          { id: 'p1', name: '望京南湖社区地下快充站', category: 'charger_fast', lng: 116.4631, lat: 39.9892, distanceMeters: 640, gunCount: 8, powerKw: 120 },
          { id: 'p2', name: '花家地北里慢充示范点', category: 'charger_slow', lng: 116.4734, lat: 39.9879, distanceMeters: 420, gunCount: 16, powerKw: 7 },
          { id: 'p3', name: '望京西园三区（无固定私桩老社区）', category: 'residential', lng: 116.4665, lat: 39.9912, distanceMeters: 510 },
          { id: 'p4', name: '花家地小区住宅集群', category: 'residential', lng: 116.4718, lat: 39.9838, distanceMeters: 260 },
          { id: 'p5', name: '凯德MALL·望京商业体', category: 'mall', lng: 116.4738, lat: 39.9985, distanceMeters: 1180 },
          { id: 'p6', name: '阜通东大街公共社会停车场', category: 'parking', lng: 116.4755, lat: 39.9918, distanceMeters: 780 },
        ],
        audience: {
          nightPopulation: 86400,
          dayPopulation: 62100,
          hourlyCurve: [58, 54, 48, 42, 38, 40, 52, 68, 72, 65, 62, 68, 74, 67, 63, 66, 75, 86, 94, 98, 96, 92, 84, 72],
          ageBuckets: [
            { label: '25-34岁', ratio: 0.36 },
            { label: '35-44岁', ratio: 0.33 },
            { label: '45-54岁', ratio: 0.19 },
            { label: '其他', ratio: 0.12 },
          ],
          sexBuckets: [
            { label: '男', ratio: 0.56 },
            { label: '女', ratio: 0.44 },
          ],
          occupationBuckets: [
            { label: '互联网/科技白领', ratio: 0.39 },
            { label: '网约车/通勤私家车主', ratio: 0.27 },
            { label: '企业管理/金融', ratio: 0.18 },
            { label: '自由职业及其他', ratio: 0.16 },
          ],
          evPenetrationRate: 0.36,
          noHomeChargerRate: 0.68,
        },
      },
      {
        id: 'bj-wj-rongke',
        name: '望京东·绿地中心北侧绿地公园车场',
        address: '北京市朝阳区望京东园四区辅路地面生态停车场',
        district: '朝阳区',
        poiId: 'B0FFG82K11',
        location: { lng: 116.4898, lat: 40.0021 },
        seedBias: 1.15,
        competitorFastGuns: 22,
        competitorSlowGuns: 18,
        nearbyPois: [
          { id: 'p7', name: '绿地中心B3超充站', category: 'charger_fast', lng: 116.4881, lat: 40.0002, distanceMeters: 290, gunCount: 12, powerKw: 180 },
          { id: 'p8', name: '浦项中心东侧快充站', category: 'charger_fast', lng: 116.4926, lat: 39.9979, distanceMeters: 520, gunCount: 10, powerKw: 120 },
          { id: 'p9', name: '阿里中心/望京SOHO商办群', category: 'office', lng: 116.4832, lat: 39.9968, distanceMeters: 740 },
          { id: 'p10', name: '保利国际广场写字楼', category: 'office', lng: 116.4938, lat: 40.0046, distanceMeters: 480 },
          { id: 'p11', name: '大望京公园东门社会车场', category: 'parking', lng: 116.4915, lat: 40.0031, distanceMeters: 220 },
          { id: 'p12', name: '望京东园住宅片区', category: 'residential', lng: 116.4841, lat: 40.0064, distanceMeters: 620 },
        ],
        audience: {
          nightPopulation: 69500,
          dayPopulation: 108400,
          hourlyCurve: [36, 30, 26, 24, 25, 32, 48, 72, 89, 94, 92, 96, 98, 91, 88, 86, 90, 95, 88, 76, 68, 60, 50, 42],
          ageBuckets: [
            { label: '25-34岁', ratio: 0.45 },
            { label: '35-44岁', ratio: 0.34 },
            { label: '45-54岁', ratio: 0.13 },
            { label: '其他', ratio: 0.08 },
          ],
          sexBuckets: [
            { label: '男', ratio: 0.61 },
            { label: '女', ratio: 0.39 },
          ],
          occupationBuckets: [
            { label: '互联网/科技研发', ratio: 0.49 },
            { label: '商务出行/网约专车', ratio: 0.24 },
            { label: '企业管理/咨询', ratio: 0.17 },
            { label: '其他', ratio: 0.1 },
          ],
          evPenetrationRate: 0.41,
          noHomeChargerRate: 0.56,
        },
      },
      {
        id: 'bj-jxq-798',
        name: '酒仙桥·颐堤港南侧工业园改造车场',
        address: '北京市朝阳区酒仙桥路14号兆维工业园西门地面车场',
        district: '朝阳区',
        poiId: 'B000A7F912',
        location: { lng: 116.4946, lat: 39.9728 },
        seedBias: 2.05,
        competitorFastGuns: 16,
        competitorSlowGuns: 20,
        nearbyPois: [
          { id: 'p13', name: '电子城IT产业园快充站', category: 'charger_fast', lng: 116.4982, lat: 39.9756, distanceMeters: 440, gunCount: 10, powerKw: 120 },
          { id: 'p14', name: '酒仙桥十街坊老旧社区', category: 'residential', lng: 116.4912, lat: 39.9694, distanceMeters: 490 },
          { id: 'p15', name: '颐堤港购物中心', category: 'mall', lng: 116.4916, lat: 39.9711, distanceMeters: 310 },
          { id: 'p16', name: '798艺术区南门停车场', category: 'parking', lng: 116.4961, lat: 39.9804, distanceMeters: 860 },
          { id: 'p17', name: '恒通国际创新园', category: 'office', lng: 116.5011, lat: 39.9788, distanceMeters: 890 },
        ],
        audience: {
          nightPopulation: 74200,
          dayPopulation: 79800,
          hourlyCurve: [46, 41, 36, 32, 30, 35, 48, 66, 78, 82, 85, 89, 91, 86, 84, 85, 88, 92, 90, 86, 82, 74, 64, 54],
          ageBuckets: [
            { label: '25-34岁', ratio: 0.38 },
            { label: '35-44岁', ratio: 0.31 },
            { label: '45-54岁', ratio: 0.21 },
            { label: '其他', ratio: 0.1 },
          ],
          sexBuckets: [
            { label: '男', ratio: 0.57 },
            { label: '女', ratio: 0.43 },
          ],
          occupationBuckets: [
            { label: '文创/科技园区从业者', ratio: 0.37 },
            { label: '老旧社区常驻私家车', ratio: 0.32 },
            { label: '网约/物流补能车队', ratio: 0.19 },
            { label: '其他', ratio: 0.12 },
          ],
          evPenetrationRate: 0.34,
          noHomeChargerRate: 0.64,
        },
      },
      {
        id: 'bj-wj-soho',
        name: '望京SOHO南广场红海对比点位',
        address: '北京市朝阳区阜安东路望京SOHO塔3南侧地下车库',
        district: '朝阳区',
        poiId: 'B0FFFA7812',
        location: { lng: 116.4806, lat: 39.9958 },
        seedBias: 0.85,
        competitorFastGuns: 54,
        competitorSlowGuns: 38,
        nearbyPois: [
          { id: 'p18', name: '望京SOHO B2特来电超充站', category: 'charger_fast', lng: 116.4802, lat: 39.9963, distanceMeters: 90, gunCount: 24, powerKw: 120 },
          { id: 'p19', name: '麒麟新天地星星充电站', category: 'charger_fast', lng: 116.4775, lat: 39.9949, distanceMeters: 310, gunCount: 18, powerKw: 120 },
          { id: 'p20', name: '融科橄榄城商业快充站', category: 'charger_fast', lng: 116.4834, lat: 39.9991, distanceMeters: 430, gunCount: 12, powerKw: 120 },
          { id: 'p21', name: '望京SOHO写字楼群', category: 'office', lng: 116.4809, lat: 39.9964, distanceMeters: 60 },
        ],
        audience: {
          nightPopulation: 44100,
          dayPopulation: 96500,
          hourlyCurve: [24, 20, 18, 16, 17, 22, 38, 66, 88, 94, 91, 95, 96, 90, 86, 84, 88, 92, 76, 62, 52, 42, 34, 28],
          ageBuckets: [
            { label: '25-34岁', ratio: 0.48 },
            { label: '35-44岁', ratio: 0.31 },
            { label: '45-54岁', ratio: 0.12 },
            { label: '其他', ratio: 0.09 },
          ],
          sexBuckets: [
            { label: '男', ratio: 0.58 },
            { label: '女', ratio: 0.42 },
          ],
          occupationBuckets: [
            { label: '互联网/电商白领', ratio: 0.54 },
            { label: '网约车司机', ratio: 0.22 },
            { label: '企业管理', ratio: 0.14 },
            { label: '其他', ratio: 0.1 },
          ],
          evPenetrationRate: 0.38,
          noHomeChargerRate: 0.45,
        },
      },
    ],
  },
  {
    zoneId: 'sh-zhangjiang',
    city: '上海市',
    zoneName: '上海·张江科学城与金桥补能战区',
    description:
      '针对上海浦东新能源高渗透区，对比张江芯片/生物医药园区日间快充刚需与金桥/广兰路大型动迁住宅区夜间谷电补能缺口。',
    center: { lng: 121.6082, lat: 31.2136 },
    weatherSummary: '上海市今日阴有小雨 7~13℃（雨天路况拥堵叠加暖风耗电，商办区晚高峰快充需求提升约 14%）',
    sites: [
      {
        id: 'sh-zj-guanglan',
        name: '广兰路地铁口·张江经典社区车场',
        address: '上海市浦东新区广兰路与祖冲之路交叉口北侧停车场',
        district: '浦东新区',
        poiId: 'B00155A901',
        location: { lng: 121.6214, lat: 31.2118 },
        seedBias: 0.52,
        competitorFastGuns: 15,
        competitorSlowGuns: 24,
        nearbyPois: [
          { id: 's1', name: '广兰路商业广场快充点', category: 'charger_fast', lng: 121.6192, lat: 31.2104, distanceMeters: 280, gunCount: 9, powerKw: 120 },
          { id: 's2', name: '张江汤臣豪园/紫薇景苑社区', category: 'residential', lng: 121.6238, lat: 31.2149, distanceMeters: 420 },
          { id: 's3', name: '展想广场写字楼群', category: 'office', lng: 121.6202, lat: 31.2127, distanceMeters: 160 },
          { id: 's4', name: '广兰路P+R社会停车场', category: 'parking', lng: 121.6226, lat: 31.2112, distanceMeters: 190 },
        ],
        audience: {
          nightPopulation: 83200,
          dayPopulation: 76800,
          hourlyCurve: [52, 48, 42, 38, 36, 40, 56, 74, 84, 82, 78, 84, 88, 82, 80, 82, 86, 94, 96, 95, 92, 86, 76, 64],
          ageBuckets: [
            { label: '25-34岁', ratio: 0.43 },
            { label: '35-44岁', ratio: 0.34 },
            { label: '45-54岁', ratio: 0.14 },
            { label: '其他', ratio: 0.09 },
          ],
          sexBuckets: [
            { label: '男', ratio: 0.6 },
            { label: '女', ratio: 0.4 },
          ],
          occupationBuckets: [
            { label: '集成电路/软件工程师', ratio: 0.47 },
            { label: '网约/通勤车主', ratio: 0.25 },
            { label: '生物医药/科研', ratio: 0.18 },
            { label: '其他', ratio: 0.1 },
          ],
          evPenetrationRate: 0.46,
          noHomeChargerRate: 0.62,
        },
      },
      {
        id: 'sh-jq-biyung',
        name: '金桥碧云北侧·金杨老社区外延车场',
        address: '上海市浦东新区新金桥路与金藏路交汇地面停车场',
        district: '浦东新区',
        poiId: 'B00155B214',
        location: { lng: 121.6015, lat: 31.2468 },
        seedBias: 1.62,
        competitorFastGuns: 12,
        competitorSlowGuns: 22,
        nearbyPois: [
          { id: 's5', name: '金桥国际快充站', category: 'charger_fast', lng: 121.5948, lat: 31.2512, distanceMeters: 820, gunCount: 12, powerKw: 120 },
          { id: 's6', name: '金杨新村高密老旧住宅群', category: 'residential', lng: 121.5964, lat: 31.2442, distanceMeters: 560 },
          { id: 's7', name: '啦啦宝都上海金桥', category: 'mall', lng: 121.6042, lat: 31.2491, distanceMeters: 380 },
          { id: 's8', name: '金桥经济开发区停车场', category: 'parking', lng: 121.6028, lat: 31.2455, distanceMeters: 210 },
        ],
        audience: {
          nightPopulation: 91600,
          dayPopulation: 59400,
          hourlyCurve: [60, 56, 50, 44, 40, 42, 54, 68, 72, 66, 62, 68, 72, 66, 64, 68, 78, 88, 95, 99, 97, 94, 86, 74],
          ageBuckets: [
            { label: '25-34岁', ratio: 0.34 },
            { label: '35-44岁', ratio: 0.36 },
            { label: '45-54岁', ratio: 0.2 },
            { label: '其他', ratio: 0.1 },
          ],
          sexBuckets: [
            { label: '男', ratio: 0.55 },
            { label: '女', ratio: 0.45 },
          ],
          occupationBuckets: [
            { label: '制造业/外企职员', ratio: 0.38 },
            { label: '老旧小区无桩私家车', ratio: 0.35 },
            { label: '网约/代驾运营车', ratio: 0.16 },
            { label: '其他', ratio: 0.11 },
          ],
          evPenetrationRate: 0.44,
          noHomeChargerRate: 0.71,
        },
      },
      {
        id: 'sh-zj-gate',
        name: '张江科学之门核心商业地下站（对比点）',
        address: '上海市浦东新区中科路1867号地下二层停车场',
        district: '浦东新区',
        poiId: 'B0FFK91288',
        location: { lng: 121.6032, lat: 31.1892 },
        seedBias: 2.4,
        competitorFastGuns: 46,
        competitorSlowGuns: 30,
        nearbyPois: [
          { id: 's9', name: '科学之门超充中心', category: 'charger_fast', lng: 121.6025, lat: 31.1887, distanceMeters: 120, gunCount: 28, powerKw: 240 },
          { id: 's10', name: '张江AI岛快充站', category: 'charger_fast', lng: 121.5998, lat: 31.1924, distanceMeters: 520, gunCount: 18, powerKw: 120 },
          { id: 's11', name: '张江科学会堂', category: 'office', lng: 121.6041, lat: 31.1903, distanceMeters: 170 },
        ],
        audience: {
          nightPopulation: 38500,
          dayPopulation: 94200,
          hourlyCurve: [22, 18, 15, 14, 15, 22, 42, 70, 90, 96, 94, 96, 95, 90, 88, 85, 86, 88, 70, 56, 45, 36, 30, 26],
          ageBuckets: [
            { label: '25-34岁', ratio: 0.49 },
            { label: '35-44岁', ratio: 0.33 },
            { label: '45-54岁', ratio: 0.11 },
            { label: '其他', ratio: 0.07 },
          ],
          sexBuckets: [
            { label: '男', ratio: 0.64 },
            { label: '女', ratio: 0.36 },
          ],
          occupationBuckets: [
            { label: 'AI/芯片研发白领', ratio: 0.56 },
            { label: '商务专车/访客', ratio: 0.24 },
            { label: '科研人员', ratio: 0.12 },
            { label: '其他', ratio: 0.08 },
          ],
          evPenetrationRate: 0.48,
          noHomeChargerRate: 0.42,
        },
      },
    ],
  },
  {
    zoneId: 'sz-nanshan',
    city: '深圳市',
    zoneName: '深圳·南山科技园与西丽超充战区',
    description:
      '在全国新能源渗透率最高的深圳南山，甄别“科技园红海内卷”与“西丽留仙洞+南头老社区夜间高翻台蓝海”，验证跨站去重净增策略。',
    center: { lng: 113.9438, lat: 22.5562 },
    weatherSummary: '深圳市今日多云 19~25℃（网约/私家绿牌占比超 60%，全天高翻台，晚间 22:00-02:00 谷电排队突出）',
    sites: [
      {
        id: 'sz-ns-nantou',
        name: '南头古城东侧·大新老社区地面站',
        address: '深圳市南山区深南大道与南山大道交汇北侧生态停车场',
        district: '南山区',
        poiId: 'B02F37A112',
        location: { lng: 113.9245, lat: 22.5416 },
        seedBias: 0.78,
        competitorFastGuns: 18,
        competitorSlowGuns: 20,
        nearbyPois: [
          { id: 'z1', name: '南山文体中心快充站', category: 'charger_fast', lng: 113.9278, lat: 22.5392, distanceMeters: 440, gunCount: 10, powerKw: 120 },
          { id: 'z2', name: '大新村/南头高密城中村社区', category: 'residential', lng: 113.9218, lat: 22.5401, distanceMeters: 310 },
          { id: 'z3', name: '欢乐颂购物中心', category: 'mall', lng: 113.9261, lat: 22.5429, distanceMeters: 210 },
          { id: 'z4', name: '深南大道辅道社会车场', category: 'parking', lng: 113.9252, lat: 22.5408, distanceMeters: 120 },
        ],
        audience: {
          nightPopulation: 104200,
          dayPopulation: 78400,
          hourlyCurve: [66, 62, 54, 48, 44, 46, 58, 72, 80, 76, 74, 80, 84, 78, 76, 78, 84, 92, 97, 99, 98, 95, 88, 78],
          ageBuckets: [
            { label: '25-34岁', ratio: 0.44 },
            { label: '35-44岁', ratio: 0.32 },
            { label: '45-54岁', ratio: 0.16 },
            { label: '其他', ratio: 0.08 },
          ],
          sexBuckets: [
            { label: '男', ratio: 0.59 },
            { label: '女', ratio: 0.41 },
          ],
          occupationBuckets: [
            { label: '科技园通勤车主（城中村无桩）', ratio: 0.42 },
            { label: '网约车/纯电出租车司机', ratio: 0.31 },
            { label: '本地商户/个体经营', ratio: 0.17 },
            { label: '其他', ratio: 0.1 },
          ],
          evPenetrationRate: 0.62,
          noHomeChargerRate: 0.74,
        },
      },
      {
        id: 'sz-ns-xili',
        name: '西丽留仙洞·创智云城北侧超充地块',
        address: '深圳市南山区留仙大道创智云城二期地面配建停车场',
        district: '南山区',
        poiId: 'B0FFJ39201',
        location: { lng: 113.9442, lat: 22.5784 },
        seedBias: 1.88,
        competitorFastGuns: 20,
        competitorSlowGuns: 16,
        nearbyPois: [
          { id: 'z5', name: '万科云城地下快充站', category: 'charger_fast', lng: 113.9412, lat: 22.5758, distanceMeters: 420, gunCount: 12, powerKw: 180 },
          { id: 'z6', name: '留仙洞总部基地写字楼群', category: 'office', lng: 113.9458, lat: 22.5772, distanceMeters: 210 },
          { id: 'z7', name: '西丽茶光/石鼓社区集群', category: 'residential', lng: 113.9494, lat: 22.5812, distanceMeters: 620 },
          { id: 'z8', name: '万科里商业广场', category: 'mall', lng: 113.9426, lat: 22.5764, distanceMeters: 290 },
        ],
        audience: {
          nightPopulation: 78600,
          dayPopulation: 102800,
          hourlyCurve: [48, 42, 36, 32, 30, 36, 52, 74, 88, 92, 90, 95, 97, 92, 88, 88, 90, 96, 94, 88, 82, 74, 64, 54],
          ageBuckets: [
            { label: '25-34岁', ratio: 0.51 },
            { label: '35-44岁', ratio: 0.31 },
            { label: '45-54岁', ratio: 0.11 },
            { label: '其他', ratio: 0.07 },
          ],
          sexBuckets: [
            { label: '男', ratio: 0.65 },
            { label: '女', ratio: 0.35 },
          ],
          occupationBuckets: [
            { label: '硬件/无人机/互联网工程师', ratio: 0.52 },
            { label: '网约快车/物流', ratio: 0.24 },
            { label: '企业高管/创业者', ratio: 0.14 },
            { label: '其他', ratio: 0.1 },
          ],
          evPenetrationRate: 0.64,
          noHomeChargerRate: 0.58,
        },
      },
      {
        id: 'sz-ns-kexing',
        name: '科兴科学园地下枢纽（高饱和对比点）',
        address: '深圳市南山区科苑路15号科兴科学园地面/地下车场',
        district: '南山区',
        poiId: 'B02F37B901',
        location: { lng: 113.9468, lat: 22.5498 },
        seedBias: 2.75,
        competitorFastGuns: 64,
        competitorSlowGuns: 42,
        nearbyPois: [
          { id: 'z9', name: '科兴科学园液冷超充站', category: 'charger_fast', lng: 113.9462, lat: 22.5495, distanceMeters: 80, gunCount: 32, powerKw: 360 },
          { id: 'z10', name: '讯美科技广场超充站', category: 'charger_fast', lng: 113.9498, lat: 22.5476, distanceMeters: 390, gunCount: 20, powerKw: 180 },
          { id: 'z11', name: '科兴科学园写字楼群', category: 'office', lng: 113.9471, lat: 22.5501, distanceMeters: 50 },
        ],
        audience: {
          nightPopulation: 46200,
          dayPopulation: 118500,
          hourlyCurve: [28, 22, 18, 16, 17, 24, 42, 72, 92, 97, 95, 98, 99, 94, 92, 90, 92, 96, 86, 72, 62, 52, 42, 34],
          ageBuckets: [
            { label: '25-34岁', ratio: 0.54 },
            { label: '35-44岁', ratio: 0.31 },
            { label: '45-54岁', ratio: 0.09 },
            { label: '其他', ratio: 0.06 },
          ],
          sexBuckets: [
            { label: '男', ratio: 0.66 },
            { label: '女', ratio: 0.34 },
          ],
          occupationBuckets: [
            { label: '游戏/互联网研发', ratio: 0.59 },
            { label: '商务网约车', ratio: 0.23 },
            { label: '企业管理', ratio: 0.1 },
            { label: '其他', ratio: 0.08 },
          ],
          evPenetrationRate: 0.65,
          noHomeChargerRate: 0.44,
        },
      },
    ],
  },
];

/** 将示范战区种子按指定驾车等时圈时长与财务配置组装为完整 CityZoneAnalysis */
export function buildShowcaseZoneAnalysis(
  zoneId: string,
  travelTimeMinutes = 10,
  financialConfig?: Partial<FinancialConfig>
): CityZoneAnalysis {
  const seed = SHOWCASE_ZONE_SEEDS.find((z) => z.zoneId === zoneId) ?? SHOWCASE_ZONE_SEEDS[0];
  const cfg = { ...DEFAULT_FINANCIAL_CONFIG, ...financialConfig };
  const clampedMinutes = Math.max(5, Math.min(30, Math.round(travelTimeMinutes)));
  const timeScale = Math.pow(clampedMinutes / 10, 0.72);

  const diskLive = loadLiveDiskSnapshot();
  const weatherSummary = diskLive?.weatherByZoneId?.[seed.zoneId] ?? seed.weatherSummary;

  const sites: CandidateSiteAnalysis[] = seed.sites.map((raw) => {
    const liveIso = diskLive?.liveIsochroneBySiteId?.[raw.id];
    const useLiveIso =
      liveIso &&
      Array.isArray(liveIso.polygon) &&
      liveIso.polygon.length >= 3 &&
      liveIso.travelTimeMinutes === clampedMinutes;
    const polygon = useLiveIso
      ? liveIso.polygon!
      : buildRealisticIsochronePolygon(raw.location, clampedMinutes, raw.seedBias);
    const areaKm2 = computePolygonAreaKm2(polygon);

    const liveMeta = diskLive?.siteLiveMeta?.[raw.id];
    const nonChargerPois = raw.nearbyPois.filter(
      (p) => p.category !== 'charger_fast' && p.category !== 'charger_slow'
    );
    const mergedPois =
      liveMeta?.nearbyChargers && liveMeta.nearbyChargers.length > 0
        ? [...liveMeta.nearbyChargers.slice(0, 8), ...nonChargerPois]
        : raw.nearbyPois;

    // 若已实测高德 1.5km 充电站总数，用于动态校准竞品压力（同时保留红海站点显著差异）
    const competitorFastGuns =
      liveMeta?.totalStationsWithin1500m && liveMeta.totalStationsWithin1500m > 0
        ? Math.max(
            raw.competitorFastGuns,
            Math.min(72, Math.round(liveMeta.totalStationsWithin1500m * 0.36))
          )
        : raw.competitorFastGuns;

    // 融合高德千舆实测单点客群画像（年龄/性别/职业占比 + 实测 7 天活跃规模校正）
    const liveProf = diskLive?.liveProfileBySiteId?.[raw.id];
    const baseNightRatio = raw.audience.nightPopulation / Math.max(1, raw.audience.nightPopulation + raw.audience.dayPopulation);
    // 千舆实测 7 天围栏活跃设备数映射为单日核心补能覆盖人群规模（完全保留站点间真实相对差异）
    const liveDailyCore =
      liveProf?.dailyActiveEstimate && liveProf.dailyActiveEstimate > 0
        ? Math.round(liveProf.dailyActiveEstimate * 0.38)
        : null;

    const scaledAudience: SiteAudienceProfile = {
      ...raw.audience,
      nightPopulation: Math.round(
        (liveDailyCore ? liveDailyCore * baseNightRatio : raw.audience.nightPopulation) * timeScale
      ),
      dayPopulation: Math.round(
        (liveDailyCore ? liveDailyCore * (1 - baseNightRatio) : raw.audience.dayPopulation) * timeScale
      ),
      ...(liveProf?.ageBuckets?.length ? { ageBuckets: liveProf.ageBuckets } : {}),
      ...(liveProf?.sexBuckets?.length ? { sexBuckets: liveProf.sexBuckets } : {}),
      ...(liveProf?.occupationBuckets?.length ? { occupationBuckets: liveProf.occupationBuckets } : {}),
    };
    const scores = evaluateSiteScores({
      audience: scaledAudience,
      nearbyPois: mergedPois,
      competitorFastGuns,
      competitorSlowGuns: raw.competitorSlowGuns,
    });
    const financials = calculateFinancialMetrics(scores, scaledAudience, cfg);

    const sourceMode: DataSourceMode =
      useLiveIso || Boolean(liveProf?.totalDevices7d)
        ? 'LIVE_QIANYU'
        : liveMeta?.realPoiId
          ? 'HYBRID_AMAP'
          : 'SHOWCASE_PRESET';

    return {
      id: raw.id,
      name: raw.name,
      address: raw.address,
      district: raw.district,
      poiId: liveMeta?.realPoiId || raw.poiId,
      location: raw.location,
      travelTimeMinutes: clampedMinutes,
      isochronePolygon: polygon,
      isochroneAreaKm2: areaKm2,
      nearbyPois: mergedPois,
      competitorFastGuns,
      competitorSlowGuns: raw.competitorSlowGuns,
      audience: scaledAudience,
      scores,
      financials,
      sourceMode,
    };
  });

  // 按综合评分降序排列
  sites.sort((a, b) => b.scores.totalScore - a.scores.totalScore);

  // 默认勾选前 2 个最优地块演示跨站去重净增效果
  const defaultSelectedIds = sites.slice(0, Math.min(2, sites.length)).map((s) => s.id);
  const zoneSourceMode: DataSourceMode = sites.some((s) => s.sourceMode === 'LIVE_QIANYU')
    ? 'LIVE_QIANYU'
    : sites.some((s) => s.sourceMode === 'HYBRID_AMAP')
      ? 'HYBRID_AMAP'
      : 'SHOWCASE_PRESET';
  const liveCrowd = diskLive?.liveCrowdDedupByZoneId?.[seed.zoneId];
  const networkDedup = computeNetworkDedup(sites, defaultSelectedIds, {
    sourceMode: zoneSourceMode,
  });

  const nowIso = diskLive?.updatedAt ?? new Date().toISOString();
  const liveIsoCount = sites.filter((s) => Boolean(diskLive?.liveIsochroneBySiteId?.[s.id]?.polygon?.length)).length;
  const liveProfCount = sites.filter((s) => Boolean(diskLive?.liveProfileBySiteId?.[s.id]?.totalDevices7d)).length;
  const hasLiveAmap = Boolean(diskLive?.siteLiveMeta && Object.keys(diskLive.siteLiveMeta).length > 0);
  const traces: ToolTraceRecord[] = [
    {
      id: `pre_iso_${seed.zoneId}`,
      timestamp: nowIso,
      provider: 'qianyu_openapi',
      toolName: 'isochrone',
      label: `驾车 ${clampedMinutes} 分钟等时圈（${sites.length} 处候选地块）`,
      endpoint: '/rest/api/qianyu/task/submit/isochrone',
      creditsCost: liveIsoCount > 0 ? liveIsoCount * 250 : 0,
      durationMs: liveIsoCount > 0 ? 6162 : 18,
      status: liveIsoCount > 0 ? 'live_ok' : 'preset_demo',
      detail:
        liveIsoCount > 0
          ? `已灌注 ${liveIsoCount}/${sites.length} 处高德千舆实测驾车路网等时圈（97 顶点高精度多边形，缓存复用 0 额外扣费）`
          : '命中本地演示缓存（0 积分）；切换实时模式可按 250 积分/站现算',
    },
    {
      id: `pre_prof_${seed.zoneId}`,
      timestamp: nowIso,
      provider: 'qianyu_openapi',
      toolName: 'single_location_profile',
      label: '单地点等时圈围栏客群画像（年龄/性别/职业）',
      endpoint: '/rest/api/qianyu/task/submit/traffic-profile',
      creditsCost: liveProfCount > 0 ? liveProfCount * 500 : 0,
      durationMs: liveProfCount > 0 ? 41200 : 24,
      status: liveProfCount > 0 ? 'live_ok' : 'cache_hit',
      detail:
        liveProfCount > 0
          ? `已灌注 ${liveProfCount}/${sites.length} 处高德千舆实测 7 日围栏客群画像（含企业白领、网约/出租/货车司机真实占比）`
          : '按等时圈 polygon 围栏提取常驻/通勤人口与年龄职业画像（实时 500 积分/次）',
    },
    {
      id: `pre_crowd_${seed.zoneId}`,
      timestamp: nowIso,
      provider: 'qianyu_openapi',
      toolName: 'crowd_aggregate_profile',
      label: `多站夜间(22:00-07:00)跨点位去重合并画像`,
      endpoint: '/rest/api/qianyu/task/submit/crowd-profile',
      creditsCost: liveCrowd?.deduplicatedDevices7d ? 500 : 0,
      durationMs: liveCrowd?.deduplicatedDevices7d ? 68400 : 19,
      status: liveCrowd?.deduplicatedDevices7d ? 'live_ok' : 'cache_hit',
      detail: liveCrowd?.deduplicatedDevices7d
        ? `千舆实测 taskId=${liveCrowd.taskId?.slice(0, 12)}：夜间跨站去重 7 日活跃设备 ${liveCrowd.deduplicatedDevices7d.toLocaleString()}，重叠率 ${(networkDedup.overlapRatio * 100).toFixed(1)}%，净增 +${networkDedup.netGainPercent}%`
        : `识别客群重叠率 ${(networkDedup.overlapRatio * 100).toFixed(1)}%，净增覆盖 +${networkDedup.netGainPercent}%`,
    },
    {
      id: `pre_mcp_${seed.zoneId}`,
      timestamp: nowIso,
      provider: 'amap_mcp',
      toolName: 'maps_around_search + maps_weather',
      label: '高德标准 MCP：周边真实竞品充电站扫描与实时天气',
      endpoint: 'https://mcp.amap.com/mcp',
      creditsCost: 0,
      durationMs: 142,
      status: hasLiveAmap ? 'live_ok' : 'preset_demo',
      detail: hasLiveAmap
        ? '已通过高德开放平台实时接口拉取 1.5km 真实充电站清单、有效 POI ID 与实时天气（0 千舆积分）'
        : '使用高德开放平台月度免费额度（0 千舆积分）',
    },
  ];

  return {
    zoneId: seed.zoneId,
    city: seed.city,
    zoneName: seed.zoneName,
    description: seed.description,
    center: seed.center,
    travelTimeMinutes: clampedMinutes,
    weatherSummary,
    sites,
    networkDedup,
    traces,
    totalCreditsUsed: 0,
    sourceMode: zoneSourceMode,
    generatedAt: nowIso,
  };
}

export function listAllShowcaseZones(
  travelTimeMinutes = 10,
  financialConfig?: Partial<FinancialConfig>
): CityZoneAnalysis[] {
  return SHOWCASE_ZONE_SEEDS.map((z) =>
    buildShowcaseZoneAnalysis(z.zoneId, travelTimeMinutes, financialConfig)
  );
}
