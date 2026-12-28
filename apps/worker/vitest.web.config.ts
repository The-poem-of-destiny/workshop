import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { environment: "node", include: ["test/web-*.spec.{ts,tsx}"] },
});
