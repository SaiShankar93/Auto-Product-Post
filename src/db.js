const mongoose = require('mongoose');

/**
 * Connects to MongoDB.
 * @param {string} uri MongoDB connection string
 */
async function connectDB(uri) {
  try {
    const conn = await mongoose.connect(uri || process.env.MONGODB_URI);
    console.log(`\n🚀 MongoDB Connected: ${conn.connection.host}`);
    return conn;
  } catch (err) {
    console.error(`\n❌ MongoDB Connection Error: ${err.message}`);
    process.exit(1);
  }
}

module.exports = { connectDB };
