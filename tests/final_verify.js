const axios = require('axios');
const { exec } = require('child_process');
const fs = require('fs');
const path = require('path');

async function runTest() {
  console.log("Starting Agent Server...");
  const server = exec('node src/server.js');
  
  // Wait for server to boot
  await new Promise(r => setTimeout(r, 5000));
  
  try {
    console.log("Triggering fetch for 'USB'...");
    const fetchRes = await axios.post('http://localhost:4000/api/agent/fetch', {
      queries: ["USB"],
      maxItems: 1
    });
    console.log("Fetch triggered:", fetchRes.data.message);

    console.log("Polling for product arrival (timeout 2 min)...");
    let success = false;
    for (let i = 0; i < 24; i++) {
      const status = await axios.get('http://localhost:4000/api/status');
      const count = status.data.stats.totalProducts;
      console.log(`Current products: ${count}`);
      if (count > 0) {
        success = true;
        break;
      }
      await new Promise(r => setTimeout(r, 5000));
    }

    if (!success) throw new Error("Scraper failed to find products in time.");

    console.log("Starting Agent posting...");
    await axios.post('http://localhost:4000/api/agent/start');
    
    console.log("Waiting for post notification...");
    await new Promise(r => setTimeout(r, 10000));
    
    const finalStatus = await axios.get('http://localhost:4000/api/status');
    console.log("Final Report:");
    console.log(`- Total: ${finalStatus.data.stats.totalProducts}`);
    console.log(`- Posted: ${finalStatus.data.stats.posted}`);
    
    if (finalStatus.data.stats.posted > 0) {
      console.log("\n✅ TEST PASSED: Scrape and Mock-Post successful!");
    } else {
      console.log("\n❌ TEST FAILED: Product loaded but not posted.");
    }

  } catch (err) {
    console.error("\n❌ TEST ERROR:", err.message);
  } finally {
    console.log("Stopping Server...");
    server.kill();
    process.exit(0);
  }
}

runTest();
