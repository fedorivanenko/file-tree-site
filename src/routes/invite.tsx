import { createFileRoute } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { acceptInvite, readInvite } from "../server/api.ts";
import { SHORTEST_PASSWORD, stretch } from "../auth/password.ts";
import { useAction } from "../ui/action.ts";
import { Field } from "../ui/form.tsx";
import { logIn } from "../ui/login.ts";
import { Message } from "../ui/message.tsx";

export const Route = createFileRoute("/invite")({
  head: () => ({ meta: [{ title: "Invitation" }, { name: "robots", content: "noindex" }] }),
  component: Invite,
});

type Found = { salt: string; role: string; name: string | null; email: string | null };

function Invite() {
  const { busy, problem, setProblem, run } = useAction();
  const [found, setFound] = useState<Found | null>(null);
  const [token, setToken] = useState("");

  // Browsers don't send what is after the #, so the token stays out of server logs.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the page opens
  useEffect(() => {
    const token = window.location.hash.slice(1);
    setToken(token);
    run(() => readInvite({ data: { token } }), false).then((read) => read && setFound(read.value));
  }, []);

  if (!found) return <Message title="Invitation">{problem ?? "Checking the link"}</Message>;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const [name, email, password] = ["name", "email", "password"].map((key) => String(data.get(key)));
    if (password.length < SHORTEST_PASSWORD) {
      return setProblem(`Use at least ${SHORTEST_PASSWORD} characters. Three or four random words work well.`);
    }
    const accepted = await run(
      async () => acceptInvite({ data: { token, name, email, password: await stretch(found.salt, email, password) } }),
      false,
    );
    if (!accepted) return;
    const wrong = await logIn(found.salt, email, password);
    window.location.assign(wrong ? "/login" : "/");
  };

  const isReset = found.email !== null;
  return (
    <main>
      <form className="form" method="post" onSubmit={submit}>
        <h1>{isReset ? "New password" : `You are invited as ${found.role}`}</h1>
        <Field label="Name" name="name" defaultValue={found.name ?? ""} readOnly={isReset} autoComplete="name" />
        <Field
          label="Email"
          name="email"
          type="email"
          defaultValue={found.email ?? ""}
          readOnly={isReset}
          autoComplete="username"
        />
        <Field label="Password" name="password" type="password" minLength={SHORTEST_PASSWORD} autoComplete="new-password" />
        <p>
          <button type="submit" disabled={busy}>
            [{isReset ? "save" : "join"}]
          </button>
        </p>
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
      </form>
    </main>
  );
}
