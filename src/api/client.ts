/**
 * 充翼前端 API 客户端（支持全栈后端 + 纯静态托管零冷启动无缝双模运行）
 */

import type {
  AgentChatRequest,
  AgentChatResponse,
  AnalyzeRequestPayload,
  CandidateSiteAnalysis,
  CityZoneAnalysis,
  HealthStatusResponse,
  NetworkDedupResult,
  PersonalMapResponse,
  RuntimeKeyOverride,
} from '../../shared/types';
import {
  browserAnalyzeZone,
  browserAskAdvisor,
  browserGetHealth,
  browserListPresetZones,
  browserPersonalMap,
  browserRecalcDedup,
} from '../lib/browserEngine';

let staticFallbackActive = false;

async function tryApi<T>(fn: () => Promise<Response>, fallback: () => T | Promise<T>): Promise<T> {
  if (staticFallbackActive) return await fallback();
  try {
    const resp = await fn();
    const ct = resp.headers.get('content-type') || '';
    if (!resp.ok || !ct.includes('application/json')) {
      if (resp.status === 404 || resp.status === 405 || !ct.includes('application/json')) {
        staticFallbackActive = true;
        return await fallback();
      }
      const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `请求失败 (HTTP ${resp.status})`);
    }
    return (await resp.json()) as T;
  } catch {
    staticFallbackActive = true;
    return await fallback();
  }
}

export async function fetchHealth(): Promise<HealthStatusResponse> {
  return tryApi(
    () => fetch('./api/health'),
    () => browserGetHealth()
  );
}

export async function fetchPresetZones(travelTimeMinutes = 10): Promise<CityZoneAnalysis[]> {
  const data = await tryApi<{ zones: CityZoneAnalysis[] }>(
    () => fetch(`./api/presets?travelTimeMinutes=${encodeURIComponent(String(travelTimeMinutes))}`),
    () => ({ zones: browserListPresetZones(travelTimeMinutes) })
  );
  return data.zones;
}

export async function analyzeZone(payload: AnalyzeRequestPayload): Promise<CityZoneAnalysis> {
  return tryApi(
    () =>
      fetch('./api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    () => browserAnalyzeZone(payload)
  );
}

export async function recalcNetworkDedup(
  sites: CandidateSiteAnalysis[],
  selectedSiteIds: string[]
): Promise<NetworkDedupResult> {
  return tryApi(
    () =>
      fetch('./api/network-dedup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sites, selectedSiteIds }),
      }),
    () => browserRecalcDedup(sites, selectedSiteIds)
  );
}

export async function requestPersonalMap(params: {
  orgName: string;
  sites: CandidateSiteAnalysis[];
  keys?: RuntimeKeyOverride;
}): Promise<PersonalMapResponse> {
  return tryApi(
    () =>
      fetch('./api/personal-map', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      }),
    () => browserPersonalMap(params)
  );
}

export async function askSpatialAdvisor(payload: AgentChatRequest): Promise<AgentChatResponse> {
  return tryApi(
    () =>
      fetch('./api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    () => browserAskAdvisor(payload)
  );
}
