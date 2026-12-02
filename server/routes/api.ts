/**
 * 充翼 REST API 路由层
 * 提供健康检查、预设战区、实时双擎分析、跨站去重计算、高德专属踏勘地图与 AI 顾问问答
 */

import { Router } from 'express';
import type {
  AgentChatRequest,
  AnalyzeRequestPayload,
  CandidateSiteAnalysis,
  HealthStatusResponse,
  RuntimeKeyOverride,
} from '../../shared/types.js';
import { getQianyuSessionStats, QIANYU_OPERATORS } from '../clients/qianyuClient.js';
import { listAllShowcaseZones } from '../data/showcaseSnapshots.js';
import {
  answerSpatialAdvisorQuestion,
  generateInspectionPersonalMap,
  runZoneAnalysis,
} from '../engine/orchestrator.js';
import { computeNetworkDedup } from '../engine/scoringEngine.js';

export function createApiRouter(): Router {
  const router = Router();

  /** 系统能力清单、已配置密钥状态与积分用量统计（绝不泄露私钥原文） */
  router.get('/health', (_req, res) => {
    const stats = getQianyuSessionStats();
    const payload: HealthStatusResponse = {
      ok: true,
      appName: '充翼 · 新能源超充站与夜间补能缺口时空选址官',
      version: '1.0.0',
      capabilities: {
        qianyuOpenApiConfigured: Boolean(process.env.QIANYU_API_KEY?.trim()),
        amapWebMcpConfigured: Boolean(process.env.AMAP_WEB_KEY?.trim()),
        amapJsApiConfigured: Boolean(process.env.AMAP_JS_KEY?.trim()),
        // 仅前端地图加载必需的公开 JS Key（如通过环境变量提供）
        ...(process.env.AMAP_JS_KEY?.trim() ? { amapJsKey: process.env.AMAP_JS_KEY.trim() } : {}),
        ...(process.env.AMAP_JS_SECURITY_CODE?.trim()
          ? { amapJsSecurityCode: process.env.AMAP_JS_SECURITY_CODE.trim() }
          : {}),
      },
      sessionCreditsUsed: stats.sessionCreditsUsed,
      cacheEntries: stats.cacheEntries,
      supportedQianyuOperators: QIANYU_OPERATORS.map((op) => ({ ...op })),
    };
    res.json(payload);
  });

  /** 获取 3 大新能源核心城市战区示范包 */
  router.get('/presets', (req, res) => {
    const minutes = Number(req.query.travelTimeMinutes ?? 10);
    const travelTimeMinutes = Number.isFinite(minutes) ? minutes : 10;
    const zones = listAllShowcaseZones(travelTimeMinutes);
    res.json({ zones });
  });

  /** 执行全流程时空分析（支持预设战区实时重算、自定义地块与高德双擎 Live API） */
  router.post('/analyze', async (req, res) => {
    try {
      const body = (req.body ?? {}) as AnalyzeRequestPayload;
      if (body.customSites && !Array.isArray(body.customSites)) {
        res.status(400).json({ error: 'customSites 必须为数组' });
        return;
      }
      const analysis = await runZoneAnalysis(body);
      res.json(analysis);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '时空分析引擎执行失败',
      });
    }
  });

  /** 多站点组合跨点去重净增评估 */
  router.post('/network-dedup', (req, res) => {
    try {
      const { sites, selectedSiteIds } = (req.body ?? {}) as {
        sites?: CandidateSiteAnalysis[];
        selectedSiteIds?: string[];
      };
      if (!Array.isArray(sites) || sites.length === 0) {
        res.status(400).json({ error: '缺少候选站点列表 sites' });
        return;
      }
      const result = computeNetworkDedup(sites, Array.isArray(selectedSiteIds) ? selectedSiteIds : []);
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '去重合并测算失败',
      });
    }
  });

  /** 生成高德 App 实地踏勘专属地图与二维码 */
  router.post('/personal-map', async (req, res) => {
    try {
      const { orgName, sites, keys } = (req.body ?? {}) as {
        orgName?: string;
        sites?: CandidateSiteAnalysis[];
        keys?: RuntimeKeyOverride;
      };
      if (!Array.isArray(sites) || sites.length === 0) {
        res.status(400).json({ error: '请至少传入 1 个候选地块' });
        return;
      }
      const result = await generateInspectionPersonalMap({
        orgName: (orgName?.trim() || '充翼超充站实地踏勘路线').slice(0, 120),
        sites,
        keys,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '生成高德专属地图失败',
      });
    }
  });

  /** 充翼 AI 空间选址顾问自然语言问答 */
  router.post('/agent/chat', (req, res) => {
    try {
      const body = (req.body ?? {}) as AgentChatRequest;
      if (!body.message?.trim() || !body.zone?.sites?.length) {
        res.status(400).json({ error: '缺少提问内容或当前战区数据' });
        return;
      }
      const answer = answerSpatialAdvisorQuestion(body);
      res.json(answer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '选址顾问推演失败',
      });
    }
  });

  return router;
}
