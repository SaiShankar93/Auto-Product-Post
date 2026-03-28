require('dotenv').config();
const express = require('express');
const cors = require('cors');
const http = require('http');
const { WebSocketServer } = require('ws');
const cron = require('node-cron');
const Agent = require('./agent');
const { connectDB } = require('./db');
const logger = require('./utils/logger');

const app = express();
const PORT = process.env.PORT || 4000;

// Middleware
app.use(cors());
app.use(express.json());

// Initialize agent (lazy init inside async start)
let agent;

async function startServer() {
  // Connect to Database
  await connectDB(process.env.MONGODB_URI);

  // Create agent instance
  agent = new Agent();

  // ─── REST API ────────────────────────────────────────────────────────────────

  // Agent status
  app.get('/api/status', async (req, res) => {
    res.json(await agent.getStatus());
  });

  // Start agent
  app.post('/api/agent/start', async (req, res) => {
    try {
      await agent.start();
      res.json({ success: true, state: agent.state, message: 'Agent started' });
    } catch (err) {
      logger.error('Failed to start agent via API:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Fetch from AliExpress
  app.post('/api/agent/fetch', async (req, res) => {
    try {
      const searchQueries = req.body.queries || ['wireless keyboard'];
      const maxItems = parseInt(req.body.maxItems || '20');
      const result = await agent.fetchFromAliExpress(searchQueries, maxItems);
      res.json({ success: true, ...result, message: `Fetched ${result.count} products from AliExpress` });
    } catch (err) {
      logger.error('Failed to fetch from AliExpress via API:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Pause agent
  app.post('/api/agent/pause', (req, res) => {
    agent.pause();
    res.json({ success: true, state: agent.state, message: 'Agent paused' });
  });

  // Resume agent
  app.post('/api/agent/resume', (req, res) => {
    agent.resume();
    res.json({ success: true, state: agent.state, message: 'Agent resumed' });
  });

  // Stop agent
  app.post('/api/agent/stop', (req, res) => {
    agent.stop();
    res.json({ success: true, state: agent.state, message: 'Agent stopped' });
  });

  // Reset agent
  app.post('/api/agent/reset', async (req, res) => {
    await agent.reset();
    res.json({ success: true, state: agent.state, message: 'Agent reset' });
  });

  // Update config
  app.put('/api/config', (req, res) => {
    agent.updateConfig(req.body);
    res.json({ success: true, config: agent.config });
  });

  // Get products
  app.get('/api/products', async (req, res) => {
    const result = await agent.getProducts({
      status: req.query.status,
      category: req.query.category,
      search: req.query.search,
      page: req.query.page,
      limit: req.query.limit
    });
    res.json(result);
  });

  // Get categories
  app.get('/api/categories', async (req, res) => {
    res.json(await agent.getCategories());
  });

  // Get logs
  app.get('/api/logs', (req, res) => {
    const logs = agent.getLogs({
      level: req.query.level,
      limit: req.query.limit
    });
    res.json(logs);
  });

  // Check Django connection
  app.get('/api/django/check', async (req, res) => {
    const result = await agent.djangoClient.checkConnection();
    res.json(result);
  });

  // Proxy an image URL through the server (avoids CORS issues in the browser)
  app.get('/api/proxy-image', async (req, res) => {
    const { url } = req.query;
    if (!url) return res.status(400).json({ error: 'url query param required' });
    try {
      const axios = require('axios');
      const response = await axios.get(url, { responseType: 'stream', timeout: 10000 });
      const contentType = response.headers['content-type'] || 'image/jpeg';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Access-Control-Allow-Origin', '*');
      response.data.pipe(res);
    } catch (err) {
      res.status(502).json({ error: 'Failed to proxy image', detail: err.message });
    }
  });

  // Mark a product as posted (called from vendor dashboard after external posting)
  const Product = require('./models/Product');
  app.patch('/api/products/:id/posted', async (req, res) => {
    try {
      const product = await Product.findByIdAndUpdate(
        req.params.id,
        { status: 'posted', postedAt: new Date() },
        { new: true }
      );
      if (!product) return res.status(404).json({ error: 'Product not found' });
      res.json({ success: true, product: { id: product._id, status: product.status } });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ─── HTTP + WebSocket Server ─────────────────────────────────────────────────

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server });

  // Track connected clients
  const clients = new Set();

  wss.on('connection', async (ws) => {
    clients.add(ws);
    logger.info(`WebSocket client connected (total: ${clients.size})`);

    // Send initial state
    const status = await agent.getStatus();
    ws.send(JSON.stringify({
      type: 'init',
      data: status
    }));

    ws.on('close', () => {
      clients.delete(ws);
      logger.info(`WebSocket client disconnected (total: ${clients.size})`);
    });

    ws.on('error', (err) => {
      logger.error('WebSocket client error:', err);
      clients.delete(ws);
    });
  });

  async function broadcast(type, data) {
    const status = await agent.getStatus();
    const message = JSON.stringify({ 
      type, 
      data, 
      stats: status.stats,
      timestamp: new Date().toISOString() 
    });
    for (const ws of clients) {
      if (ws.readyState === 1) {
        ws.send(message);
      }
    }
  }

  // Wire up agent events → WebSocket broadcasts
  agent.on('log', (entry) => broadcast('log', entry));
  agent.on('stateChange', (data) => broadcast('stateChange', { ...data }));
  agent.on('configUpdate', (config) => broadcast('configUpdate', config));
  agent.on('productPosting', (data) => broadcast('productPosting', data));
  agent.on('productPosted', async (data) => {
    broadcast('productPosted', {
      product: { id: data.product.id, name: data.product.name, sku: data.product.sku, category: data.product.category, price: data.product.price },
      elapsed: data.elapsed
    });
  });
  agent.on('productFailed', (data) => broadcast('productFailed', {
    product: { id: data.product.id, name: data.product.name, sku: data.product.sku },
    error: data.result.error
  }));
  agent.on('batchStart', (data) => broadcast('batchStart', data));
  agent.on('batchComplete', (data) => broadcast('batchComplete', data));

  agent.on('fetchStart', (data) => broadcast('fetchStart', data));
  agent.on('fetchComplete', (data) => broadcast('fetchComplete', data));
  agent.on('fetchError', (data) => broadcast('fetchError', data));

  // ─── Cron Scheduler ──────────────────────────────────────────────────────────
  const cronSchedule = process.env.CRON_SCHEDULE || '0 2 * * *';

  cron.schedule(cronSchedule, async () => {
    logger.info(`[CRON] Starting AliExpress auto-fetch (${cronSchedule})...`);
    await agent.autoFetchAllCategories(10);
    
    if (agent.state !== 'running') {
      logger.info('Auto-starting the posting engine to Django after cron fetch.');
      await agent.start();
    }
  });

  // ─── Auto-Start ──────────────────────────────────────────────────────────────
  if (process.env.AUTO_START_AGENT === 'true') {
    logger.info('[AUTO-START] Agent automation enabled. Starting initial fetch and posting...');
    setTimeout(async () => {
      try {
        logger.info('Auto-start: Initializing first fetch across all categories');
        await agent.autoFetchAllCategories(5);
        logger.info('Auto-start: Beginning automated posting engine');
        await agent.start();
      } catch (err) {
        logger.error('[AUTO-START] Error during initial automation:', err);
      }
    }, 5000);
  }

  // ─── Start ───────────────────────────────────────────────────────────────────

  server.listen(PORT, async () => {
    const status = await agent.getStatus();
    console.log(`
╔══════════════════════════════════════════════════════════════╗
║                 AI PRODUCT POSTING AGENT                    ║
╠══════════════════════════════════════════════════════════════╣
║  REST API:    http://localhost:${PORT}/api                     ║
║  WebSocket:   ws://localhost:${PORT}                           ║
║  Products:    ${status.stats.totalProducts} (MongoDB)                             ║
║  Categories:  ${(await agent.getCategories()).length}                                           ║
╠══════════════════════════════════════════════════════════════╣
║  Endpoints:                                                  ║
║  GET    /api/status         Agent state & stats              ║
║  POST   /api/agent/start    Start posting                    ║
║  POST   /api/agent/fetch    Fetch from AliExpress            ║
║  POST   /api/agent/pause    Pause agent                      ║
║  POST   /api/agent/resume   Resume agent                     ║
║  POST   /api/agent/stop     Stop agent                       ║
║  POST   /api/agent/reset    Reset queues                     ║
║  PUT    /api/config          Update config                   ║
║  GET    /api/products        List products                   ║
║  GET    /api/categories      List categories                 ║
║  GET    /api/logs            View logs                        ║
╚══════════════════════════════════════════════════════════════╝
    `);
  });
}

startServer().catch(err => {
  console.error('Critical failure during server startup:', err);
  process.exit(1);
});
