/**
 * 充翼全栈服务入口
 * 同时托管 REST API (/api/*) 与生产构建后的静态前端资源 (dist/)
 */

import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiRouter } from './routes/api.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** 加载本地 .env 文件（零外部依赖，仅补齐未设置的环境变量） */
function loadDotEnvIfPresent() {
  const envPath = path.resolve(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf-8');
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

export function createApp() {
  loadDotEnvIfPresent();
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.use('/api', createApiRouter());

  // 若存在 Vite 构建产物则自动托管前端静态页面
  const distDir = path.resolve(__dirname, '..', 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  const port = Number(process.env.PORT ?? 8788);
  const app = createApp();
  app.listen(port, '127.0.0.1', () => {
    console.log(`[ChargePulse] 充翼空间智能选址服务已启动: http://127.0.0.1:${port}`);
  });
}
