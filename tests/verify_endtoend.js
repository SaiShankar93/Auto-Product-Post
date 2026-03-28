const axios = require('axios');
const { exec } = require('child_process');

async function run() {
  console.log("Starting server...");
  const server = exec('node src/server.js');
  
  await new Promise(r => setTimeout(r, 5000));
  
  try {
    console.log("Triggering fetch...");
    await axios.post('http://localhost:4000/api/agent/fetch', {
      queries: ["USB"],
      maxItems: 1
    });
    
    console.log("Waiting for product to be added (polling)...");
    let productsFound = false;
    for (let i = 0; i < 20; i++) {
       const status = await axios.get('http://localhost:4000/api/status');
       console.log(`Status: ${status.data.stats.totalProducts} products loaded`);
       if (status.data.stats.totalProducts > 0) {
         productsFound = true;
         break;
       }
       await new Promise(r => setTimeout(r, 10000));
    }
    
    if (!productsFound) {
      console.error("Timeout: No products scraped.");
      server.kill();
      process.exit(1);
    }
    
    console.log("Starting agent...");
    await axios.post('http://localhost:4000/api/agent/start');
    
    console.log("Waiting for post...");
    await new Promise(r => setTimeout(r, 10000));
    
    const finalStatus = await axios.get('http://localhost:4000/api/status');
    console.log(`Final Stats: Posted: ${finalStatus.data.stats.posted}, Pending: ${finalStatus.data.stats.pending}`);
    
    if (finalStatus.data.stats.posted > 0) {
      console.log("SUCCESS: Automated test passed!");
    } else {
      console.error("FAILURE: No products posted.");
    }
    
  } catch (e) {
    console.error("Error:", e.message);
  } finally {
    server.kill();
  }
}

run();
