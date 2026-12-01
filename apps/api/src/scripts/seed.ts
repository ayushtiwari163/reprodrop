import { loadConfig, loadEnvFile } from "../config";
import { createContext } from "../create-context";
import { seedDemoData } from "../seed";

loadEnvFile();

const { ctx, close } = createContext(loadConfig());
try {
  const result = await seedDemoData(ctx);
  console.info(
    result.created
      ? `Demo data created. Sign in as ${result.email} / ${result.password}`
      : `Demo user ${result.email} already exists; nothing to do.`,
  );
} catch (error) {
  console.error("Seeding failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await close();
}
