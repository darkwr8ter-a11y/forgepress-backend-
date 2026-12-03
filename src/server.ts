import app from "./app";
import { env } from "./config/env";

app.listen(env.port, () => {
  console.log(`\n🏭 ForgePress Backend API running at http://localhost:${env.port}`);
  console.log(`   Health check: http://localhost:${env.port}/health\n`);
});

