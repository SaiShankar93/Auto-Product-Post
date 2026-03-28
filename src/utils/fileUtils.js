const fs = require('fs');
const path = require('path');

/**
 * Loads products from a JSON file.
 * @param {string} filename 
 * @returns {Array} List of products
 */
function loadProducts(filename = 'products.json') {
  try {
    const dataPath = path.join(__dirname, '..', '..', 'data', filename);
    if (fs.existsSync(dataPath)) {
      const raw = fs.readFileSync(dataPath, 'utf-8');
      const dataset = JSON.parse(raw);
      return dataset.products || [];
    }
    return [];
  } catch (err) {
    console.error(`Failed to load products from ${filename}: ${err.message}`);
    return [];
  }
}

/**
 * Saves products to a CSV file.
 * @param {Array} products 
 * @param {string} filename 
 */
function saveToCSV(products, filename = 'scraped_products.csv') {
  if (!products || products.length === 0) return;
  
  const outputPath = path.join(__dirname, '..', '..', 'data', filename);
  const headers = ['id', 'externalId', 'name', 'price', 'compareAtPrice', 'currency', 'category', 'brand', 'sku', 'sourceUrl', 'imageUrl'];
  let csv = headers.join(',') + '\n';

  products.forEach(p => {
    const row = headers.map(header => {
      let val = p[header];
      if (header === 'imageUrl' && p.images && p.images.length > 0) val = p.images[0];
      val = val !== undefined && val !== null ? String(val) : '';
      
      // Escape quotes
      val = val.replace(/"/g, '""');
      // Wrap in quotes if it contains commas or newlines
      if (val.search(/("|,|\n)/g) >= 0) val = `"${val}"`;
      return val;
    });
    csv += row.join(',') + '\n';
  });

  try {
    if (!fs.existsSync(path.dirname(outputPath))) fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, csv, 'utf8');
  } catch(err) {
    console.error(`Failed to write CSV to ${filename}: ${err.message}`);
  }
}

/**
 * Saves products to a JSON file.
 * @param {Array} products 
 * @param {string} filename 
 */
function saveToJSON(products, filename = 'products.json') {
  const outputPath = path.join(__dirname, '..', '..', 'data', filename);
  try {
    if (!fs.existsSync(path.dirname(outputPath))) fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify({ products: products || [] }, null, 2), 'utf8');
  } catch(err) {
    console.error(`Failed to write JSON to ${filename}: ${err.message}`);
  }
}

module.exports = {
  loadProducts,
  saveToCSV,
  saveToJSON
};
