import { createApp } from './server.js';
import { TemporalService } from './services/temporal.js';

const port = process.env.DASHBOARD_API_PORT || 3001;
const temporalService = new TemporalService();

const app = createApp(temporalService);

app.listen(port, () => {
  console.log(`Dashboard API running on http://localhost:${port}`);
});
