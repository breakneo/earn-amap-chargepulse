/**
 * 一键真实高德千舆算子快照灌注脚本
 * 当配置好 QIANYU_API_KEY 与 AMAP_WEB_KEY 后，运行 `npm run hydrate:live`
 * 自动对 3 大核心战区发起真实高德千舆等时圈、单点客群画像、多点去重画像与高德 MCP 竞品桩扫描，
 * 并将实测快照写入 `server/data/live-snapshots.json` 供线上零延迟体验。
 */

import fs from 'node:fs';
import path from 'node:path';
import { SHOWCASE_ZONE_SEEDS } from '../server/data/showcaseSnapshots.js';
import { runZoneAnalysis } from '../server/engine/orchestrator.js';

async function main() {
  const qianyuKey = process.env.QIANYU_API_KEY?.trim();
  const amapKey = process.env.AMAP_WEB_KEY?.trim();
  if (!qianyuKey && !amapKey) {
    console.error('错误：请先在 .env 中设置 QIANYU_API_KEY 和/或 AMAP_WEB_KEY 后再运行本脚本。');
    process.exit(1);
  }

  const results = [];
  for (const seed of SHOWCASE_ZONE_SEEDS) {
    console.log(`[Hydrate] 正在拉取 ${seed.zoneName} 真实高德时空数据...`);
    const zone = await runZoneAnalysis({
      city: seed.city,
      presetZoneId: seed.zoneId,
      travelTimeMinutes: 10,
      useLiveApi: true,
    });
    console.log(
      `[Hydrate] 完成 ${zone.zoneName}：模式=${zone.sourceMode}，消耗千舆积分=${zone.totalCreditsUsed}，首选=${zone.sites[0]?.name} (${zone.sites[0]?.scores.totalScore}分)`
    );
    results.push(zone);
  }

  const outPath = path.resolve(process.cwd(), 'server', 'data', 'live-snapshots.json');
  fs.writeFileSync(outPath, JSON.stringify({ updatedAt: new Date().toISOString(), zones: results }, null, 2), 'utf-8');
  console.log(`[Hydrate] 全部实测快照已保存至 ${outPath}`);
}

main().catch((err) => {
  console.error('[Hydrate] 执行失败:', err);
  process.exit(1);
});
