// Asks someone whether an app may work on the site for them.
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { getRequestOfApp } from "../server/api.ts";
import { answerApp } from "../ui/login.ts";
import { Message } from "../ui/message.tsx";
import { Problem } from "../ui/problem.tsx";
import { TextButton } from "../ui/text-button.tsx";

export const Route = createFileRoute("/connect")({
  loaderDeps: ({ search }) => ({ request: (search as Record<string, string | undefined>).request }),
  loader: async ({ deps: { request } }) => ({ request, app: await getRequestOfApp({ data: { request } }) }),
  head: () => ({ meta: [{ title: "Connect an app" }, { name: "robots", content: "noindex" }] }),
  component: Connect,
});

function Connect() {
  const { request, app } = Route.useLoaderData();
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  useEffect(() => setBusy(false), []);
  if (!app || !request) return <Message title="This app can't be connected">The request is too old or not valid. Start again in the app.</Message>;

  const answer = async (accept: boolean) => {
    setBusy(true);
    setProblem(await answerApp(request, accept));
    setBusy(false);
  };
  return (
    <main className="form">
      <h1>
        Connect {app.name}
        {app.from && ` from ${app.from}`}?
      </h1>
      {!app.from && (
        <p>The app chose this name, and the site can't check it. Only connect it if you just started this yourself and {app.to} belongs to that app.</p>
      )}
      <p>
        It will work on this site as {app.person.name} ({app.person.email}).
      </p>
      <p>
        It can read everything, drafts included, and write drafts.
        <br />
        It can't publish, or move or delete what visitors can see.
      </p>
      <p>You go back to {app.to} after this. You can disconnect it at any time on the admin page.</p>
      <p>
        <TextButton label="connect" disabled={busy} onClick={() => answer(true)} /> <TextButton label="cancel" disabled={busy} onClick={() => answer(false)} />
      </p>
      {problem && (
        <p>
          <Problem text={problem} />
        </p>
      )}
    </main>
  );
}
