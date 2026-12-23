import { defineConfig } from "@playwright/test";

// 缺省必须与 playwright.config.ts 一致：否则 reuseExistingServer 会复用另一套
// suite 留下的 dev server，测试跑在别的检出上。
const DEV_PORT = process.env.PW_DEV_PORT ?? "1424";

export default defineConfig({
  // tauri 套件在 e2e/tauri；根目录自带 tauri-mock 注入的用例也归本配置收集
  // （rail-two-state #2762 / pane-toggles #2763 / command-palette #3094 验收命令）。
  testDir: "./e2e",
  testMatch: [
    "**/tauri/**/*.spec.ts",
    "**/rail-two-state.spec.ts",
    "**/pane-toggles.spec.ts",
    "**/command-palette.spec.ts",
    "**/agent-skill-catalog.spec.ts",
    "**/selection-capsule-contribution.spec.ts",
    "**/plugin-settings-center.spec.ts",
    "**/plugin-invocation-four-states.spec.ts",
  ],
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
