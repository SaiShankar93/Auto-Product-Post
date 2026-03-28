const Agent = require('./agent/src/agent');
(async () => {
  console.log("Starting test...");
  const agent = new Agent();
  // Call with maxItems = 1 just to see if it processes at least two subcategories before we kill it
  agent.autoFetchAllCategories(1).then(() => {
    console.log("Done");
    process.exit(0);
  }).catch(e => {
    console.error(e);
    process.exit(1);
  });
})();
