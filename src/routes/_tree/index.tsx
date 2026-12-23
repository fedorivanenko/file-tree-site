import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "../../ui/head.ts";

export const Route = createFileRoute("/_tree/")({
  loader: ({ parentMatchPromise }) => pageHead(parentMatchPromise, "/"),
  head: ({ loaderData }) => loaderData ?? {},
});
