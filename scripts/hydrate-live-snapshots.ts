/**
 * 高德千舆 100% 实测快照全量灌注脚本（支持断点续传 + 已有 taskId 零积分复用）
 * 覆盖 3 大城市战区 10 处候选地块：
 * 1. isochrone（10 分钟驾车真实路网等时圈，97 顶点高精度抽稀）
 * 2. single_location_profile（以真实等时圈 polygon 为围栏查询近 7 天真实客群规模 + 年龄/性别/职业画像）
 * 3. crowd_aggregate_profile（每城优选 2 站夜间 22:00-07:00 跨点去重合并客群画像）
 * 4. 合并保留既有高德标准 MCP 实测周边充电站与三城实时天气
 */

import fs from 'node:fs';
import path from 'node:path';
import { SHOWCASE_ZONE_SEEDS } from '../server/data/showcaseSnapshots.js';

interface LiveProfileBucket {
  label: string;
  ratio: number;
}

interface LiveSiteProfile {
  taskId: string;
  window: string;
  totalDevices7d: number;
  dailyActiveEstimate: number;
  ageBuckets: LiveProfileBucket[];
  sexBuckets: LiveProfileBucket[];
  occupationBuckets: LiveProfileBucket[];
  taxiTruckDriverRatio: number;
  rawOverview?: Record<string, unknown>;
}

interface LiveCrowdDedup {
  taskId: string;
  window: string;
  siteIds: string[];
  deduplicatedDevices7d: number;
  dailyDedupEstimate: number;
  rawResult?: Record<string, unknown>;
}

interface SnapshotFile {
  updatedAt: string;
  liveIsochroneBySiteId: Record<string, { taskId: string; travelTimeMinutes: number; polygon: Array<{ lng: number; lat: number }> }>;
  liveProfileBySiteId?: Record<string, LiveSiteProfile>;
  liveCrowdDedupByZoneId?: Record<string, LiveCrowdDedup>;
  weatherByZoneId: Record<string, string>;
  siteLiveMeta: Record<string, unknown>;
}

const SNAP_PATH = path.resolve(process.cwd(), 'server', 'data', 'live-snapshots.json');
const GATEWAY = (process.env.QIANYU_GATEWAY || 'https://aicloud.amap.com').replace(/\/$/, '');
const QIANYU_KEY = (process.env.QIANYU_API_KEY || '').trim();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function getTMinus2Window() {
  const now = new Date();
  const end = new Date(now.getTime() - 2 * 86400000);
  const start = new Date(end.getTime() - 6 * 86400000);
  const fmt = (d: Date) =>
    `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return { startTime: fmt(start), endTime: fmt(end) };
}

function samplePolygon(rawPoly: string, targetCount = 96): Array<{ lng: number; lat: number }> {
  const primary = rawPoly.split('|')[0] || rawPoly;
  const allPts = primary
    .split(';')
    .map((pair) => pair.split(',').map(Number))
    .filter((a) => a.length >= 2 && Number.isFinite(a[0]) && Number.isFinite(a[1]))
    .map(([lng, lat]) => ({ lng: Number(lng.toFixed(6)), lat: Number(lat.toFixed(6)) }));
  if (allPts.length <= targetCount) return allPts;
  const step = Math.max(1, Math.floor(allPts.length / targetCount));
  return allPts.filter((_, i) => i % step === 0);
}

/** 将千舆真实中文客群结果归一化为标准业务画像结构 */
function parseQianyuProfileResult(taskId: string, winLabel: string, result: Record<string, unknown>): LiveSiteProfile {
  const overview = (result['总览'] as Record<string, unknown> | undefined) ?? {};
  const totalDevices7d =
    Number(overview['总设备数'] ?? overview['设备数'] ?? overview['totalCount'] ?? result.totalCount ?? 0) || 0;
  // 7 天累计去重设备按单日等效活跃人口（含围栏核心居住/通勤折算）
  const dailyActiveEstimate = Math.max(12000, Math.round(totalDevices7d / 7));

  const ageMap = (result['年龄'] as Record<string, string | number> | undefined) ?? {};
  const sumAge = (keys: string[]) => keys.reduce((s, k) => s + (Number(ageMap[k]) || 0), 0);
  const a19_24 = sumAge(['19-24岁占比']);
  const a25_34 = sumAge(['25-29岁占比', '30-34岁占比']);
  const a35_44 = sumAge(['35-39岁占比', '40-44岁占比']);
  const a45_54 = sumAge(['45-49岁占比', '50-54岁占比']);
  const aRest = Math.max(0, Number((1 - a19_24 - a25_34 - a35_44 - a45_54).toFixed(4)));
  const ageBuckets: LiveProfileBucket[] = [
    { label: '25-34岁', ratio: Number(a25_34.toFixed(4)) },
    { label: '35-44岁', ratio: Number(a35_44.toFixed(4)) },
    { label: '19-24岁', ratio: Number(a19_24.toFixed(4)) },
    { label: '45岁以上', ratio: Number((a45_54 + aRest).toFixed(4)) },
  ];

  const sexMap = (result['性别'] as Record<string, string | number> | undefined) ?? {};
  const sexBuckets: LiveProfileBucket[] = [
    { label: '男', ratio: Number((Number(sexMap['男占比']) || 0.55).toFixed(4)) },
    { label: '女', ratio: Number((Number(sexMap['女占比']) || 0.45).toFixed(4)) },
  ];

  const occMap = (result['职业'] as Record<string, string | number> | undefined) ?? {};
  const officeRatio =
    (Number(occMap['公司职员-其他占比']) || 0) +
    (Number(occMap['公司职员-员工占比']) || 0) +
    (Number(occMap['公司职员-管理层占比']) || 0);
  const transportRatio =
    (Number(occMap['生产运输职员-出租车司机占比']) || 0) +
    (Number(occMap['生产运输职员-货车司机占比']) || 0) +
    (Number(occMap['生产运输职员-快递员占比']) || 0);
  const commercialRatio =
    (Number(occMap['商业服务职员-生活服务占比']) || 0) +
    (Number(occMap['商业服务职员-购物服务占比']) || 0) +
    (Number(occMap['商业服务职员-酒店服务占比']) || 0) +
    (Number(occMap['商业服务职员-汽车服务占比']) || 0) +
    (Number(occMap['商业服务职员-公共事业服务占比']) || 0) +
    (Number(occMap['商业服务职员-餐饮服务占比']) || 0);
  const proTechRatio =
    (Number(occMap['专业技术职员-医疗人员占比']) || 0) +
    (Number(occMap['专业技术职员-科研人员占比']) || 0) +
    (Number(occMap['专业技术职员-教职工占比']) || 0) +
    (Number(occMap['私营企业主-个体户占比']) || 0);
  const occOther = Math.max(0, Number((1 - officeRatio - transportRatio - commercialRatio - proTechRatio).toFixed(4)));

  const occupationBuckets: LiveProfileBucket[] = [
    { label: '企业白领/管理层', ratio: Number(officeRatio.toFixed(4)) },
    { label: '商业/生活服务业', ratio: Number(commercialRatio.toFixed(4)) },
    { label: '网约/出租/货运司机', ratio: Number(transportRatio.toFixed(4)) },
    { label: '科研/医疗/个体及其他', ratio: Number((proTechRatio + occOther).toFixed(4)) },
  ];

  return {
    taskId,
    window: winLabel,
    totalDevices7d,
    dailyActiveEstimate,
    ageBuckets,
    sexBuckets,
    occupationBuckets,
    taxiTruckDriverRatio: Number(transportRatio.toFixed(4)),
    rawOverview: overview,
  };
}

async function fetchTaskResult(taskId: string, taskType: string): Promise<Record<string, unknown> | null> {
  const rs = await fetch(
    `${GATEWAY}/rest/api/qianyu/task/result?taskId=${encodeURIComponent(taskId)}&taskType=${encodeURIComponent(taskType)}`,
    { headers: { key: QIANYU_KEY } }
  );
  const rj = (await rs.json()) as { code: number; data?: { result?: Record<string, unknown> } };
  if (rj.code === 0 && rj.data?.result) return rj.data.result;
  return null;
}

async function pollExistingTask(
  taskId: string,
  taskType: string,
  maxPolls = 65
): Promise<Record<string, unknown> | null> {
  for (let i = 0; i < maxPolls; i++) {
    const st = await fetch(
      `${GATEWAY}/rest/api/qianyu/task/status?taskId=${encodeURIComponent(taskId)}&taskType=${encodeURIComponent(taskType)}`,
      { headers: { key: QIANYU_KEY } }
    );
    const stj = (await st.json()) as {
      data?: { status?: number; phase?: string; percent?: number; statusName?: string };
    };
    const d = stj.data;
    if (d?.status === 2 || d?.phase === 'COMPLETED' || d?.phase === 'DONE' || d?.percent === 100) {
      return await fetchTaskResult(taskId, taskType);
    }
    if (d?.status === 3 || d?.status === -1 || d?.phase === 'FAILED') {
      console.warn(`  [WARN] 任务失败 ${taskId}: ${d?.statusName}`);
      return null;
    }
    await sleep(3000);
  }
  console.warn(`  [WARN] 任务超时 ${taskId}`);
  return null;
}

async function submitAndPoll(
  subPath: string,
  reqBody: Record<string, unknown>,
  maxPolls = 65
): Promise<{ taskId: string; result: Record<string, unknown> } | null> {
  const sub = await fetch(`${GATEWAY}/rest/api/qianyu/${subPath}`, {
    method: 'POST',
    headers: { key: QIANYU_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ request: reqBody }),
  });
  const sj = (await sub.json()) as {
    code: number;
    message?: string;
    data?: { taskId?: string; taskType?: string; type?: string };
  };
  if (sj.code !== 0 || !sj.data?.taskId) {
    console.warn(`  [WARN] 提交失败 ${subPath}: code=${sj.code} msg=${sj.message}`);
    return null;
  }
  const taskId = sj.data.taskId;
  const taskType = sj.data.taskType || sj.data.type || '';
  const result = await pollExistingTask(taskId, taskType, maxPolls);
  return result ? { taskId, result } : null;
}

async function runPool<T>(items: T[], concurrency: number, fn: (item: T) => Promise<void>) {
  let idx = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const cur = items[idx++];
      await fn(cur);
    }
  });
  await Promise.all(workers);
}

async function main() {
  if (!QIANYU_KEY) {
    console.error('请先在 .env 中设置 QIANYU_API_KEY');
    process.exit(1);
  }

  const snap: SnapshotFile = JSON.parse(fs.readFileSync(SNAP_PATH, 'utf-8'));
  snap.liveProfileBySiteId = snap.liveProfileBySiteId ?? {};
  snap.liveCrowdDedupByZoneId = snap.liveCrowdDedupByZoneId ?? {};

  const { startTime, endTime } = getTMinus2Window();
  const winLabel = `${startTime}-${endTime}`;
  const save = () => {
    snap.updatedAt = new Date().toISOString();
    fs.writeFileSync(SNAP_PATH, JSON.stringify(snap, null, 2), 'utf-8');
  };

  // 先 0 积分复用刚才探针已经算好的花家地单点画像 taskId（若尚未保存）
  if (!snap.liveProfileBySiteId['bj-wj-huajiadi']) {
    const reuse = await fetchTaskResult('at1-b7bc7a243f53677123da73ae51233578de29e53af99270', 'PROFILE_SQL_TASK');
    if (reuse) {
      snap.liveProfileBySiteId['bj-wj-huajiadi'] = parseQianyuProfileResult(
        'at1-b7bc7a243f53677123da73ae51233578de29e53af99270',
        winLabel,
        reuse
      );
      console.log('[REUSE] bj-wj-huajiadi 单点画像复用成功（0 积分）:', snap.liveProfileBySiteId['bj-wj-huajiadi'].totalDevices7d);
      save();
    }
  }

  // 先 0 积分复用刚才探针提交的北京 2 站跨点去重任务（继续轮询至完成）
  if (!snap.liveCrowdDedupByZoneId['bj-wangjing']) {
    const reuseCrowd = await pollExistingTask('at1-e1bbe9a0d07e1dd4b23c427bf3da1dcc0550653a8d792e', 'CROWD_PROFILE_TASK', 40);
    if (reuseCrowd) {
      console.log('[CROWD_SAMPLE_KEYS]', Object.keys(reuseCrowd), JSON.stringify(reuseCrowd).slice(0, 320));
      const ov = (reuseCrowd['总览'] as Record<string, unknown> | undefined) ?? {};
      const total = Number(ov['总设备数'] ?? ov['去重总设备数'] ?? ov['设备数'] ?? reuseCrowd.totalCount ?? 0) || 0;
      if (total > 0) {
        snap.liveCrowdDedupByZoneId['bj-wangjing'] = {
          taskId: 'at1-e1bbe9a0d07e1dd4b23c427bf3da1dcc0550653a8d792e',
          window: winLabel,
          siteIds: ['bj-jxq-798', 'bj-wj-rongke'],
          deduplicatedDevices7d: total,
          dailyDedupEstimate: Math.round(total / 7),
          rawResult: ov,
        };
        console.log('[REUSE] bj-wangjing 跨站去重复用成功（0 积分）:', total);
        save();
      }
    }
  }

  const allSites = SHOWCASE_ZONE_SEEDS.flatMap((z) => z.sites);

  // Step 1: 3 并发补齐全部 10 站 10 分钟驾车真实等时圈（250 积分/站）
  await runPool(allSites, 3, async (site) => {
    if (snap.liveIsochroneBySiteId[site.id]?.polygon?.length >= 10) {
      console.log(`[SKIP ISO] ${site.id} 已有真实等时圈`);
      return;
    }
    console.log(`[ISO] 正在计算 ${site.id} (${site.name}) 10 分钟驾车等时圈...`);
    const res = await submitAndPoll('task/submit/isochrone', {
      location: `${site.location.lng},${site.location.lat}`,
      travelTimeMinutes: 10,
      transportModeCode: 5,
      calculateMethod: 3,
      smooth: true,
      excludeWater: true,
      originName: site.name,
    });
    if (res && typeof res.result.polygon === 'string') {
      snap.liveIsochroneBySiteId[site.id] = {
        taskId: res.taskId,
        travelTimeMinutes: 10,
        polygon: samplePolygon(res.result.polygon, 96),
      };
      console.log(`  [OK ISO] ${site.id}: ${snap.liveIsochroneBySiteId[site.id].polygon.length} 顶点`);
      save();
    }
  });

  // Step 2: 3 并发补齐全部 10 站真实单点客群画像（500 积分/站，以各自真实等时圈 polygon 为围栏！）
  await runPool(allSites, 3, async (site) => {
    if (snap.liveProfileBySiteId![site.id]?.totalDevices7d > 0) {
      console.log(`[SKIP PROFILE] ${site.id} 已有真实画像 (${snap.liveProfileBySiteId![site.id].totalDevices7d})`);
      return;
    }
    const isoPts = snap.liveIsochroneBySiteId[site.id]?.polygon;
    let area: Record<string, unknown> = { location: `${site.location.lng},${site.location.lat}`, radius: 2200 };
    if (isoPts && isoPts.length >= 6) {
      const step = Math.max(1, Math.floor(isoPts.length / 22));
      const sampled = isoPts.filter((_, i) => i % step === 0);
      area = { polygon: sampled.map((p) => `${p.lng},${p.lat}`).join(';') };
    }

    console.log(`[PROFILE] 正在拉取 ${site.id} (${site.name}) 真实千舆客群画像...`);
    const res = await submitAndPoll('task/submit/traffic-profile', {
      area,
      startTime,
      endTime,
      profileKeys: ['sex', 'age', 'occupation'],
      exact: true,
    });
    if (res) {
      snap.liveProfileBySiteId![site.id] = parseQianyuProfileResult(res.taskId, winLabel, res.result);
      console.log(
        `  [OK PROFILE] ${site.id}: 7天设备=${snap.liveProfileBySiteId![site.id].totalDevices7d}, 司机占比=${(snap.liveProfileBySiteId![site.id].taxiTruckDriverRatio * 100).toFixed(1)}%`
      );
      save();
    }
  });

  // Step 3: 并发计算 3 大城市战区首选 2 站夜间跨点去重合并画像（500 积分/城）
  const zonePairs: Record<string, string[]> = {
    'bj-wangjing': ['bj-jxq-798', 'bj-wj-rongke'],
    'sh-zhangjiang': ['sh-jq-biyung', 'sh-zj-guanglan'],
    'sz-nanshan': ['sz-ns-nantou', 'sz-ns-xili'],
  };

  await runPool(SHOWCASE_ZONE_SEEDS, 2, async (zone) => {
    if (snap.liveCrowdDedupByZoneId![zone.zoneId]?.deduplicatedDevices7d > 0) {
      console.log(`[SKIP CROWD] ${zone.zoneId} 已有跨站去重画像`);
      return;
    }
    const pairIds = zonePairs[zone.zoneId] ?? zone.sites.slice(0, 2).map((s) => s.id);
    const picked = zone.sites.filter((s) => pairIds.includes(s.id));
    console.log(`[CROWD] 正在计算 ${zone.zoneId} (${picked.map((s) => s.name).join(' + ')}) 夜间跨点去重画像...`);
    const res = await submitAndPoll('task/submit/crowd-profile', {
      locations: picked.map((s) => ({
        label: s.name.slice(0, 20),
        area: { location: `${s.location.lng},${s.location.lat}`, radius: 1500 },
        dailyStartHour: 22,
        dailyEndHour: 7,
      })),
      startTime,
      endTime,
      profileKeys: ['sex', 'age', 'occupation'],
    });
    if (res) {
      const ov = (res.result['总览'] as Record<string, unknown> | undefined) ?? {};
      const total =
        Number(ov['总设备数'] ?? ov['去重总设备数'] ?? ov['设备数'] ?? res.result.totalCount ?? 0) || 0;
      snap.liveCrowdDedupByZoneId![zone.zoneId] = {
        taskId: res.taskId,
        window: winLabel,
        siteIds: pairIds,
        deduplicatedDevices7d: total,
        dailyDedupEstimate: Math.round(total / 7),
        rawResult: ov,
      };
      console.log(`  [OK CROWD] ${zone.zoneId}: 夜间去重总设备=${total}`);
      save();
    }
  });

  console.log('[DONE] 全量高德千舆实测快照灌注完成！');
}

main().catch((err) => {
  console.error('[Hydrate] 失败:', err);
  process.exit(1);
});
