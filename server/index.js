import http from 'node:http';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { createApp } from './app.js';

const config = loadConfig();
const db = openDb(config.dataDir);
const server = http.createServer(createApp({ db, config }));

server.listen(config.port, config.host, () => {
  console.log(`AnxietyCoach ${config.buildId} listening on ${config.host}:${config.port}, data in ${config.dataDir}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
