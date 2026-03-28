const mongoose = require('mongoose');

const ProductSchema = new mongoose.Schema({
  externalId: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  slug: { type: String, required: true },
  description: { type: String },
  shortDescription: { type: String },
  price: { type: Number, required: true },
  compareAtPrice: { type: Number },
  currency: { type: String, default: 'USD' },
  category: { type: String, default: 'Uncategorized' },
  brand: { type: String, default: 'AliExpress' },
  sku: { type: String, unique: true },
  images: [{ type: String }],
  specifications: { type: Map, of: String },
  sourceUrl: { type: String },
  postedAt: { type: Date },
  status: { 
    type: String, 
    enum: ['pending', 'posted', 'failed'], 
    default: 'pending' 
  },
  lastError: { type: String },
}, { 
  timestamps: true 
});

// Indexes for faster filtering
ProductSchema.index({ category: 1 });
ProductSchema.index({ status: 1 });

module.exports = mongoose.model('Product', ProductSchema);
