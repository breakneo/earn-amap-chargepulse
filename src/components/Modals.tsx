/**
 * 现代浅色 SaaS 弹窗与抽屉：
 * 1. PersonalMapModal：高德 App 专属实地踏勘地图与二维码
 * 2. LiveConfigModal：高德双擎实时配置与任意城市自定义地块测算
 */

import React, { useState } from 'react';
import { ExternalLink, KeyRound, MapPin, Plus, QrCode, ShieldCheck, Trash2, X } from 'lucide-react';
import type { PersonalMapResponse, RuntimeKeyOverride } from '../../shared/types';

interface PersonalMapModalProps {
  data: PersonalMapResponse | null;
  loading: boolean;
  onClose: () => void;
}

export const PersonalMapModal: React.FC<PersonalMapModalProps> = ({ data, loading, onClose }) => {
  if (!data && !loading) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-0 backdrop-blur-xs sm:items-center sm:p-4">
      <div className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-2xl">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <QrCode className="h-4 w-4 text-emerald-600" />
          <span>高德 App 实地踏勘专属地图</span>
        </div>

        {loading || !data ? (
          <div className="py-12 text-center text-xs text-slate-500">
            正在调用高德千舆 personal_map 生成踏勘路线与二维码…
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="flex flex-col items-center gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:flex-row">
              <img
                src={data.qrCodeDataUrl}
                alt="高德踏勘专属地图二维码"
                className="h-36 w-36 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xs"
              />
              <div className="flex-1 space-y-2 text-center text-xs sm:text-left">
                <div className="font-bold text-slate-900">{data.orgName}</div>
                <p className="leading-relaxed text-slate-500">
                  打开手机高德地图扫码或点击按钮，即可查看全部 {data.pointCount} 处优选超充地块并一键发起驾车实地踏勘导航。
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1 sm:justify-start">
                  <a
                    href={data.schemaUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 font-semibold text-white hover:bg-slate-800"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> 打开高德地图
                  </a>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
                    {data.sourceMode === 'LIVE_QIANYU' ? '千舆 personal_map 实测 (-1 积分)' : '高德标准 URI 唤端'}
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-700">推荐踏勘先后顺序</div>
              <div className="max-h-48 space-y-1.5 overflow-y-auto">
                {data.points.map((pt) => (
                  <div
                    key={pt.order}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2.5 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[11px] font-bold text-white tabular-nums">
                        {pt.order}
                      </span>
                      <span className="truncate font-medium text-slate-900">{pt.name}</span>
                    </div>
                    <span className="shrink-0 text-[11px] font-medium text-emerald-700 tabular-nums">
                      {pt.score}分
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

interface LiveConfigModalProps {
  open: boolean;
  keys: RuntimeKeyOverride;
  useLiveApi: boolean;
  serverConfigured: { qianyu: boolean; amapWeb: boolean; amapJs: boolean };
  onClose: () => void;
  onSaveKeys: (keys: RuntimeKeyOverride, useLiveApi: boolean) => void;
  onRunCustomAnalysis: (params: {
    city: string;
    sites: Array<{ name: string; address: string }>;
    keys: RuntimeKeyOverride;
    useLiveApi: boolean;
  }) => void;
}

export const LiveConfigModal: React.FC<LiveConfigModalProps> = ({
  open,
  keys,
  useLiveApi,
  serverConfigured,
  onClose,
  onSaveKeys,
  onRunCustomAnalysis,
}) => {
  const [localKeys, setLocalKeys] = useState<RuntimeKeyOverride>(keys);
  const [localLive, setLocalLive] = useState(useLiveApi);
  const [customCity, setCustomCity] = useState('杭州市');
  const [customSites, setCustomSites] = useState([
    { name: '滨江物联网小镇地面车场', address: '杭州市滨江区物联网街与江汉路交叉口' },
    { name: '未来科技城EFC南侧地块', address: '杭州市余杭区欧美金融城南广场停车场' },
  ]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-0 backdrop-blur-xs sm:items-center sm:p-4">
      <div className="relative max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-2xl">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <KeyRound className="h-4 w-4 text-emerald-600" />
          <span>高德双擎实时配置与自定义选址</span>
        </div>

        <div className="mt-3 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-xs text-emerald-900">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <div>
            <div>
              服务端当前已就绪：
              <strong className="mx-1">{serverConfigured.qianyu ? '✓ 高德千舆 OpenAPI' : '○ 千舆未配置'}</strong>
              <strong className="mx-1">{serverConfigured.amapWeb ? '✓ 高德标准 MCP' : '○ 标准 MCP 未配置'}</strong>
              <strong className="mx-1">{serverConfigured.amapJs ? '✓ JSAPI 3D 底图' : '○ 使用内置矢量底图'}</strong>
            </div>
            <div className="mt-0.5 text-[11px] text-emerald-800/80">
              下方留空将自动复用服务端 `.env` 密钥；临时填写的密钥仅存当前内存，不会写入代码仓。
            </div>
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-700">千舆 OpenAPI Key（可选覆盖）</span>
            <input
              type="password"
              value={localKeys.qianyuApiKey ?? ''}
              onChange={(e) => setLocalKeys({ ...localKeys, qianyuApiKey: e.target.value })}
              placeholder={serverConfigured.qianyu ? '服务端已配置，留空即可复用' : '填入 QIANYU_API_KEY'}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-slate-400 focus:bg-white"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-700">高德 Web / MCP Key（可选覆盖）</span>
            <input
              type="password"
              value={localKeys.amapWebKey ?? ''}
              onChange={(e) => setLocalKeys({ ...localKeys, amapWebKey: e.target.value })}
              placeholder={serverConfigured.amapWeb ? '服务端已配置，留空即可复用' : '填入 AMAP_WEB_KEY'}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-slate-400 focus:bg-white"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-700">高德 Web端 JS API Key（可选，开 3D 建筑）</span>
            <input
              type="text"
              value={localKeys.amapJsKey ?? ''}
              onChange={(e) => setLocalKeys({ ...localKeys, amapJsKey: e.target.value })}
              placeholder="console.amap.com 添加 Web端(JS API) Key"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-slate-400 focus:bg-white"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-700">高德 JSAPI 安全密钥 jscode（可选）</span>
            <input
              type="password"
              value={localKeys.amapJsSecurityCode ?? ''}
              onChange={(e) => setLocalKeys({ ...localKeys, amapJsSecurityCode: e.target.value })}
              placeholder="与 JS API Key 同行复制"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-slate-400 focus:bg-white"
            />
          </label>
        </div>

        <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={localLive}
            onChange={(e) => setLocalLive(e.target.checked)}
            className="h-4 w-4 rounded accent-emerald-600"
          />
          <span>开启实时高德千舆 + MCP 现算（将按算子扣减参赛积分，相同参数 30 分钟内自动缓存免扣）</span>
        </label>

        {/* 自定义任意城市地块 */}
        <div className="mt-5 border-t border-slate-100 pt-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <MapPin className="h-3.5 w-3.5 text-emerald-600" />
              <span>自定义任意城市 2–5 处候选地块测算</span>
            </div>
            <input
              type="text"
              value={customCity}
              onChange={(e) => setCustomCity(e.target.value)}
              className="w-24 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-slate-400"
              placeholder="城市"
            />
          </div>

          <div className="mt-2.5 space-y-2">
            {customSites.map((s, idx) => (
              <div key={idx} className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={s.name}
                  onChange={(e) => {
                    const next = [...customSites];
                    next[idx] = { ...next[idx], name: e.target.value };
                    setCustomSites(next);
                  }}
                  placeholder="候选站名"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-slate-400 sm:w-1/3"
                />
                <div className="flex flex-1 gap-2">
                  <input
                    type="text"
                    value={s.address}
                    onChange={(e) => {
                      const next = [...customSites];
                      next[idx] = { ...next[idx], address: e.target.value };
                      setCustomSites(next);
                    }}
                    placeholder="详细地址或地标"
                    className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-slate-400"
                  />
                  {customSites.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setCustomSites(customSites.filter((_, i) => i !== idx))}
                      className="rounded-xl border border-slate-200 px-2.5 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {customSites.length < 5 && (
            <button
              type="button"
              onClick={() => setCustomSites([...customSites, { name: '', address: '' }])}
              className="mt-2.5 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800"
            >
              <Plus className="h-3.5 w-3.5" /> 新增候选地块
            </button>
          )}
        </div>

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={() => {
              onSaveKeys(localKeys, localLive);
              onClose();
            }}
            className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            保存配置并应用
          </button>
          <button
            type="button"
            onClick={() => {
              const valid = customSites.filter((s) => s.name.trim() && s.address.trim());
              if (valid.length === 0) return;
              onRunCustomAnalysis({
                city: customCity,
                sites: valid,
                keys: localKeys,
                useLiveApi: localLive,
              });
              onClose();
            }}
            className="rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            立即测算自定义地块
          </button>
        </div>
      </div>
    </div>
  );
};
