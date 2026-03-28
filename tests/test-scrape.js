require('dotenv').config();
const Agent = require('../src/agent');

async function run() {
  console.log(`Starting AliExpress scrape test...\\n`);
  const agent = new Agent();
  
  agent.on('log', (entry) => {
    console.log(`[${entry.level}] ${entry.message}`);
  });

  try {
    // Scrape AliExpress for "wireless keyboard"
    const result = await agent.fetchFromAliExpress(['wireless keyboard'], 10);
    console.log('\\n✅ Scrape Finished Successfully!');
    console.log(result);
    
    if (agent.pendingQueue.length > 0) {
      console.log('\\n🛍️ Sample Product Extracted:');
      console.log(JSON.stringify(agent.pendingQueue[agent.pendingQueue.length - 1], null, 2));
    }
  } catch (error) {
    console.error('❌ Failed to scrape:', error.message);
  }
}

run();
