const axios = require('axios');

class DjangoClient {
  constructor(config = {}) {
    this.baseUrl = config.apiUrl || process.env.DJANGO_API_URL || 'http://localhost:8000/api/products/';
    this.apiKey = config.apiKey || process.env.DJANGO_API_KEY || '';
    this.maxRetries = config.maxRetries || 3;
    this.retryDelay = config.retryDelay || 1000;

    this.client = axios.create({
      baseURL: this.baseUrl,
      timeout: 15000,
      headers: {
        'Content-Type': 'application/json',
        ...(this.apiKey ? { 'Authorization': `Api-Key ${this.apiKey}` } : {})
      }
    });
  }

  updateConfig(config) {
    if (config.apiUrl) {
      this.baseUrl = config.apiUrl;
      this.client.defaults.baseURL = config.apiUrl;
    }
    if (config.apiKey) {
      this.apiKey = config.apiKey;
      this.client.defaults.headers['Authorization'] = `Api-Key ${config.apiKey}`;
    }
    if (config.maxRetries) this.maxRetries = config.maxRetries;
  }

  async postProduct(product) {
    const payload = this._transformProduct(product);
    
    let lastError = null;
    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      try {
        const response = await this.client.post('', payload);
        return {
          success: true,
          data: response.data,
          statusCode: response.status,
          attempt: attempt
        };
      } catch (error) {
        lastError = error;
        // If it's a 4xx error (except 429), don't retry as it's likely a validation issue
        if (error.response && error.response.status >= 400 && error.response.status < 500 && error.response.status !== 429) {
          return {
            success: false,
            error: error.response.data.message || error.response.data.detail || error.message,
            statusCode: error.response.status,
            attempt: attempt
          };
        }
        
        if (attempt < this.maxRetries) {
          const delay = this.retryDelay * Math.pow(2, attempt - 1);
          await new Promise(resolve => setTimeout(resolve, delay));
        }
      }
    }

    return {
      success: false,
      error: lastError.message,
      statusCode: lastError.response ? lastError.response.status : 0,
      attempt: this.maxRetries
    };
  }

  async postBatch(products) {
    const results = [];
    for (const product of products) {
      const result = await this.postProduct(product);
      results.push({ product, result });
      // Small delay between requests to avoid overwhelming the server
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    return results;
  }

  async checkConnection() {
    try {
      const response = await this.client.get('', { timeout: 5000 });
      return { connected: true, status: response.status };
    } catch (error) {
      return {
        connected: false,
        error: error.code === 'ECONNREFUSED'
          ? 'Django server is not running'
          : error.message
      };
    }
  }

  _transformProduct(product) {
    return {
      external_id: product.externalId,
      name: product.name,
      slug: product.slug,
      description: product.description,
      short_description: product.shortDescription,
      price: String(product.price),
      compare_at_price: String(product.compareAtPrice),
      currency: product.currency,
      category: product.category,
      subcategory: product.subcategory,
      brand: product.brand,
      sku: product.sku,
      images: product.images,
      specifications: product.specifications,
      rating: product.rating,
      review_count: product.reviewCount,
      stock: product.stock,
      tags: product.tags,
      color: product.color,
      weight: product.weight,
      source_url: product.sourceUrl
    };
  }
}

module.exports = DjangoClient;
