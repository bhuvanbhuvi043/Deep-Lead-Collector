import dotenv from 'dotenv';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import type { DepthMode, LeadRecord, RequiredField } from './src/types/lead.ts';
import {
  createAndStartResearchJob,
  enrichLeadsBatchFromWebsites,
  enrichSingleLeadWithSearch,
  getJobHandle,
  planSubQueries,
} from './server/geminiPipeline.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timestamp: new Date().toISOString() });
});

app.post('/api/research/plan', async (req, res) => {
  const body = req.body as {
    query?: unknown;
    depth?: unknown;
  };
  const query = typeof body.query === 'string' ? body.query.trim() : '';
  if (!query || query.length < 3) {
    res.status(400).json({ error: 'Please enter a valid research query (at least 3 characters).' });
    return;
  }

  const depth: DepthMode =
    body.depth === 'quick' || body.depth === 'deep' || body.depth === 'exhaustive'
      ? body.depth
      : 'quick';

  try {
    const logs: Array<{ level: string; message: string; detail?: string }> = [];
    const plan = await planSubQueries(query, depth, (level, message, detail) => {
      logs.push({ level, message, detail });
    });
    res.json({ plan, logs });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: message });
  }
});

app.post('/api/research/enrich-websites', async (req, res) => {
  const body = req.body as { leads?: unknown };
  if (!Array.isArray(body.leads)) {
    res.status(400).json({ error: 'An array of leads is required.' });
    return;
  }
  const leads = body.leads.filter(
    (item): item is LeadRecord =>
      Boolean(item) && typeof item === 'object' && typeof (item as LeadRecord).name === 'string'
  );
  try {
    const updated = await enrichLeadsBatchFromWebsites(leads);
    res.json({ leads: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: message });
  }
});

app.post('/api/research/start', (req, res) => {
  const body = req.body as {
    query?: unknown;
    depth?: unknown;
    requiredFields?: unknown;
  };

  const query = typeof body.query === 'string' ? body.query.trim() : '';
  if (!query || query.length < 3) {
    res.status(400).json({ error: 'Please enter a valid research query (at least 3 characters).' });
    return;
  }

  const depth: DepthMode =
    body.depth === 'quick' || body.depth === 'deep' || body.depth === 'exhaustive'
      ? body.depth
      : 'quick';

  const validFields = new Set<RequiredField>(['website', 'phone', 'email', 'address']);
  const requiredFields: RequiredField[] = Array.isArray(body.requiredFields)
    ? body.requiredFields.filter((f): f is RequiredField => validFields.has(f as RequiredField))
    : ['website', 'phone', 'email', 'address'];

  const job = createAndStartResearchJob({ query, depth, requiredFields });
  res.status(201).json({ job });
});

app.get('/api/research/stream/:jobId', (req, res) => {
  const { jobId } = req.params;
  const handle = getJobHandle(jobId);

  if (!handle) {
    res.status(404).json({ error: 'Research job not found.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendSnapshot = (jobData: typeof handle.job) => {
    res.write(`data: ${JSON.stringify({ type: 'job_update', job: jobData })}\n\n`);
  };

  // Send immediate snapshot
  sendSnapshot(handle.job);

  const listener = (updatedJob: typeof handle.job) => {
    sendSnapshot(updatedJob);
    if (
      updatedJob.status === 'completed' ||
      updatedJob.status === 'stopped' ||
      updatedJob.status === 'error'
    ) {
      res.write(`data: ${JSON.stringify({ type: 'done', status: updatedJob.status })}\n\n`);
    }
  };

  handle.listeners.add(listener);

  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 15000);

  req.on('close', () => {
    clearInterval(keepAlive);
    handle.listeners.delete(listener);
  });
});

app.post('/api/research/:jobId/pause', (req, res) => {
  const handle = getJobHandle(req.params.jobId);
  if (!handle) {
    res.status(404).json({ error: 'Research job not found.' });
    return;
  }
  handle.isPaused = true;
  handle.job.status = 'paused';
  handle.job.updatedAt = new Date().toISOString();
  for (const listener of handle.listeners) {
    listener(handle.job);
  }
  res.json({ job: handle.job });
});

app.post('/api/research/:jobId/resume', (req, res) => {
  const handle = getJobHandle(req.params.jobId);
  if (!handle) {
    res.status(404).json({ error: 'Research job not found.' });
    return;
  }
  handle.isPaused = false;
  handle.job.status =
    handle.job.currentStage === 1
      ? 'planning'
      : handle.job.currentStage === 2
        ? 'discovering'
        : 'enriching';
  handle.job.updatedAt = new Date().toISOString();
  for (const listener of handle.listeners) {
    listener(handle.job);
  }
  res.json({ job: handle.job });
});

app.post('/api/research/:jobId/stop', (req, res) => {
  const handle = getJobHandle(req.params.jobId);
  if (!handle) {
    res.status(404).json({ error: 'Research job not found.' });
    return;
  }
  handle.isStopped = true;
  handle.isPaused = false;
  res.json({ ok: true });
});

app.post('/api/research/re-enrich', async (req, res) => {
  const body = req.body as {
    lead?: LeadRecord;
    targetGeography?: string;
  };

  if (!body.lead || !body.lead.name) {
    res.status(400).json({ error: 'Valid lead record is required.' });
    return;
  }

  try {
    const updatedLead = await enrichSingleLeadWithSearch(
      body.lead,
      body.targetGeography || ''
    );
    res.json({ lead: updatedLead });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: message });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production' || process.argv.includes('--production');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DeepLead Collector server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
