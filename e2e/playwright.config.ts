import { defineConfig } from "@playwright/test";

const HOST = 8791;
const WEB = 5191;

export default defineConfig({
  testDir: ".",
  timeout: 120_000,
  expect: { timeout: 20_000 },
  use: {
    baseURL: `http://127.0.0.1:${WEB}`,
    viewport: { width: 1680, height: 960 },
  },
  webServer: [
    {
      command: `rm -f /tmp/tf-e2e-media.db /tmp/tf-e2e-media.db-wal /tmp/tf-e2e-media.db-shm && mkdir -p /tmp/tf-e2e-media-uploads && TF_BIND_HOST=127.0.0.1 TF_PORT=${HOST} TF_DB_PATH=/tmp/tf-e2e-media.db TF_UPLOAD_ROOT=/tmp/tf-e2e-media-uploads TF_SESSION_SECRET=e2e-media-secret TF_PREFIX_PRIME=0 pnpm --filter @tableforge/host exec tsx src/index.ts`,
      port: HOST,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `TF_API_PROXY=http://127.0.0.1:${HOST} pnpm --filter @tableforge/client exec vite --host 127.0.0.1 --port ${WEB} --strictPort`,
      port: WEB,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
