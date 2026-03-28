const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const { v4: uuidv4 } = require('uuid');
const axios = require('axios');
const fs = require('fs');

puppeteer.use(StealthPlugin());

function findChromeExecutable() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;

  const candidates =
    process.platform === 'win32'
      ? [
          process.env.PROGRAMFILES + '\\Google\\Chrome\\Application\\chrome.exe',
          process.env['PROGRAMFILES(X86)'] + '\\Google\\Chrome\\Application\\chrome.exe',
          process.env.LOCALAPPDATA + '\\Google\\Chrome\\Application\\chrome.exe',
        ]
      : process.platform === 'darwin'
        ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
        : ['/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium'];

  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return undefined; // let Puppeteer use its bundled Chromium
}

let cachedProxies = [];

async function getFreeProxies() {
  if (cachedProxies.length > 0) return cachedProxies;
  try {
    console.log('Fetching fresh free proxy list...');
    const response = await axios.get('https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&timeout=10000&country=all&ssl=all&anonymity=all');
    cachedProxies = response.data.split('\r\n').filter(p => p.trim() !== '');
    console.log(`Fetched ${cachedProxies.length} potential free proxies.`);
    return cachedProxies;
  } catch (error) {
    console.error('Failed to fetch free proxies:', error.message);
    return [];
  }
}

async function getRandomProxy() {
  const proxies = await getFreeProxies();
  if (proxies.length === 0) return null;
  const randomIndex = Math.floor(Math.random() * proxies.length);
  return proxies[randomIndex];
}

async function scrapeAliExpress(url, maxItems = 20, retryCount = 0) {
  const MAX_RETRIES = 3;
  let browser;
  try {
    let proxyArg = null;
    let currentProxy = null;

    if (process.env.PROXY_SERVER) {
      proxyArg = `--proxy-server=${process.env.PROXY_SERVER}`;
      console.log(`Routing connection through .env proxy: ${process.env.PROXY_SERVER}`);
    } else {
      currentProxy = await getRandomProxy();
      if (currentProxy) {
        proxyArg = `--proxy-server=http://${currentProxy}`;
        console.log(`Using random FREE proxy: ${currentProxy} (Attempt ${retryCount + 1})`);
      } else {
        console.log("No proxies available. Relying on the host machine's network...");
      }
    }

    const puppeteerArgs = [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
      '--start-maximized'
    ];
    
    if (proxyArg) puppeteerArgs.push(proxyArg);

    const isHeadless = process.env.HEADLESS_MODE === 'true';

    const chromePath = findChromeExecutable();
    const launchOptions = {
      headless: isHeadless,
      args: puppeteerArgs
    };
    if (chromePath) launchOptions.executablePath = chromePath;

    browser = await puppeteer.launch(launchOptions);

    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });

    console.log(`Navigating to AliExpress: ${url}`);
    
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(e => console.log('Navigation timeout, proceeding anyway...'));
    
    // Give user time to do slider if needed
    console.log('Waiting for products to load (or for manual slider CAPTCHA solving)...');
    try {
      await page.waitForFunction(() => {
        // Look for typical product image wrappers or price blocks on Ali
        return document.querySelectorAll('img[src*="alicdn"]').length > 5;
      }, { timeout: 45000, polling: 1000 });
    } catch(e) {
      console.log('Timeout waiting for specific images. Attempting to scrape anyway!');
    }

    console.log('Scrolling AliExpress page to load products...');
    
    const allExtractedProducts = [];
    let previousHeight = 0;
    
    for (let attempts = 0; attempts < 6; attempts++) {
      const pageProducts = await page.evaluate(() => {
        const results = [];
        // AliExpress generic search item selector
        const links = Array.from(document.querySelectorAll('a'));
        
        links.forEach(link => {
          const href = link.href || '';
          if (!href.includes('item/')) return; // Ensure it's a product page link

          const img = link.querySelector('img');
          const text = link.innerText || '';
          
          if (img && text.length > 5) {
            const priceMatch = text.match(/[0-9]+[.,][0-9]{2}/);
            const price = priceMatch ? parseFloat(priceMatch[0].replace(',', '.')) : 0.0;
            
            let titleLines = text.split('\n');
            let title = titleLines.find(t => t.length > 20 && !t.includes('$')) || 'Unknown AliExpress Product';
            
            const goodsMatch = href.match(/item\/([0-9]+)\.html/);
            
            if (price > 0 && title !== 'Unknown AliExpress Product') {
              results.push({
                title: title.substring(0, 150).trim(),
                price: price,
                url: href,
                imageUrl: img.src || img.dataset.src || '',
                goodsId: goodsMatch ? `ALI-${goodsMatch[1]}` : null
              });
            }
          }
        });
        return results;
      });
      
      // Deduplicate
      for (const p of pageProducts) {
        if (!allExtractedProducts.find(x => x.url === p.url || (p.goodsId && x.goodsId === p.goodsId))) {
          allExtractedProducts.push(p);
        }
      }
      
      console.log(`Extracted so far: ${allExtractedProducts.length}`);
      if (allExtractedProducts.length >= maxItems) break;
      
      previousHeight = await page.evaluate('document.body.scrollHeight');
      await page.evaluate('window.scrollTo(0, document.body.scrollHeight - 500)');
      await new Promise(r => setTimeout(r, 2000));
      
      const newHeight = await page.evaluate('document.body.scrollHeight');
      if (newHeight === previousHeight && attempts > 1) break; // Reached bottom
    }

    allExtractedProducts.forEach(p => {
      if (!p.goodsId) p.goodsId = `ALI-${uuidv4().substring(0,8)}`;
    });

    const finalProducts = allExtractedProducts.slice(0, maxItems);
    console.log(`Successfully scraped ${finalProducts.length} unique products from AliExpress.`);
    return finalProducts;
    
  } catch (error) {
    console.error(`Scraping attempt ${retryCount + 1} failed:`, error.message);
    
    if (browser) await browser.close();

    // If it's a proxy issue and we have retries left, try a different proxy
    if (retryCount < MAX_RETRIES && !process.env.PROXY_SERVER) {
      console.log(`Retrying with a different proxy in 5 seconds...`);
      // Remove the failed proxy from cache
      if (cachedProxies.length > 0) {
        // We don't know exactly which one failed easily here without more plumbing, 
        // but fetching fresh ones or just picking another is fine for 'free' approach.
      }
      await new Promise(r => setTimeout(r, 5000));
      return scrapeAliExpress(url, maxItems, retryCount + 1);
    }
    
    throw error;
  } finally {
    if (browser) await browser.close();
  }
}

module.exports = { scrapeAliExpress };
