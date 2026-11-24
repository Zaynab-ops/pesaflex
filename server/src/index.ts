import { createApp } from './app.js';
import { env } from './config/env.js';
import { startJobs } from './lib/jobs.js';
import { darajaMode } from './lib/daraja.js';
import { ocrProvider } from './lib/ocr.js';
import { webAppDir } from './lib/webapp.js';
import './lib/payments.js'; // registers how M-Pesa results are applied (also for simulated callbacks)

createApp().listen(env.PORT, () => {
  console.log(`PesaFlex API listening on http://localhost:${env.PORT}`);
  console.log(`  M-Pesa: ${darajaMode()}${darajaMode() === 'simulate' ? ' (no real money moves)' : ''} · receipts: ${ocrProvider()} · background jobs: ${env.jobs ? 'on' : 'off'}`);
  console.log(`  web app: ${webAppDir() ? 'served from this server' : 'not built (API only)'}`);
  if (env.jobs) startJobs();
});
