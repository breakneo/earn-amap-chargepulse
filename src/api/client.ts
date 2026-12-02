/**
 * 充翼前端 API 客户端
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

async function handleResponse<T>(resp: Response): Promise<T> {
  if (!resp.ok) {
    const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `请求失败 (HTTP ${resp.status})`);
  }
  return (await resp.json()) as T;
}

export async function fetchHealth(): Promise<HealthStatusResponse> {
  return handleResponse<HealthStatusResponse>(await fetch('/api/health'));
}

export async function fetchPresetZones(travelTimeMinutes = 10): Promise<CityZoneAnalysis[]> {
  const data = await handleResponse<{ zones: CityZoneAnalysis[] }>(
    await fetch(`/api/presets?travelTimeMinutes=${encodeURIComponent(String(travelTimeMinutes))}`)
  );
  return data.zones;
}

export async function analyzeZone(payload: AnalyzeRequestPayload): Promise<CityZoneAnalysis> {
  return handleResponse<CityZoneAnalysis>(
    await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  );
}

export async function recalcNetworkDedup(
  sites: CandidateSiteAnalysis[],
  selectedSiteIds: string[]
): Promise<NetworkDedupResult> {
  return handleResponse<NetworkDedupResult>(
    await fetch('/api/network-dedup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sites, selectedSiteIds }),
    })
  );
}

export async function requestPersonalMap(params: {
  orgName: string;
  sites: CandidateSiteAnalysis[];
  keys?: RuntimeKeyOverride;
}): Promise<PersonalMapResponse> {
  return handleResponse<PersonalMapResponse>(
    await fetch('/api/personal-map', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    })
  );
}

export async function askSpatialAdvisor(payload: AgentChatRequest): Promise<AgentChatResponse> {
  return handleResponse<AgentChatResponse>(
    await fetch('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  );
}
