const { v4: uuidv4 } = require('uuid');
const EventEmitter = require('events');
const DjangoClient = require('./djangoClient');
const { scrapeAliExpress } = require('./scraper');
const ALI_CATEGORIES = require('./categories');
const { saveToCSV } = require('./utils/fileUtils');
const { normalizeAliExpressData } = require('./utils/normalizer');
const Product = require('./models/Product');
const logger = require('./utils/logger');

class Agent extends EventEmitter {
  constructor(config = {}) {
    super();
    
    this.state = 'idle'; // idle | running | paused | error
    this.config = {
      batchSize: parseInt(config.batchSize || process.env.BATCH_SIZE || '5'),
      postIntervalSeconds: parseInt(config.postIntervalSeconds || process.env.POST_INTERVAL_SECONDS || '30'),
      djangoApiUrl: config.djangoApiUrl || process.env.DJANGO_API_URL || 'http://localhost:8000/api/products/',
      djangoApiKey: config.djangoApiKey || process.env.DJANGO_API_KEY || '',
    };

    this.djangoClient = new DjangoClient({
      apiUrl: this.config.djangoApiUrl,
      apiKey: this.config.djangoApiKey
    });

    // Stats
    this.stats = {
      totalProducts: 0,
      posted: 0,
      failed: 0,
      pending: 0,
      startedAt: null,
      lastPostAt: null,
      totalBatches: 0,
      currentBatch: 0,
      avgPostTime: 0,
      postTimes: []
    };

    // Timer
    this._timer = null;

    // Initial stats sync
    this._syncStats();
  }

  async _syncStats() {
    try {
      const [total, pending, posted, failed] = await Promise.all([
        Product.countDocuments(),
        Product.countDocuments({ status: 'pending' }),
        Product.countDocuments({ status: 'posted' }),
        Product.countDocuments({ status: 'failed' })
      ]);

      this.stats.totalProducts = total;
      this.stats.pending = pending;
      this.stats.posted = posted;
      this.stats.failed = failed;
      
      logger.info(`Stats synced: ${total} total products in MongoDB (${pending} pending)`);
    } catch (err) {
      logger.error('Failed to sync stats from MongoDB:', err);
    }
  }

  async getStatus() {
    await this._syncStats();
    return {
      state: this.state,
      config: this.config,
      stats: {
        ...this.stats,
        successRate: (this.stats.posted + this.stats.failed) > 0
          ? ((this.stats.posted / (this.stats.posted + this.stats.failed)) * 100).toFixed(1)
          : '0.0',
        avgPostTime: this.stats.postTimes.length > 0
          ? (this.stats.postTimes.reduce((a, b) => a + b, 0) / this.stats.postTimes.length).toFixed(0)
          : 0
      }
    };
  }

  async start() {
    if (this.state === 'running') {
      logger.warn('Agent is already running');
      return;
    }

    await this._syncStats();
    if (this.stats.pending === 0) {
      logger.warn('No pending products in MongoDB. Fetch fresh products first.');
      return;
    }

    this.state = 'running';
    this.stats.startedAt = new Date().toISOString();
    logger.info(`Agent started. ${this.stats.pending} products in queue. Posting every ${this.config.postIntervalSeconds}s in batches of ${this.config.batchSize}`);
    this.emit('stateChange', { state: this.state });

    // Post first batch immediately
    await this._postBatch();

    // Schedule subsequent batches
    this._timer = setInterval(async () => {
      if (this.state === 'running') {
        await this._postBatch();
      }
    }, this.config.postIntervalSeconds * 1000);
  }

  pause() {
    if (this.state !== 'running') return;
    this.state = 'paused';
    logger.info('Agent paused');
    this.emit('stateChange', { state: this.state });
  }

  resume() {
    if (this.state !== 'paused') return;
    this.state = 'running';
    logger.info('Agent resumed');
    this.emit('stateChange', { state: this.state });
  }

  stop() {
    if (this.state === 'idle') return;
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    this.state = 'idle';
    logger.info('Agent stopped');
    this.emit('stateChange', { state: this.state });
  }

  async reset() {
    this.stop();
    await Product.updateMany({}, { status: 'pending', lastError: null, postedAt: null });
    await this._syncStats();
    logger.info('Agent reset. All product statuses set back to pending.');
    this.emit('stateChange', { state: this.state });
  }

  updateConfig(newConfig) {
    if (newConfig.batchSize) this.config.batchSize = parseInt(newConfig.batchSize);
    if (newConfig.postIntervalSeconds) {
      this.config.postIntervalSeconds = parseInt(newConfig.postIntervalSeconds);
      if (this._timer) {
        clearInterval(this._timer);
        this._timer = setInterval(async () => {
          if (this.state === 'running') await this._postBatch();
        }, this.config.postIntervalSeconds * 1000);
      }
    }
    if (newConfig.djangoApiUrl || newConfig.djangoApiKey) {
      this.config.djangoApiUrl = newConfig.djangoApiUrl || this.config.djangoApiUrl;
      this.config.djangoApiKey = newConfig.djangoApiKey || this.config.djangoApiKey;
      this.djangoClient.updateConfig({
        apiUrl: this.config.djangoApiUrl,
        apiKey: this.config.djangoApiKey
      });
    }
    logger.info('Configuration updated', { data: this.config });
    this.emit('configUpdate', this.config);
  }

  async fetchFromAliExpress(searchQueries, maxItems = 20) {
    logger.info(`Starting AliExpress fetch for queries: ${searchQueries.join(', ')}`);
    this.emit('fetchStart', { queries: searchQueries, maxItems });

    try {
      let totalAdded = 0;
      
      for (const query of searchQueries) {
        const url = query.startsWith('http') ? query : `https://www.aliexpress.com/wholesale?SearchText=${encodeURIComponent(query)}`;
        
        logger.info(`Scraping URL: ${url}`);
        const rawProducts = await scrapeAliExpress(url, maxItems);
        
        let categoryName = 'Uncategorized';
        if (query.includes('category/')) {
          const match = query.match(/category\/\d+\/([a-z0-9-]+)\.html/);
          if (match) categoryName = match[1].split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
        } else if (!query.startsWith('http')) {
          categoryName = query.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
        }
        
        const normalizedProducts = normalizeAliExpressData(rawProducts, categoryName);
        
        for (const productData of normalizedProducts) {
          try {
            const result = await Product.findOneAndUpdate(
              { externalId: productData.externalId },
              { $set: productData },
              { upsert: true, new: true, rawResult: true }
            );
            if (!result.lastErrorObject.updatedExisting) {
              totalAdded++;
            }
          } catch (err) {
            logger.error(`Failed to save product ${productData.externalId}:`, err);
          }
        }
      }
      
      await this._syncStats();
      logger.info(`Fetch complete. Added ${totalAdded} new products to MongoDB.`);
      
      this.emit('fetchComplete', { count: totalAdded, total: this.stats.totalProducts });
      return { success: true, count: totalAdded };
    } catch (err) {
      logger.error('Failed to fetch from AliExpress:', err);
      this.emit('fetchError', { error: err.message });
      throw err;
    }
  }

  async autoFetchAllCategories(maxItemsPerSub = 10) {
    logger.info(`Starting auto-fetch across ${ALI_CATEGORIES.length} top-level categories.`);
    let totalAdded = 0;
    
    for (const cat of ALI_CATEGORIES) {
      for (const sub of cat.subcategories) {
        try {
          logger.info(`Auto-fetching subcategory: ${sub}`);
          const url = `https://www.aliexpress.com/wholesale?SearchText=${encodeURIComponent(sub)}`;
          const rawProducts = await scrapeAliExpress(url, maxItemsPerSub);
          
          const normalizedProducts = normalizeAliExpressData(rawProducts, cat.category);
          
          let addedCount = 0;
          for (const productData of normalizedProducts) {
            const result = await Product.findOneAndUpdate(
              { externalId: productData.externalId },
              { $set: productData },
              { upsert: true, rawResult: true }
            );
            if (!result.lastErrorObject.updatedExisting) {
              totalAdded++;
              addedCount++;
            }
          }
          
          logger.info(`Fetched ${addedCount} new products for ${sub}`);
          await new Promise(r => setTimeout(r, 3000));
        } catch(err) {
          logger.error(`Failed to auto-fetch subcategory ${sub}:`, err);
        }
      }
    }
    
    await this._syncStats();
    logger.info(`Completed auto-fetch. Added ${totalAdded} new products to MongoDB.`);
    return { success: true, totalAdded };
  }

  async _postBatch() {
    const batch = await Product.find({ status: 'pending' }).limit(this.config.batchSize);

    if (batch.length === 0) {
      logger.info('No more pending products in MongoDB. Stopping agent.');
      this.stop();
      return;
    }

    this.stats.totalBatches++;
    logger.info(`Processing batch #${this.stats.totalBatches} (${batch.length} products)`);
    this.emit('batchStart', { batchNumber: this.stats.totalBatches, size: batch.length });

    for (const doc of batch) {
      if (this.state !== 'running') break;

      const product = doc.toObject();
      const startTime = Date.now();
      logger.info(`Posting product: ${product.name} (${product.sku})`);
      this.emit('productPosting', { product });

      try {
        const result = await this.djangoClient.postProduct(product);
        const elapsed = Date.now() - startTime;
        this.stats.postTimes.push(elapsed);

        if (result.success) {
          doc.status = 'posted';
          doc.postedAt = new Date();
          doc.lastError = null;
          await doc.save();

          logger.info(`✓ Posted: ${product.name} (${elapsed}ms)`);
          this.emit('productPosted', { product, result, elapsed });
        } else {
          doc.status = 'failed';
          doc.lastError = result.error;
          await doc.save();

          logger.error(`✗ Failed: ${product.name} — ${result.error}`);
          this.emit('productFailed', { product, result });
        }
      } catch (err) {
        doc.status = 'failed';
        doc.lastError = err.message;
        await doc.save();

        logger.error(`✗ Error posting ${product.name}:`, err);
        this.emit('productFailed', { product, result: { error: err.message } });
      }
    }

    await this._syncStats();
    this.emit('batchComplete', {
      batchNumber: this.stats.totalBatches,
      remaining: this.stats.pending
    });
  }

  async getProducts(filter = {}) {
    const query = {};
    if (filter.status && filter.status !== 'all') query.status = filter.status;
    if (filter.category && filter.category !== 'undefined') query.category = filter.category;
    if (filter.search && filter.search !== 'undefined') {
      query.$or = [
        { name: { $regex: filter.search, $options: 'i' } },
        { sku: { $regex: filter.search, $options: 'i' } },
        { brand: { $regex: filter.search, $options: 'i' } }
      ];
    }

    const page = parseInt(filter.page) || 1;
    const limit = parseInt(filter.limit) || 20;
    const skip = (page - 1) * limit;

    const [products, total] = await Promise.all([
      Product.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Product.countDocuments(query)
    ]);

    return {
      products: products.map(p => ({ ...p.toObject(), id: p._id })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit)
    };
  }

  async getCategories() {
    const categories = await Product.aggregate([
      { $group: { _id: "$category", count: { $sum: 1 } } },
      { $project: { name: "$_id", count: 1, _id: 0 } },
      { $sort: { name: 1 } }
    ]);
    return categories;
  }

  getLogs(filter = {}) {
    return []; 
  }
}

module.exports = Agent;
