import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: {
      // Tests create and delete rows, so they ALWAYS use the separate test
      // database. This overrides any DATABASE_URL from your shell or .env,
      // so a test can never touch dev or production data by accident.
      DATABASE_URL: "postgres://agentdesk:agentdesk@localhost:5432/agentdesk_test",
    },
  },
});