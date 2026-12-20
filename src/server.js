import app from './app.js';
import cfg from './config.js';
import db from './db.js';

if (!cfg.adminKey) {
  console.warn('NOTE: ADMIN_KEY is not set in environment; first-run admin setup is active at /admin.');
}

db.init()
  .then(() => {
    app.listen(cfg.port, '0.0.0.0', () => {
      console.log(`Payment verifier running on http://localhost:${cfg.port} (storage: ${db.mode})`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize database:', err);
    process.exit(1);
  });
