import { defineConfig } from "@playwright/test";

/** 本地多 worktree 并行时用 PW_DEV_PORT 指定独立端口，避免复用别的检出。 */
const DEV_PORT = process.env.PW_DEV_PORT ?? "1420";

export default defineConfig({
  testDir: "./e2e/tauri",
  timeout: 30000,
  retries: 1,
  use: {
    baseURL: `http://localhost:${DEV_PORT}`,
    headless: true,
    viewport: { width: 1200, height: 800 },
  },
  projects: [
    {
      name: "tauri-mocked",
      use: {
        // Inject mock BEFORE any app code runs
        launchOptions: {
          args: [],
        },
      },
    },
  ],
  webServer: {
    command: `VITE_DEV_PORT=${DEV_PORT} npm run dev`,
    url: `http://localhost:${DEV_PORT}`,
    reuseExistingServer: true,
    timeout: 15000,
  },
});
