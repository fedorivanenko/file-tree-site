import { createFileRoute, redirect } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { getLogin } from "../server/api.ts";
import { Field } from "../ui/form.tsx";
import { logIn } from "../ui/login.ts";
import { Problem } from "../ui/problem.tsx";
import { TextButton } from "../ui/text-button.tsx";

export const Route = createFileRoute("/login")({
  loaderDeps: ({ search }) => ({ request: (search as Record<string, string | undefined>).request }),
  loader: async ({ deps: { request } }) => {
    const data = await getLogin();
    if (!data) throw redirect({ href: "/" });
    return { ...data, request };
  },
  head: () => ({ meta: [{ title: "Log in" }, { name: "robots", content: "noindex" }] }),
  component: Login,
});

function Login() {
  const { salt, request } = Route.useLoaderData();
  const [problem, setProblem] = useState<string | null>(null);
  // The password is prepared in the browser, so the form needs its script first.
  const [busy, setBusy] = useState(true);
  useEffect(() => setBusy(false), []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setProblem(null);
    const wrong = await logIn(salt, String(data.get("email")), String(data.get("password")), request);
    if (!wrong) return;
    setProblem(wrong);
    setBusy(false);
  };

  return (
    <main>
      <form className="form" method="post" onSubmit={submit}>
        <h1>Log in</h1>
        <Field label="Email" name="email" type="email" autoComplete="username" />
        <Field label="Password" name="password" type="password" autoComplete="current-password" />
        <p>
          <TextButton label="log in" type="submit" disabled={busy} />
        </p>
        {problem && (
          <p>
            <Problem text={problem} />
          </p>
        )}
        <noscript>Logging in needs JavaScript.</noscript>
      </form>
    </main>
  );
}
