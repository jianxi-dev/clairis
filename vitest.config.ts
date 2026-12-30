import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Use import.meta.dirname so vitest works regardless of CWD
const projectRoot = import.meta.dirname;

export default defineConfig({
  plugins: [react()],
  test: {
    root: projectRoot,
    environment: "jsdom",
    globals: true,
    setupFiles: [`${projectRoot}/src/__tests__/setup.ts`],
    include: [`${projectRoot}/src/__tests__/**/*.test.{ts,tsx}`],
    coverage: {
      provider: "v8",
      // CI 只保留 text 报告器：lcov/html 生成在 ubuntu + node 24 上于覆盖率
      // 表输出后静默 exit 1（#3387，#3383 起 verify 持续红）；CI 无 lcov/html
      // 消费者。本地保留三报告器，待上游 vitest 修复后恢复。
      reporter: process.env.CI ? ["text"] : ["text", "lcov", "html"],
      reportsDirectory: `${projectRoot}/coverage`,
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/**/*.test.{ts,tsx}",
        "src/__tests__/**",
        "src/vite-env.d.ts",
        "src-tauri/**",
      ],
      thresholds: {
        lines: 30,
        functions: 20,
        branches: 20,
        statements: 30,
      },
    },
  },
});