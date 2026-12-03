/**
 * 《充翼 · 新能源超充站与夜间补能缺口时空选址官》1080p 真机动态实操演示视频全自动录制与合成器
 * - 100% 真实动态浏览器交互录屏（独立无头 Chrome CDP，绝不触碰宿主机日常浏览器窗口）
 * - macOS 原生自然中文语音（Tingting，语速自然适中）+ 底部高对比双行中文硬字幕
 * - 严格控制在 3 分 15 秒 – 3 分 45 秒（远低于官方 5 分钟限制），输出 H.264/AAC 1920x1080 MP4
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SUB_DIR = path.join(ROOT, 'docs', 'submission');
const OUT_MP4 = path.join(SUB_DIR, '充翼-操作演示视频-1080p.mp4');
const OUT_SRT = path.join(SUB_DIR, '充翼-操作演示视频-1080p.srt');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TARGET_URL = process.env.DEMO_URL || 'http://127.0.0.1:8788/';

const FPS = 12; // CDP 实时渲染帧率，ffmpeg 转封装为标准 30fps 流畅播放
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SCENES = [
  {
    id: 's1',
    badge: '01 / 05 · 高德 3D 实测选址驾驶舱',
    mode: 'desktop',
    sentences: [
      '建一座十二枪液冷超充站，含电力增容总投超过一百万，靠传统直线画圆选址极易踩进红海价格战或夜间空置陷阱。',
      '充翼是面向新能源运营商与商业物业的空间智能选址决策平台，深度融合高德千舆、高德标准MCP与JS API 3D底图。',
      '打开北京望京与酒仙桥战区，系统实时接入高德城市天气、周边实测充电站分布，以及高德千舆九十七顶点真实路网等时圈。',
    ],
  },
  {
    id: 's2',
    badge: '02 / 05 · 路网等时圈与日夜补能缺口',
    mode: 'desktop',
    sentences: [
      '告别粗糙的直线半径，顶部一键切换五分钟、十分钟与十五分钟驾车等时圈，多边形严格贴合城市主干路网并剔除水域阻隔。',
      '系统将真实等时圈多边形直接传入千舆客群画像，切片对比夜间无私桩社区缺口与日间商办快充需求，并识别真实司机职业占比。',
      '对比三十六分的望京SOHO红海点位与八十五分的花家地南里优选地块，右侧二十四小时潮汐曲线与千舆真实司机占比一目了然。',
    ],
  },
  {
    id: 's3',
    badge: '03 / 05 · 千舆跨站去重防客群内耗',
    mode: 'desktop',
    sentences: [
      '多站联合布局最怕新站抢老站生意。充翼借助高德千舆多地点合并去重画像能力，量化测算站点间的客群重叠损耗。',
      '在左侧榜单自由勾选两个或三个候选地块，地图实时绘出联合覆盖连线，左下角即时给出跨站去重净覆盖人群与重叠率预警。',
      '可以看到，花家地与酒仙桥组合重叠率仅十七点七个百分点，夜间实测去重设备超五十八万，适合同步立项投资。',
    ],
  },
  {
    id: 's4',
    badge: '04 / 05 · 财务 ROI 沙盘与空间 AI 顾问',
    mode: 'desktop',
    sentences: [
      '空间洞察最终要落到真金白银的账本。切换到财务ROI沙盘，拖动超充枪数与服务费滑块，系统结合价格弹性实时重算翻台率与回本周期。',
      '切换到算子账本，本次分析调用的高德千舆十一项算子路径、实测任务编号、耗时与三十分钟防误扣缓存全程透明可追溯。',
      '在AI顾问面板里，团队成员可直接用自然语言追问服务费调价或夜间缺口对比，立即获得有数据依据的结构化决策建议。',
    ],
  },
  {
    id: 's5',
    badge: '05 / 05 · 多城实测、高德踏勘地图与手机端',
    mode: 'hybrid',
    sentences: [
      '一键切换深圳南山战区，系统同样精准揪出科兴科学园周边一百七十七座充电站的红海内卷，并支持三D与二D视角平滑切换。',
      '方案定稿后，点击右上角调用千舆个人专属地图接口，一键生成高德App实地踏勘二维码，扫码即可导航去现场复核变压器。',
      '充翼同时原生适配手机端四栏导航，外勤拓展经理在踏勘现场单手即可切换地图、选址榜、深度剖析与AI顾问，完成选址到落地的全链路闭环。',
    ],
  },
];

function ffprobeDuration(filePath) {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
    { encoding: 'utf-8' }
  ).trim();
  return Number(out);
}

function formatSrtTime(sec) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(r).padStart(3, '0')}`;
}

function wrapSubtitle(text, maxChars = 28) {
  if (text.length <= maxChars) return text;
  const mid = Math.ceil(text.length / 2);
  // 优先在标点附近断行
  for (let offset = 0; offset <= 6; offset++) {
    for (const pos of [mid + offset, mid - offset]) {
      if (pos > 6 && pos < text.length - 4 && /[，。、；：]/.test(text[pos])) {
        return `${text.slice(0, pos + 1)}\n${text.slice(pos + 1)}`;
      }
    }
  }
  return `${text.slice(0, mid)}\n${text.slice(mid)}`;
}

/** 1. 用 macOS Tingting 自然语速合成每句中文旁白并构建精确时间轴与 SRT */
function buildNarrationAudio(workDir) {
  const audioDir = path.join(workDir, 'audio');
  fs.mkdirSync(audioDir, { recursive: true });

  const concatParts = [];
  const srtEntries = [];
  const sceneTimings = [];
  let cursor = 0.35; // 片头静音 0.35s

  const makeSilence = (name, durSec) => {
    const p = path.join(audioDir, name);
    execFileSync('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono',
      '-t', durSec.toFixed(3), '-c:a', 'pcm_s16le', p,
    ], { stdio: 'ignore' });
    return p;
  };

  concatParts.push(makeSilence('lead.wav', cursor));
  let srtIdx = 1;

  for (const scene of SCENES) {
    const startSec = cursor;
    for (let i = 0; i < scene.sentences.length; i++) {
      const sentence = scene.sentences[i];
      const aiffPath = path.join(audioDir, `${scene.id}_${i}.aiff`);
      const wavPath = path.join(audioDir, `${scene.id}_${i}.wav`);
      // 使用自然适中语速 185 wpm（Tingting 中文普通话）
      execFileSync('say', ['-v', 'Tingting', '-r', '185', '-o', aiffPath, sentence]);
      execFileSync('ffmpeg', [
        '-y', '-i', aiffPath, '-ar', '44100', '-ac', '1', '-c:a', 'pcm_s16le', wavPath,
      ], { stdio: 'ignore' });
      const dur = ffprobeDuration(wavPath);
      srtEntries.push({
        index: srtIdx++,
        start: cursor,
        end: cursor + dur,
        text: wrapSubtitle(sentence, 30),
      });
      concatParts.push(wavPath);
      cursor += dur;

      const gap = i === scene.sentences.length - 1 ? 0.55 : 0.32;
      concatParts.push(makeSilence(`gap_${scene.id}_${i}.wav`, gap));
      cursor += gap;
    }
    sceneTimings.push({ id: scene.id, badge: scene.badge, start: startSec, end: cursor, duration: cursor - startSec });
  }

  // 片尾定格缓冲 1.2 秒
  concatParts.push(makeSilence('tail.wav', 1.2));
  cursor += 1.2;

  const listFile = path.join(audioDir, 'concat.txt');
  fs.writeFileSync(listFile, concatParts.map((p) => `file '${p}'`).join('\n'), 'utf-8');
  const fullWav = path.join(workDir, 'narration.wav');
  execFileSync('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', fullWav], { stdio: 'ignore' });

  const srtContent = srtEntries
    .map((e) => `${e.index}\n${formatSrtTime(e.start)} --> ${formatSrtTime(e.end)}\n${e.text}\n`)
    .join('\n');
  fs.writeFileSync(OUT_SRT, srtContent, 'utf-8');

  return { fullWav, totalDuration: cursor, sceneTimings, srtEntries };
}

/** 简易原生 CDP 客户端 */
async function waitForCdp(port) {
  for (let i = 0; i < 45; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json`);
      const list = await r.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(200);
  }
  throw new Error('Chrome CDP 未就绪');
}

class Cdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
  }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', reject);
      this.ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { res, rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message));
          else res(msg.result);
        }
      });
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const out = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    return out?.result?.value;
  }
  close() {
    this.ws?.close();
  }
}

async function clickByText(cdp, selector, textIncludes) {
  return cdp.eval(`(() => {
    const els = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
    const el = els.find(e => (e.textContent || '').includes(${JSON.stringify(textIncludes)}));
    if (el) { el.click(); return true; }
    return false;
  })()`);
}

async function main() {
  fs.mkdirSync(SUB_DIR, { recursive: true });
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chargepulse-demo-'));
  console.log('[1/4] 正在合成中文旁白与精确时间轴...');
  const { fullWav, totalDuration, sceneTimings } = buildNarrationAudio(workDir);
  console.log(`  旁白总时长: ${totalDuration.toFixed(1)}s`, sceneTimings.map((s) => `${s.id}:${s.duration.toFixed(1)}s`).join(' | '));

  const framesDir = path.join(workDir, 'frames');
  fs.mkdirSync(framesDir, { recursive: true });

  console.log('[2/4] 启动独立无头 Chrome (1920x1080 WebGL) 执行真实动态操作录屏...');
  const cdpPort = 19620 + Math.floor(Math.random() * 400);
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'chargepulse-chrome-'));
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
    const name = path.join(framesDir, `f_${String(frameIndex++).padStart(5, '0')}.jpg`);
    fs.writeFileSync(name, buf);
  };

  /** 在 durationSec 秒内按 FPS 连续抓帧，并按相对时间触发真实 DOM 操作 */
  const recordSegment = async (cdp, durationSec, actions) => {
    const totalFrames = Math.max(1, Math.round(durationSec * FPS));
    const actionQueue = [...actions].sort((a, b) => a.atSec - b.atSec);
    let nextAct = 0;
    const frameIntervalMs = 1000 / FPS;

    for (let f = 0; f < totalFrames; f++) {
      const elapsedSec = f / FPS;
      while (nextAct < actionQueue.length && elapsedSec >= actionQueue[nextAct].atSec) {
        try {
          await actionQueue[nextAct].run();
        } catch (err) {
          console.warn('  [action warn]', err.message);
        }
        nextAct++;
      }
      const t0 = Date.now();
      await captureFrame(cdp);
      const spend = Date.now() - t0;
      if (spend < frameIntervalMs) {
        await sleep(Math.min(40, frameIntervalMs - spend));
      }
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
    await sleep(4500); // 等待高德 3D 地图与全部数据完整加载

    // 片头缓冲帧
    await recordSegment(cdp, 0.35, []);

    // 场景 1：高德 3D 实测选址驾驶舱总览
    await recordSegment(cdp, sceneTimings[0].duration, [
      { atSec: 5.5, run: () => clickByText(cdp, 'button', '5m') },
      { atSec: 9.0, run: () => clickByText(cdp, 'button', '10m') },
    ]);

    // 场景 2：路网等时圈与日夜补能缺口
    await recordSegment(cdp, sceneTimings[1].duration, [
      { atSec: 1.5, run: () => clickByText(cdp, 'button', '15m') },
      { atSec: 5.5, run: () => clickByText(cdp, 'button', '10m') },
      { atSec: 8.5, run: () => clickByText(cdp, 'button', '夜间缺口') },
      { atSec: 12.5, run: () => clickByText(cdp, 'button', '日间快充') },
      { atSec: 15.5, run: () => clickByText(cdp, 'button', '综合') },
      { atSec: 17.5, run: () => clickByText(cdp, 'div.cursor-pointer', '望京SOHO') },
      { atSec: 21.5, run: () => clickByText(cdp, 'div.cursor-pointer', '花家地南里') },
    ]);

    // 场景 3：跨站去重防客群内耗
    await recordSegment(cdp, sceneTimings[2].duration, [
      {
        atSec: 3.5,
        run: () =>
          cdp.eval(`(() => {
            const cbs = document.querySelectorAll('input[type="checkbox"]');
            if (cbs[2]) cbs[2].click();
          })()`),
      },
      {
        atSec: 9.5,
        run: () =>
          cdp.eval(`(() => {
            const cbs = document.querySelectorAll('input[type="checkbox"]');
            if (cbs[3]) cbs[3].click();
          })()`),
      },
      {
        atSec: 15.0,
        run: () =>
          cdp.eval(`(() => {
            const cbs = document.querySelectorAll('input[type="checkbox"]');
            if (cbs[3]) cbs[3].click();
            if (cbs[2]) cbs[2].click();
          })()`),
      },
    ]);

    // 场景 4：财务 ROI 沙盘 + 算子账本 + AI 顾问
    await recordSegment(cdp, sceneTimings[3].duration, [
      { atSec: 0.8, run: () => clickByText(cdp, 'button', '财务ROI') },
      {
        atSec: 4.5,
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
        atSec: 7.5,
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
      { atSec: 10.5, run: () => clickByText(cdp, 'button', '算子账本') },
      {
        atSec: 13.5,
        run: () =>
          cdp.eval(`(() => {
            const scrollEl = document.querySelector('main section:last-child .overflow-y-auto');
            if (scrollEl) scrollEl.scrollTop = 260;
          })()`),
      },
      { atSec: 17.5, run: () => clickByText(cdp, 'button', 'AI顾问') },
      { atSec: 20.0, run: () => clickByText(cdp, 'button', '0.55 元/度') },
    ]);

    // 场景 5：深圳南山 3D 切换 + 高德踏勘专属地图二维码 + 手机端实机演示
    await recordSegment(cdp, sceneTimings[4].duration, [
      { atSec: 0.6, run: () => clickByText(cdp, 'button', '深圳·南山') },
      { atSec: 4.0, run: () => clickByText(cdp, 'button', '3D') },
      { atSec: 6.5, run: () => clickByText(cdp, 'button', '高德踏勘地图') },
      {
        atSec: 13.5,
        run: async () => {
          // 关闭二维码弹窗
          await cdp.eval(`(() => {
            const closeBtn = document.querySelector('.fixed button');
            if (closeBtn) closeBtn.click();
          })()`);
          // 切换至手机端 390x844 居中预览（实际视口切为 420x860 验证移动原生 4-Tab）
          await cdp.send('Emulation.setDeviceMetricsOverride', {
            width: 430,
            height: 860,
            deviceScaleFactor: 2,
            mobile: true,
          });
        },
      },
      { atSec: 17.0, run: () => clickByText(cdp, 'nav button', '选址榜') },
      { atSec: 20.5, run: () => clickByText(cdp, 'nav button', '深度剖析') },
      { atSec: 23.5, run: () => clickByText(cdp, 'nav button', 'AI顾问') },
    ]);

    // 切回桌面端定格片尾 1.2s
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(300);
    await recordSegment(cdp, 1.2, []);
  } finally {
    cdp?.close();
    chrome.kill('SIGTERM');
    fs.rmSync(tmpProfile, { recursive: true, force: true });
  }

  console.log(`[3/4] 录制完成共 ${frameIndex} 帧，开始使用 ffmpeg 合成 1080p 演示视频与中文硬字幕...`);

  // 因为最后一幕切了手机视口，每帧尺寸可能不同（1920x1080 与 860x1720），先用 ffmpeg 滤镜统一缩放居中到 1920x1080（浅灰底框）
  const normDir = path.join(workDir, 'norm');
  fs.mkdirSync(normDir, { recursive: true });

  // 用 Python PIL 高速规范化所有手机帧为带现代手机边框的 1920x1080 帧（桌面帧直接软链零拷贝！）
  execFileSync('python3', [
    '-c',
    `
import os, glob
from PIL import Image, ImageDraw
frames = sorted(glob.glob(${JSON.stringify(framesDir)} + "/f_*.jpg"))
out_dir = ${JSON.stringify(normDir)}
for f in frames:
    base = os.path.basename(f)
    dst = os.path.join(out_dir, base)
    with Image.open(f) as im:
        if im.size == (1920, 1080):
            os.symlink(f, dst)
        else:
            bg = Image.new("RGB", (1920, 1080), (244, 246, 248))
            target_h = 920
            scale = target_h / im.height
            tw = int(im.width * scale)
            resized = im.resize((tw, target_h), Image.Resampling.LANCZOS)
            x0 = (1920 - tw) // 2
            y0 = 40
            draw = ImageDraw.Draw(bg)
            draw.rounded_rectangle([x0 - 14, y0 - 14, x0 + tw + 14, y0 + target_h + 14], radius=34, fill=(15, 23, 42))
            bg.paste(resized, (x0, y0))
            bg.save(dst, quality=90)
print("NORMALIZED:", len(frames))
`,
  ], { stdio: 'inherit' });

  // 使用 Python Pillow 烧录高对比度中文硬字幕并调用 ffmpeg 封装 1080p H.264 + AAC
  execFileSync(
    'python3',
    [path.join(ROOT, 'scripts', 'burn-subtitles-mux.py'), normDir, fullWav, OUT_SRT, OUT_MP4],
    { stdio: 'inherit' }
  );

  const finalDur = ffprobeDuration(OUT_MP4);
  const sizeMb = (fs.statSync(OUT_MP4).size / (1024 * 1024)).toFixed(2);
  console.log(`[4/4] 1080p 演示视频合成完毕: ${OUT_MP4} (${finalDur.toFixed(1)}s / ${sizeMb} MB)`);

  fs.rmSync(workDir, { recursive: true, force: true });
}

main().catch((err) => {
  console.error('[RecordDemo] 失败:', err);
  process.exit(1);
});
