// scripts/graph/build-all.ts

import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const workflows = [
  'dailyPipeline',
  'scrapeChannels',
  'backfill',
  'trackPrices',
  'buildFeatures',
  'refreshTickers',
];

console.log('Building all workflow graphs...\n');

for (const workflow of workflows) {
  console.log(`Building ${workflow}...`);
  try {
    execSync(`npx tsx --tsconfig scripts/graph/tsconfig.json scripts/graph/workflows/${workflow}.ts`, {
      stdio: 'inherit',
      cwd: process.cwd(),
    });
  } catch (error) {
    console.error(`Failed to build ${workflow}`);
  }
  console.log('');
}

// Generate index page
const outputDir = path.join(import.meta.dirname, 'output');
const files = fs.readdirSync(outputDir).filter(f => f.endsWith('.html') && f !== 'index.html');

const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Alpha Workflow Graphs</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      max-width: 800px;
      margin: 50px auto;
      padding: 20px;
      background: #f5f5f5;
    }
    h1 { color: #333; border-bottom: 2px solid #007acc; padding-bottom: 10px; }
    .workflow-list { list-style: none; padding: 0; }
    .workflow-list li {
      background: white;
      margin: 10px 0;
      padding: 15px 20px;
      border-radius: 8px;
      box-shadow: 0 2px 4px rgba(0,0,0,0.1);
    }
    .workflow-list a {
      color: #007acc;
      text-decoration: none;
      font-size: 18px;
      font-weight: 500;
    }
    .workflow-list a:hover { text-decoration: underline; }
    .description { color: #666; font-size: 14px; margin-top: 5px; }
    .generated { color: #999; font-size: 12px; margin-top: 20px; }
  </style>
</head>
<body>
  <h1>Alpha Workflow Graphs</h1>
  <p>Interactive workflow visualizations generated with <a href="https://github.com/mavdi/temporalio-graphs">temporalio-graphs</a></p>

  <ul class="workflow-list">
    ${files.map(f => {
      const name = f.replace('.html', '').replace(/-/g, ' ');
      const descriptions: Record<string, string> = {
        'daily pipeline': 'Master orchestrator for daily processing (price sync, validation, aggregations, features)',
        'scrape channels': 'Channel scraping hierarchy with video extraction',
        'backfill': 'Historical data backfill with pricing and scoring',
        'track prices': 'Daily price tracking for active tickers',
        'build features': 'Channel feature calculation across time windows',
        'refresh tickers': 'Tiingo ticker list refresh',
        'refresh metadata': 'YouTube channel metadata refresh',
      };
      return `<li>
        <a href="${f}">${name.charAt(0).toUpperCase() + name.slice(1)}</a>
        <div class="description">${descriptions[name] || ''}</div>
      </li>`;
    }).join('\n    ')}
  </ul>

  <p class="generated">Generated: ${new Date().toISOString()}</p>
</body>
</html>`;

fs.writeFileSync(path.join(outputDir, 'index.html'), indexHtml);
console.log('\nAll graphs built! Open scripts/graph/output/index.html to explore.');
