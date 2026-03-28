const { v4: uuidv4 } = require('uuid');

/**
 * Normalizes raw AliExpress product data into a standardized format.
 * @param {Array} rawData 
 * @param {string} categoryName 
 * @returns {Array} List of normalized products
 */
function normalizeAliExpressData(rawData, categoryName = 'Uncategorized') {
  return rawData.map(item => {
    return {
      id: uuidv4(),
      externalId: item.goodsId || `TEMU-${uuidv4().substring(0,8)}`, // Fallback (kept 'TEMU' prefix as in original messed up code)
      name: item.title || 'Unknown Product',
      slug: (item.title || 'product').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
      description: item.title || '',
      shortDescription: item.title || '',
      price: parseFloat(item.price || 0),
      compareAtPrice: parseFloat(item.price ? item.price * 1.5 : 0), // Rough estimate for now
      currency: 'USD',
      category: categoryName,
      brand: 'AliExpress',
      sku: `SKU-${uuidv4().substring(0,8)}`,
      images: item.imageUrl ? [item.imageUrl] : [],
      specifications: {},
      sourceUrl: item.url || ''
    };
  });
}

module.exports = {
  normalizeAliExpressData
};
