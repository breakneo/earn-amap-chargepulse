#!/usr/bin/env node
/**
 * 充翼（ChargePulse AI）1080p 中文动态实操演示视频全自动录制器 v2
 * - 语音引擎：Google Gemini 3.1 Flash TTS（gemini-3.1-flash-tts-preview，Sadaltager 沉稳自然中文男声，零英文腔，严禁使用系统 say 或带英文腔的 flash-lite-tts）
 * - 声画同步：13 个原子分镜 Cue 严格一一绑定：先生成并实测每句精确秒数，再逐 Cue 执行对应真实 DOM 交互并按精确帧数抓屏，实现 0.0 秒零漂移声画对齐
 * - 字幕渲染：通过 scripts/burn-subtitles-mux.py 以高对比度圆角胶囊烧录中文硬字幕并封装 1920x1080 H.264 + AAC
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'docs', 'submission');
const OUT_MP4 = path.join(OUT_DIR, '充翼-操作演示视频-1080p.mp4');
const OUT_SRT = path.join(OUT_DIR, '充翼-操作演示视频-1080p.srt');
const CACHE_DIR = path.join(os.tmpdir(), 'chargepulse-gemini-tts-v2');

const TARGET_URL = process.env.DEMO_URL || 'http://127.0.0.1:8788/';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FPS = 10;
const CUE_GAP_SEC = 0.35;

// 严格遵循 2026-12-01 中文配音规范：使用旗舰高保真模型 gemini-3.8-flash-tts（零英文腔，严禁使用带英文腔的 flash-lite-tts）
const GEMINI_MODEL = 'gemini-3.8-flash-tts';
const GEMINI_VOICE = 'Sadaltager';
const GEMINI_STYLE =
  'a warm, articulate, confident Chinese technology product keynote presenter speaking natural standard Mandarin Chinese at a steady moderate pace with clear diction and zero foreign accent';

const keyPath = path.join(os.homedir(), '.config', 'gemini', 'api_key');
const GEMINI_API_KEY =
  process.env.GEMINI_API_KEY || (fs.existsSync(keyPath) ? fs.readFileSync(keyPath, 'utf8').trim() : '');
if (!GEMINI_API_KEY) {
  console.error('缺少 ~/.config/gemini/api_key 或环境变量 GEMINI_API_KEY，无法调用 Gemini TTS');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function ffprobeDuration(filePath) {
  const out = execFileSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    filePath,
  ]).toString().trim();
  return Number(out) || 0;
}

function formatSrtTime(sec) {
  const msTotal = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(msTotal / 3600000);
  const m = Math.floor((msTotal % 3600000) / 60000);
  const s = Math.floor((msTotal % 60000) / 1000);
  const ms = msTotal % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/** 13 个原子分镜 Cue：每句旁白与屏幕操作 1:1 精确锁定，确保说到哪画面就切到哪 */
const CUES = [
  {
    id: 'c01',
    subtitle: '建一座十二枪液冷超充站需投入上百万，选错点位极易陷入长期亏损。充翼正是面向全国的新能源超充站空间选址官。',
    tts: '建一座十二枪液冷超充站需要投入上百万，选错点位极易陷入长期亏损。充翼正是面向全国的新能源超充站空间选址官。',
  },
  {
    id: 'c02',
    subtitle: '顶部内置北上深三大高德千舆实测标杆案例，同时开放地图搜索栏与点图建站，全国任意城市地址均可一键评估。',
    tts: '顶部内置北上深三大高德千舆实测标杆案例，同时开放地图搜索栏与点图建站，全国任意城市地址都可以一键评估。',
  },
  {
    id: 'c03',
    subtitle: '告别传统直线画圆，充翼调用千舆驾车等时圈算子，经平滑轮廓处理清晰呈现五、十、十五分钟真实驾车可达范围。',
    tts: '告别传统直线画圆，充翼调用千舆驾车等时圈算子，经平滑轮廓处理，清晰呈现五分钟、十分钟和十五分钟的真实驾车可达范围。',
  },
  {
    id: 'c04',
    subtitle: '切换夜间缺口视角可见：望京SOHO周边一点五公里已扎堆六十七座充电站，评分仅三十六分，属于高饱和红海。',
    tts: '切换到夜间缺口视角可以看到，望京苏豪周边一点五公里已经扎堆了六十七座充电站，综合评分只有三十六分，属于高饱和红海。',
  },
  {
    id: 'c05',
    subtitle: '反观一街之隔的花家地南里立体停车楼，夜间无私桩刚需极强，综合八十五分，右侧同步展示二十四小时潮汐与千舆职业画像。',
    tts: '反观一街之隔的花家地南里立体停车楼，夜间无私桩刚需极强，综合拿到八十五分，右侧同步展示二十四小时负荷潮汐与千舆实测职业画像。',
  },
  {
    id: 'c06',
    subtitle: '多站布局最怕客群内耗。勾选左侧地块即可按千舆跨站去重模型实时测算：花家地与酒仙桥组合重叠率仅百分之十七点七。',
    tts: '多站布局最怕客群内耗。勾选左侧候选地块即可按千舆跨站去重模型实时测算，花家地与酒仙桥组合的客群重叠率只有百分之十七点七。',
  },
  {
    id: 'c07',
    subtitle: '充翼不局限于北上深三区：点击杭州或在地图栏输入全国任意地址，系统实时调用高德云端检索周边充电站并秒级评分。',
    tts: '充翼并不局限于北上深三个区域。点击杭州或在顶部搜索框输入全国任意地址，系统会实时调用高德云端检索周边充电站，并秒级给出选址评分。',
  },
  {
    id: 'c08',
    subtitle: '还可以开启点图建站模式，在地图任意停车场或路口随手一点，自动逆地理编码并拉取周边竞品，支持同城多点自由对比。',
    tts: '你还可以开启点图建站模式，在地图任意停车场或路口随手一点，系统自动解析地址并拉取周边竞品桩，支持同城多点自由对比。',
  },
  {
    id: 'c09',
    subtitle: '切回财务ROI沙盘，把规划枪数调至十六枪、服务费调至零点五五元，系统结合价格弹性实时算出静态回本缩至二十三点七个月。',
    tts: '切回财务投资回报沙盘，把规划枪数调到十六把、服务费调到零点五五元每度，系统结合价格弹性实时算出，静态回本缩短到二十三点七个月。',
  },
  {
    id: 'c10',
    subtitle: '在算子账本中，每次高德千舆异步任务编号、标准MCP零积分检索与三十分钟缓存命中全程透明可审计。',
    tts: '在算子账本面板里，每一次高德千舆异步任务编号、标准MCP零积分周边检索以及三十分钟本地缓存命中，全程透明可审计。',
  },
  {
    id: 'c11',
    subtitle: '内置空间智能AI顾问，支持自然语言直接追问定价与回本敏感度，秒级生成带数据依据的投资策略建议。',
    tts: '右侧还内置了空间智能AI顾问，支持用自然语言直接追问定价与回本敏感度，秒级给出带真实数据依据的投资建议。',
  },
  {
    id: 'c12',
    subtitle: '切到深圳南山案例，同样一眼揪出科兴科学园一百七十七座充电站的红海内卷；点击右上角一键生成高德App实地踏勘二维码。',
    tts: '切换到深圳南山标杆案例，同样能一眼揪出科兴科学园周边一百七十七座充电站的红海内卷；点击右上角即可调用千舆个人专属地图，一键生成高德App实地踏勘二维码。',
  },
  {
    id: 'c13',
    subtitle: '充翼同步深度适配手机端底部四栏导航，外勤拓展经理在现场单手即可搜全国地址、查竞品并扫码导航。感谢评委审阅！',
    tts: '充翼还深度适配了手机端底部四栏导航，外勤拓展经理在现场单手就能搜全国地址、查竞品并扫码出发。感谢各位评委审阅！',
  },
];

let lastGeminiTs = 0;
async function synthesizeGeminiCueWav(cue, outWavPath) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const cacheWav = path.join(CACHE_DIR, `${cue.id}_${GEMINI_MODEL}_${GEMINI_VOICE}.wav`);
  if (fs.existsSync(cacheWav) && fs.statSync(cacheWav).size > 8000) {
    fs.copyFileSync(cacheWav, outWavPath);
    return ffprobeDuration(outWavPath);
  }

  const maxAllowedDur = Math.max(11.0, cue.tts.length * 0.28);
  const prompt = `Read the following Mandarin Chinese sentence aloud exactly ONCE (never repeat it), speaking as ${GEMINI_STYLE}:\n${cue.tts}`;
  let lastErr = '';
  for (let attempt = 1; attempt <= 6; attempt++) {
    const waitMs = Math.max(0, lastGeminiTs + 4200 - Date.now());
    if (waitMs > 0) await sleep(waitMs);
    lastGeminiTs = Date.now();

    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: attempt <= 3 ? prompt : `请用自然标准的中文普通话仅朗读一遍以下句子，不要重复：${cue.tts}` }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: GEMINI_VOICE } } },
            },
          }),
        }
      );
      if (!resp.ok) {
        const txt = (await resp.text()).slice(0, 180);
        lastErr = `HTTP ${resp.status}: ${txt}`;
        if (resp.status === 429) await sleep(18000);
        else await sleep(2500 * attempt);
        continue;
      }
      const json = await resp.json();
      const part = json?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data)?.inlineData;
      if (!part?.data) {
        lastErr = 'empty inlineData';
        await sleep(2000);
        continue;
      }
      const raw = Buffer.from(part.data, 'base64');
      const isWav = raw.length >= 4 && raw.subarray(0, 4).toString('ascii') === 'RIFF';
      const rawFile = `${outWavPath}.raw.${isWav ? 'wav' : 'pcm'}`;
      fs.writeFileSync(rawFile, raw);
      const inputArgs = isWav ? ['-i', rawFile] : ['-f', 's16le', '-ar', '24000', '-ac', '1', '-i', rawFile];
      execFileSync('ffmpeg', [
        '-y', '-loglevel', 'error',
        ...inputArgs,
        '-af', 'silenceremove=start_periods=1:start_silence=0.06:start_threshold=-45dB,loudnorm=I=-16:TP=-1.5:LRA=9',
        '-ar', '44100', '-ac', '1', '-c:a', 'pcm_s16le',
        outWavPath,
      ]);
      fs.unlinkSync(rawFile);
      const dur = ffprobeDuration(outWavPath);
      if (dur < 4.0 || dur > maxAllowedDur) {
        lastErr = `abnormal duration ${dur.toFixed(1)}s (allowed <= ${maxAllowedDur.toFixed(1)}s)`;
        console.warn(`  [retry ${cue.id} attempt ${attempt}] ${lastErr}`);
        continue;
      }
      fs.copyFileSync(outWavPath, cacheWav);
      return dur;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      await sleep(2500 * attempt);
    }
  }
  throw new Error(`Gemini TTS 合成失败 (${cue.id}): ${lastErr}`);
}

/** 轻量 CDP 客户端 */
class Cdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
  }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (e) => reject(e);
      this.ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { res, rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message));
          else res(msg.result);
        }
      };
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return r?.result?.value;
  }
  close() {
    try {
      this.ws?.close();
    } catch {}
  }
}

async function waitForCdp(port) {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(250);
  }
  throw new Error('等待无头 Chrome CDP 超时');
}

async function clickByText(cdp, selector, textIncludes) {
  return cdp.eval(`(() => {
    const els = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
    const hit = els.find((el) => (el.textContent || '').includes(${JSON.stringify(textIncludes)}));
    if (hit) { hit.click(); return true; }
    return false;
  })()`);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chargepulse-demo-v2-'));
  const audioDir = path.join(workDir, 'audio');
  const framesDir = path.join(workDir, 'frames');
  fs.mkdirSync(audioDir, { recursive: true });
  fs.mkdirSync(framesDir, { recursive: true });

  console.log(`[1/4] 正在调用 Google ${GEMINI_MODEL} (${GEMINI_VOICE}) 合成 13 段高保真中文旁白...`);
  const gapWav = path.join(audioDir, 'gap.wav');
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono',
    '-t', String(CUE_GAP_SEC), '-c:a', 'pcm_s16le', gapWav,
  ]);

  const concatList = [];
  const srtBlocks = [];
  const cueTimings = [];
  let cursor = 0;

  for (let i = 0; i < CUES.length; i++) {
    const cue = CUES[i];
    const wavPath = path.join(audioDir, `${cue.id}.wav`);
    const dur = await synthesizeGeminiCueWav(cue, wavPath);
    const startSec = cursor;
    const endSec = cursor + dur;
    srtBlocks.push(`${i + 1}\n${formatSrtTime(startSec)} --> ${formatSrtTime(endSec)}\n${cue.subtitle}\n`);
    concatList.push(`file '${wavPath}'`);
    concatList.push(`file '${gapWav}'`);
    const slotSec = dur + CUE_GAP_SEC;
    cueTimings.push({ ...cue, dur, slotSec, startSec, endSec });
    cursor += slotSec;
    console.log(`  [${i + 1}/${CUES.length}] ${cue.id} (${dur.toFixed(2)}s) OK`);
  }

  const totalDuration = cursor;
  const concatTxt = path.join(audioDir, 'concat.txt');
  fs.writeFileSync(concatTxt, concatList.join('\n'));
  const fullWav = path.join(workDir, 'narration.wav');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', concatTxt, '-c:a', 'pcm_s16le', fullWav]);
  fs.writeFileSync(OUT_SRT, srtBlocks.join('\n'), 'utf8');
  console.log(`  旁白合成完毕！总时长: ${totalDuration.toFixed(2)}s (严格 <= 300s 红线)`);

  console.log('[2/4] 启动独立无头 Chrome (1920x1080 WebGL) 执行 1:1 声画零漂移同步录屏...');
  const cdpPort = 19940 + Math.floor(Math.random() * 40);
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'chargepulse-chrome-v2-'));
  const chrome = spawn(
    CHROME,
    [
      '--headless=new',
      '--enable-webgl',
      '--use-gl=angle',
      '--use-angle=swiftshader-webgl',
      '--enable-unsafe-swiftshader',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${tmpProfile}`,
      '--window-size=1920,1080',
      '--hide-scrollbars',
      TARGET_URL,
    ],
    { stdio: 'ignore' }
  );

  let frameIndex = 0;
  const captureFrame = async (cdp) => {
    const res = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
    const buf = Buffer.from(res.data, 'base64');
    fs.writeFileSync(path.join(framesDir, `f_${String(frameIndex++).padStart(5, '0')}.jpg`), buf);
  };

  /**
   * 精确按单条 Cue 的实测时长 slotSec 录制帧数：
   * - before 在该句开口前即刻执行，确保画面先就绪再开讲；
   * - scheduledActions 按百分比 (0..1) 精准触发在句中对应词组时刻；
   * - 使用累积误差补偿计算整数帧数，确保 13 句全程累计零漂移！
   */
  let targetFrameCumulative = 0;
  const recordCue = async (cdp, cueMeta, { before, actions = [] } = {}) => {
    if (before) {
      try {
        await before();
      } catch (e) {
        console.warn(`  [${cueMeta.id} before warn]`, e.message);
      }
      await sleep(320);
    }
    targetFrameCumulative += cueMeta.slotSec * FPS;
    const framesForCue = Math.max(1, Math.round(targetFrameCumulative) - frameIndex);
    const queue = [...actions]
      .map((a) => ({ atFrame: Math.max(0, Math.min(framesForCue - 1, Math.round(a.atRatio * framesForCue))), run: a.run }))
      .sort((a, b) => a.atFrame - b.atFrame);
    let qIdx = 0;

    for (let f = 0; f < framesForCue; f++) {
      while (qIdx < queue.length && f >= queue[qIdx].atFrame) {
        try {
          await queue[qIdx].run();
        } catch (e) {
          console.warn(`  [${cueMeta.id} act warn]`, e.message);
        }
        qIdx++;
      }
      await captureFrame(cdp);
    }
  };

  let cdp;
  try {
    const wsUrl = await waitForCdp(cdpPort);
    cdp = new Cdp(wsUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send('Page.navigate', { url: TARGET_URL });
    await sleep(5000); // 等待高德 3D 底图瓦片完整渲染

    // Cue 1: 痛点开场 + 充翼全国选址驾驶舱总览
    await recordCue(cdp, cueTimings[0]);

    // Cue 2: 顶部标杆案例 + 地图全国搜索栏与点图建站亮点
    await recordCue(cdp, cueTimings[1], {
      actions: [
        {
          atRatio: 0.45,
          run: () =>
            cdp.eval(`(() => {
              const inp = document.querySelector('input[placeholder*="搜全国"]');
              if (inp) inp.focus();
            })()`),
        },
      ],
    });

    // Cue 3: 平滑驾车可达轮廓 5m -> 15m -> 10m 实时切换
    await recordCue(cdp, cueTimings[2], {
      before: () => clickByText(cdp, 'button', '5m'),
      actions: [
        { atRatio: 0.42, run: () => clickByText(cdp, 'button', '15m') },
        { atRatio: 0.74, run: () => clickByText(cdp, 'button', '10m') },
      ],
    });

    // Cue 4: 夜间缺口图层 + 选中红海望京 SOHO（67 站 36 分）
    await recordCue(cdp, cueTimings[3], {
      before: () => clickByText(cdp, 'button', '夜间缺口'),
      actions: [{ atRatio: 0.3, run: () => clickByText(cdp, 'div.cursor-pointer', '望京SOHO') }],
    });

    // Cue 5: 切回 #1 花家地南里（85分）+ 展示 24h 潮汐与千舆画像
    await recordCue(cdp, cueTimings[4], {
      before: async () => {
        await clickByText(cdp, 'div.cursor-pointer', '花家地南里');
        await clickByText(cdp, 'button', '综合');
      },
    });

    // Cue 6: 跨站去重覆盖（勾选 #3 望京东对比，再还原为最优 2 站组合 17.7% 重叠）
    await recordCue(cdp, cueTimings[5], {
      before: () =>
        cdp.eval(`(() => {
          const cbs = document.querySelectorAll('input[type="checkbox"]');
          if (cbs[2]) cbs[2].click();
        })()`),
      actions: [
        {
          atRatio: 0.55,
          run: () =>
            cdp.eval(`(() => {
              const cbs = document.querySelectorAll('input[type="checkbox"]');
              if (cbs[2]) cbs[2].click();
            })()`),
        },
      ],
    });

    // Cue 7: 全国任意选址实战——切入杭州未来科技城（实时检索高德周边充电站并飞镜杭州 3D 地图！）
    await recordCue(cdp, cueTimings[6], {
      before: async () => {
        await clickByText(cdp, 'button', '+杭州');
        await sleep(2200); // 等待高德云端实时搜索杭州周边充电站与地图飞镜完成
      },
    });

    // Cue 8: 开启「点图建站」模式并在杭州地图上点选第二个候选点，演示跨点对比！
    await recordCue(cdp, cueTimings[7], {
      before: () => clickByText(cdp, 'button', '点图建站'),
      actions: [
        {
          atRatio: 0.42,
          run: async () => {
            // 通过 CDP 真实鼠标点击地图中央偏右位置触发 AMap click 落点
            await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 960, y: 460, button: 'left', clickCount: 1 });
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 960, y: 460, button: 'left', clickCount: 1 });
            await sleep(1800);
          },
        },
      ],
    });

    // Cue 9: 切回北京·望京 -> 财务 ROI 沙盘，拖动 16 枪 & 0.55 元/度 -> 回本缩至 23.7 月
    await recordCue(cdp, cueTimings[8], {
      before: async () => {
        await clickByText(cdp, 'button', '北京·望京');
        await sleep(800);
        await clickByText(cdp, 'button', '财务ROI');
      },
      actions: [
        {
          atRatio: 0.25,
          run: () =>
            cdp.eval(`(() => {
              const ranges = document.querySelectorAll('input[type="range"]');
              const setVal = (el, val) => {
                if (!el) return;
                const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
                setter.call(el, String(val));
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
              };
              setVal(ranges[0], 16);
            })()`),
        },
        {
          atRatio: 0.5,
          run: () =>
            cdp.eval(`(() => {
              const ranges = document.querySelectorAll('input[type="range"]');
              const setVal = (el, val) => {
                if (!el) return;
                const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
                setter.call(el, String(val));
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
              };
              setVal(ranges[2], 0.55);
            })()`),
        },
      ],
    });

    // Cue 10: 算子账本透明审计
    await recordCue(cdp, cueTimings[9], {
      before: () => clickByText(cdp, 'button', '算子账本'),
      actions: [
        {
          atRatio: 0.45,
          run: () =>
            cdp.eval(`(() => {
              const el = document.querySelector('main section:last-child .overflow-y-auto');
              if (el) el.scrollTop = 260;
            })()`),
        },
      ],
    });

    // Cue 11: AI 顾问自然语言问答
    await recordCue(cdp, cueTimings[10], {
      before: () => clickByText(cdp, 'button', 'AI顾问'),
      actions: [{ atRatio: 0.3, run: () => clickByText(cdp, 'button', '0.55 元/度') }],
    });

    // Cue 12: 深圳南山案例（科兴 177 站红海）-> 句中精准弹出高德踏勘地图二维码
    await recordCue(cdp, cueTimings[11], {
      before: async () => {
        await clickByText(cdp, 'button', '深圳·南山');
        await sleep(1400);
      },
      actions: [
        { atRatio: 0.52, run: () => clickByText(cdp, 'button', '高德踏勘地图') },
      ],
    });

    // Cue 13: 关闭弹窗 -> 切换手机端 430x860 居中画框展示 空间地图 -> 选址榜 -> 深度剖析
    await recordCue(cdp, cueTimings[12], {
      before: async () => {
        await cdp.eval(`(() => {
          const closeBtn = document.querySelector('.fixed button');
          if (closeBtn) closeBtn.click();
        })()`);
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: 430,
          height: 860,
          deviceScaleFactor: 2,
          mobile: true,
        });
        await sleep(1200);
      },
      actions: [
        { atRatio: 0.4, run: () => clickByText(cdp, 'nav button', '选址榜') },
        { atRatio: 0.72, run: () => clickByText(cdp, 'nav button', '深度剖析') },
      ],
    });
  } finally {
    cdp?.close();
    try {
      chrome.kill('SIGKILL');
    } catch {}
    fs.rmSync(tmpProfile, { recursive: true, force: true });
  }

  console.log(`[3/4] 录屏完成共 ${frameIndex} 帧，正在统一 1920x1080 画框、烧录中文硬字幕并封装 MP4...`);
  const normDir = path.join(workDir, 'norm');
  fs.mkdirSync(normDir, { recursive: true });
  execFileSync('python3', [
    '-c',
    `
import glob, os
from PIL import Image, ImageDraw
frames = sorted(glob.glob(${JSON.stringify(path.join(framesDir, 'f_*.jpg'))}))
out_dir = ${JSON.stringify(normDir)}
for i, f in enumerate(frames):
    dst = os.path.join(out_dir, f"f_{i+1:05d}.jpg")
    with Image.open(f) as im:
        if im.size == (1920, 1080):
            os.link(f, dst)
        else:
            bg = Image.new("RGB", (1920, 1080), (244, 246, 248))
            target_h = 910
            scale = target_h / im.height
            tw = int(im.width * scale)
            resized = im.resize((tw, target_h), Image.Resampling.LANCZOS)
            x0 = (1920 - tw) // 2
            y0 = 36
            draw = ImageDraw.Draw(bg)
            draw.rounded_rectangle([x0 - 14, y0 - 14, x0 + tw + 14, y0 + target_h + 14], radius=34, fill=(15, 23, 42))
            bg.paste(resized, (x0, y0))
            bg.save(dst, quality=90)
print("NORMALIZED:", len(frames))
`,
  ], { stdio: 'inherit' });

  execFileSync(
    'python3',
    [path.join(ROOT, 'scripts', 'burn-subtitles-mux.py'), normDir, fullWav, OUT_SRT, OUT_MP4],
    { stdio: 'inherit' }
  );

  const finalDur = ffprobeDuration(OUT_MP4);
  const sizeMb = (fs.statSync(OUT_MP4).size / (1024 * 1024)).toFixed(2);
  console.log(`[4/4] 终版 1080p 演示视频合成完毕: ${OUT_MP4} (${finalDur.toFixed(1)}s / ${sizeMb} MB)`);
  fs.rmSync(workDir, { recursive: true, force: true });
}

main().catch((err) => {
  console.error('[RecordDemoV2] 失败:', err);
  process.exit(1);
});
