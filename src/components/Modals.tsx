/**
 * 充翼交互弹窗组件：
 * 1. PersonalMapModal：高德 App 专属实地踏勘地图与二维码弹窗
 * 2. LiveConfigModal：高德双擎（千舆 OpenAPI/MCP + 高德标准 MCP + JSAPI 2.0）实时密钥配置与自定义地块分析弹窗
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="glass-panel relative w-full max-w-lg rounded-2xl p-5">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2 text-sm font-bold text-white">
          <QrCode className="h-4 w-4 text-cyan-400" />
          <span>高德 App 实地踏勘专属地图</span>
        </div>

        {loading || !data ? (
          <div className="py-12 text-center text-xs text-slate-300">正在调用高德千舆 personal_map 生成踏勘路线与二维码…</div>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="flex flex-col items-center gap-3 rounded-xl border border-cyan-500/20 bg-[#070d1b] p-4 sm:flex-row">
              <img
                src={data.qrCodeDataUrl}
                alt="高德踏勘专属地图二维码"
                className="h-36 w-36 rounded-xl bg-white p-1.5"
              />
              <div className="flex-1 space-y-2 text-xs">
                <div className="font-semibold text-cyan-300">{data.orgName}</div>
                <p className="text-[11px] leading-relaxed text-slate-300">
                  手机打开高德地图扫码，即可直接查看全部 {data.pointCount} 个候选超充地块并一键发起驾车实地踏勘导航。
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <a
                    href={data.schemaUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-cyan-400"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> 打开高德地图链接
                  </a>
                  <span className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-[11px] text-slate-300">
                    {data.sourceMode === 'LIVE_QIANYU' ? '千舆 personal_map (-1 积分)' : '高德标准 URI 唤端'}
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-300">推荐踏勘先后顺序</div>
              <div className="max-h-44 space-y-1.5 overflow-y-auto">
                {data.points.map((pt) => (
                  <div
                    key={pt.order}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#070d1b] px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-cyan-500/20 font-mono text-[11px] font-bold text-cyan-300">
                        {pt.order}
                      </span>
                      <span className="font-medium text-slate-100">{pt.name}</span>
                    </div>
                    <span className="text-[11px] text-amber-300">
                      {pt.score}分 · {pt.archetype}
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="glass-panel relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl p-5">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2 text-sm font-bold text-white">
          <KeyRound className="h-4 w-4 text-cyan-400" />
          <span>高德双擎实时接入与自定义城市选址</span>
        </div>

        <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-950/20 px-3 py-2 text-[11px] text-emerald-200">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span>密钥仅保存在当前浏览器内存并透传至本地后端调用高德接口，不会写入代码仓或公共存储。</span>
        </div>

        {/* 密钥配置区 */}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="text-slate-300">高德千舆 OpenAPI Key（lbsai.amap.com/open-api）</span>
            <input
              type="password"
              value={localKeys.qianyuApiKey ?? ''}
              onChange={(e) => setLocalKeys({ ...localKeys, qianyuApiKey: e.target.value })}
              placeholder="输入 QIANYU_API_KEY 激活等时圈/去重画像"
              className="w-full rounded-lg border border-slate-700 bg-[#070d1b] px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-slate-300">高德开放平台 Web/MCP Key（console.amap.com）</span>
            <input
              type="password"
              value={localKeys.amapWebKey ?? ''}
              onChange={(e) => setLocalKeys({ ...localKeys, amapWebKey: e.target.value })}
              placeholder="输入 AMAP_WEB_KEY 激活竞品桩扫描/天气"
              className="w-full rounded-lg border border-slate-700 bg-[#070d1b] px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-slate-300">高德 JS API 2.0 Key（可选，激活 3D 城市建筑）</span>
            <input
              type="text"
              value={localKeys.amapJsKey ?? ''}
              onChange={(e) => setLocalKeys({ ...localKeys, amapJsKey: e.target.value })}
              placeholder="不填则使用内置暗黑矢量地图"
              className="w-full rounded-lg border border-slate-700 bg-[#070d1b] px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-slate-300">高德 JSAPI 安全密钥 securityJsCode（可选）</span>
            <input
              type="password"
              value={localKeys.amapJsSecurityCode ?? ''}
              onChange={(e) => setLocalKeys({ ...localKeys, amapJsSecurityCode: e.target.value })}
              placeholder="配合 JS API 2.0 Key 使用"
              className="w-full rounded-lg border border-slate-700 bg-[#070d1b] px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
            />
          </label>
        </div>

        <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={localLive}
            onChange={(e) => setLocalLive(e.target.checked)}
            className="h-4 w-4 accent-cyan-400"
          />
          <span>启用高德千舆 + 标准 MCP 实时计算模式（命中缓存自动 0 积分免扣）</span>
        </label>

        {/* 自定义任意城市地块发起评估 */}
        <div className="mt-5 border-t border-slate-800 pt-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
              <MapPin className="h-3.5 w-3.5" />
              <span>或输入任意城市 2–5 处自定义候选地块立即测算</span>
            </div>
            <input
              type="text"
              value={customCity}
              onChange={(e) => setCustomCity(e.target.value)}
              className="w-28 rounded-lg border border-slate-700 bg-[#070d1b] px-2.5 py-1 text-xs text-white outline-none focus:border-cyan-400"
              placeholder="目标城市"
            />
          </div>

          <div className="mt-2.5 space-y-2">
            {customSites.map((s, idx) => (
              <div key={idx} className="flex gap-2">
                <input
                  type="text"
                  value={s.name}
                  onChange={(e) => {
                    const next = [...customSites];
                    next[idx] = { ...next[idx], name: e.target.value };
                    setCustomSites(next);
                  }}
                  placeholder="候选站名"
                  className="w-1/3 rounded-lg border border-slate-700 bg-[#070d1b] px-2.5 py-1.5 text-xs text-white outline-none focus:border-cyan-400"
                />
                <input
                  type="text"
                  value={s.address}
                  onChange={(e) => {
                    const next = [...customSites];
                    next[idx] = { ...next[idx], address: e.target.value };
                    setCustomSites(next);
                  }}
                  placeholder="详细地址或地标"
                  className="flex-1 rounded-lg border border-slate-700 bg-[#070d1b] px-2.5 py-1.5 text-xs text-white outline-none focus:border-cyan-400"
                />
                {customSites.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setCustomSites(customSites.filter((_, i) => i !== idx))}
                    className="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>

          {customSites.length < 5 && (
            <button
              type="button"
              onClick={() => setCustomSites([...customSites, { name: '', address: '' }])}
              className="mt-2 inline-flex items-center gap-1 text-xs text-cyan-300 hover:text-cyan-200"
            >
              <Plus className="h-3.5 w-3.5" /> 新增候选地块
            </button>
          )}
        </div>

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              onSaveKeys(localKeys, localLive);
              onClose();
            }}
            className="rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-4 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
          >
            仅保存配置并应用到当前战区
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
            className="rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-2 text-xs font-bold text-white hover:brightness-110"
          >
            立即分析上述自定义地块
          </button>
        </div>
      </div>
    </div>
  );
};
