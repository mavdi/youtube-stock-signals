import { Router } from 'express';
import type { TemporalService } from '../services/temporal.js';
import type { SystemOverview } from '../types.js';

export function createWorkflowsRouter(temporalService: TemporalService): Router {
  const router = Router();

  router.get('/summary', async (_req, res) => {
    try {
      const workflows = await temporalService.getWorkflowSummaries();
      const edges = temporalService.getWorkflowEdges();

      const response: SystemOverview = {
        workflows,
        edges,
        timestamp: new Date().toISOString(),
      };

      res.json(response);
    } catch (error) {
      console.error('Error fetching workflow summary:', error);
      res.status(500).json({ error: 'Failed to fetch workflow summary' });
    }
  });

  return router;
}
