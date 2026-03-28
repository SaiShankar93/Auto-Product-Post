# AI Product Agent — System Overview

This document outlines the current architecture and functionality of the AI Product Agent. The system is designed to autonomously scrape AliExpress, normalize product data, store it in MongoDB, and post it to a Django e-commerce backend.

## 🚀 Current Architecture

```
┌───────────────────────┐     ┌──────────────────────────┐     ┌──────────────────────────┐
│  AliExpress (Source)  │────▶│    AI Agent (Node.js)    │────▶│  Django E-commerce API   │
│  - Custom Scraper     │     │  - MongoDB Persistence   │     │  - Product Model / DB    │
│  - Proxy Support      │     │  - Winston Logging       │     │  - Image Handling        │
│  - Headless Browser   │     │  - PM2 Process Mgmt      │     │  - Auth / Validation     │
└───────────────────────┘     └──────────────────────────┘     └──────────────────────────┘
```

---

## 🛠 Tech Stack

- **Core**: Node.js, Express
- **Browser Automation**: Puppeteer (Headless)
- **Database**: MongoDB (Mongoose)
- **Logging**: Winston (Daily rotating files)
- **Scheduling**: node-cron
- **Process Management**: PM2
- **Integration**: Axios (with exponential backoff retries)

---

## 📑 Key Components

### 1. Scraper (`src/scraper.js`)
- Uses Puppeteer to navigate AliExpress.
- Handles proxy rotation and headless execution.
- Extracts rich product data: names, prices, images, SKUs, and specifications.

### 2. Database Layer (`src/db.js` & `src/models/Product.js`)
- Primary persistent storage is a MongoDB cluster.
- Ensures data integrity and prevents duplicate products via `externalId` (AliExpress Product ID).
- Tracks product status: `pending`, `posted`, or `failed`.

### 3. Agent Core (`src/agent.js`)
- Orchestrates the fetch-normalize-post cycle.
- Manage batches and intervals to respect API limits and prevent blocks.
- Uses `normalizer.js` to transform raw scraper output into a standard schema.

### 4. Logging System (`src/utils/logger.js`)
- Centralized Winston logger.
- Console output for real-time monitoring.
- Permanent file logs in `logs/` for error tracking and auditing.

### 5. Automation & Scheduling
- **Daily Cron**: Automatically triggers a full scrape and post cycle at 2:00 AM (configurable).
- **Auto-Start**: Triggers an initial cycle 5 seconds after the server boots.

---

## 🚦 Automation Controls

The agent provides a REST API and WebSocket events for monitoring:

- `GET /api/status`: Current agent state and MongoDB stats.
- `POST /api/agent/start`: Manual trigger to begin posting pending products.
- `POST /api/agent/fetch`: Manual trigger to fetch products from AliExpress.
- `PUT /api/config`: Update batch sizes, intervals, and API credentials on-the-fly.

---

## 📈 Monitoring with PM2

The agent is configured to run under PM2 for production reliability:

```bash
pm2 start ecosystem.config.js
pm2 logs ai-product-agent
pm2 status
```

---

## 🔗 Django Integration
For detailed instructions on how to integrate this agent into your Django e-commerce platform, see [Django Integration Guide](django-integration.md).
