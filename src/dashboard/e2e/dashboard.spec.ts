import { test, expect } from '@playwright/test';

test.describe('Workflow Dashboard', () => {
  test('loads and displays workflow graph', async ({ page }) => {
    await page.goto('/');

    // Wait for React Flow to render
    await expect(page.locator('.react-flow')).toBeVisible();

    // Should have controls
    await expect(page.locator('.react-flow__controls')).toBeVisible();
  });

  test('shows loading state initially', async ({ page }) => {
    // Intercept API to delay response
    await page.route('/api/workflows/summary', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          workflows: [],
          edges: [],
          timestamp: new Date().toISOString(),
        }),
      });
    });

    await page.goto('/');
    await expect(page.getByText('Loading...')).toBeVisible();
  });

  test('displays workflow nodes from API', async ({ page }) => {
    // Mock API response
    await page.route('/api/workflows/summary', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          workflows: [
            { workflowType: 'scrapeChannels', running: 1, completed: 5, failed: 0, avgDurationMs: null },
            { workflowType: 'extractVideo', running: 3, completed: 20, failed: 2, avgDurationMs: null },
          ],
          edges: [
            { source: 'scrapeChannels', target: 'extractVideo' },
          ],
          timestamp: new Date().toISOString(),
        }),
      });
    });

    await page.goto('/');

    // Wait for nodes to appear
    await expect(page.locator('[data-testid="workflow-node-scrapeChannels"]')).toBeVisible();
    await expect(page.locator('[data-testid="workflow-node-extractVideo"]')).toBeVisible();

    // Check running counts
    await expect(page.locator('[data-testid="workflow-node-scrapeChannels"]')).toContainText('1 running');
    await expect(page.locator('[data-testid="workflow-node-extractVideo"]')).toContainText('3 running');
  });

  test('shows error state on API failure', async ({ page }) => {
    await page.route('/api/workflows/summary', async (route) => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Server error' }),
      });
    });

    await page.goto('/');

    await expect(page.getByText(/Error:/)).toBeVisible();
  });

  test('updates nodes when API returns new data', async ({ page }) => {
    let callCount = 0;

    await page.route('/api/workflows/summary', async (route) => {
      callCount++;
      const running = callCount === 1 ? 1 : 5;

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          workflows: [
            { workflowType: 'extractVideo', running, completed: 10, failed: 0, avgDurationMs: null },
          ],
          edges: [],
          timestamp: new Date().toISOString(),
        }),
      });
    });

    await page.goto('/');

    // First load shows 1 running
    await expect(page.locator('[data-testid="workflow-node-extractVideo"]')).toContainText('1 running');

    // Wait for poll (3 seconds) and check update
    await page.waitForTimeout(4000);
    await expect(page.locator('[data-testid="workflow-node-extractVideo"]')).toContainText('5 running');
  });
});
