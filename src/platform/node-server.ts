// The platform of the running app. vite.config.ts makes this "#platform".
import { createPlatform } from "./node.ts";

export const platform = await createPlatform(process.env);
