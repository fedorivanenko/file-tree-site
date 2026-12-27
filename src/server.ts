import { platform } from "#platform";
import handler from "@tanstack/react-start/server-entry";
import { handle } from "./server/handler.ts";

export default {
  fetch: (request: Request) => handle(platform, request, async (safe) => handler.fetch(safe)),
};
