import express, { type Express } from 'express';
import cors from 'cors';
import { createWorkflowsRouter } from './routes/workflows.js';
import type { TemporalService } from './services/temporal.js';

export function createApp(temporalService: TemporalService): Express {
  const app = express();

  app.use(cors());
  app.use(express.json());

  app.use('/api/workflows', createWorkflowsRouter(temporalService));

  return app;
}
