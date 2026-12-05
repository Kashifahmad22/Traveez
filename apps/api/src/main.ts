import { createApp } from "./create-app";
import { loadEnv } from "./config/env";

async function bootstrap(): Promise<void> {
  const env = loadEnv(process.env);
  const app = await createApp({ env });
  await app.listen(env.API_PORT);
}

bootstrap().catch((error: unknown) => {
  // Print only the message (env problems list key names, never values).
  console.error(error instanceof Error ? error.message : "API failed to start");
  process.exitCode = 1;
});
