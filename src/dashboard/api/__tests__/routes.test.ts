import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server.js';
import { TemporalService } from '../services/temporal.js';

describe('GET /api/workflows/summary', () => {
  it('returns workflow summary with correct shape', async () => {
    const mockService = new TemporalService();
    mockService.setMockExecutions([
      { workflowType: 'extractVideo', status: { name: 'RUNNING' }, startTime: new Date() },
      { workflowType: 'scrapeChannel', status: { name: 'COMPLETED' }, closeTime: new Date() },
    ]);

    const app = createApp(mockService);
    const response = await request(app).get('/api/workflows/summary');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      workflows: expect.arrayContaining([
        expect.objectContaining({
          workflowType: expect.any(String),
          running: expect.any(Number),
          completed: expect.any(Number),
          failed: expect.any(Number),
        }),
      ]),
      edges: expect.arrayContaining([
        expect.objectContaining({
          source: expect.any(String),
          target: expect.any(String),
        }),
      ]),
      timestamp: expect.any(String),
    });
  });

  it('returns 500 on service error', async () => {
    const mockService = new TemporalService();
    vi.spyOn(mockService, 'getWorkflowSummaries').mockRejectedValue(new Error('Connection failed'));

    const app = createApp(mockService);
    const response = await request(app).get('/api/workflows/summary');

    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({
      error: expect.any(String),
    });
  });
});
