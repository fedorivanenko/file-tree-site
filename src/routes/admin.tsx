import { createFileRoute, redirect } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  cancelInvite,
  emptyTrash,
  getAdmin,
  invitePerson,
  removeApp,
  removePerson,
  resetPassword,
  restoreEntry,
  setDomain,
  setSiteMetadata,
  setFeature,
  setRole,
} from "../server/api.ts";
import { canManage, canPublish, ROLES } from "../auth/roles.ts";
import { FEATURES, STATES } from "../content/features.ts";
import { useAction } from "../ui/action.ts";
import { Problem } from "../ui/problem.tsx";
import { ConfirmButton } from "../ui/question.tsx";
import { copyLink } from "../ui/input.ts";
import { Feedback } from "../ui/feedback.tsx";
import { TextButton } from "../ui/text-button.tsx";

export const Route = createFileRoute("/admin")({
  loader: async () => {
    const data = await getAdmin();
    if (!data) throw redirect({ href: "/login" });
    return data;
  },
  head: () => ({ meta: [{ title: "Admin" }, { name: "robots", content: "noindex" }] }),
  component: Admin,
});

function Admin() {
  const { person, people, invites, trash, domain, meta, features, apps } = Route.useLoaderData();
  const { busy, problem, change } = useAction();
  const [saved, setSaved] = useState(false);
  const [link, setLink] = useState<{ text: string; url: string } | null>(null);
  // Only the browser knows the domain.
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);

  const showLink = (text: string, token: string) => setLink({ text, url: `${window.location.origin}/invite#${token}` });
  const button = (label: string, onClick: () => unknown) => <TextButton label={label} disabled={busy} onClick={onClick} />;
  return (
    <main className="admin">
      <p>
        <a href="/">Back to the site</a>
      </p>
      {problem && (
        <p>
          <Problem text={problem} />
        </p>
      )}
      {people && (
        <section>
          <h1>People</h1>
          <table>
            <tbody>
              {people.map(({ id, name, email, role }) => (
                <tr key={id}>
                  <td>{name}</td>
                  <td>{email}</td>
                  <td>
                    {id === person.id ? (
                      role
                    ) : (
                      <select
                        aria-label={`Role of ${name}`}
                        value={role}
                        disabled={busy}
                        onChange={(event) => change(() => setRole({ data: { id, role: event.target.value } }))}
                      >
                        {ROLES.map((role) => (
                          <option key={role}>{role}</option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td>
                    {button("new password", async () => {
                      const made = await change(() => resetPassword({ data: { id } }));
                      if (made) showLink(`Sets a new password for ${name}`, made.value);
                    })}{" "}
                    {id !== person.id && (
                      <ConfirmButton
                        label="remove"
                        question={`Remove ${name} from this site?`}
                        disabled={busy}
                        onConfirm={() => change(() => removePerson({ data: { id } }))}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            Invite:{" "}
            {ROLES.map((role) => (
              <span key={role}>
                {button(role, async () => {
                  const made = await change(() => invitePerson({ data: { role } }));
                  if (made) showLink(`Invites one ${role}`, made.value);
                })}{" "}
              </span>
            ))}
          </p>
          {link && (
            <p className="link">
              {link.text}. Send this link to them. It works once, within 7 days.
              <br />
              <strong>{link.url}</strong> {button("copy", () => copyLink(link.url))}
            </p>
          )}
          {invites.length > 0 && (
            <>
              <p>Active links</p>
              <table>
                <tbody>
                  {invites.map(({ id, role, passwordOf, expiresAt }) => (
                    <tr key={id}>
                      <td>{passwordOf ? `new password for ${passwordOf}` : `invites one ${role}`}</td>
                      <td>until {new Date(expiresAt).toISOString().slice(0, 10)}</td>
                      <td>
                        {button("cancel", () => {
                          // It may be the one that is shown above.
                          setLink(null);
                          return change(() => cancelInvite({ data: { id } }));
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <p>Writers draft. Editors publish. Owners also manage access.</p>
        </section>
      )}
      {people && (
        <section className="site-meta">
          <h1>Site metadata</h1>
          <p>Blank fields use the homepage heading, summary and default image.</p>
          <form
            onInput={() => setSaved(false)}
            onSubmit={async (event) => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              const data = { title: String(values.get("title")), description: String(values.get("description")), image: String(values.get("image")) };
              setSaved(false);
              if (await change(() => setSiteMetadata({ data }))) setSaved(true);
            }}
          >
            <label>
              Site title
              <input name="title" maxLength={200} defaultValue={meta.title} />
            </label>
            <label>
              Homepage description
              <textarea name="description" rows={3} maxLength={1000} defaultValue={meta.description} />
            </label>
            <label>
              Social image
              <input name="image" placeholder="/cover.png" maxLength={2048} defaultValue={meta.image} />
            </label>
            <TextButton label="save metadata" type="submit" disabled={busy} /> <span role="status">{saved ? "saved" : "Changes go live immediately."}</span>
          </form>
          <details>
            <summary>Advanced</summary>
            <p>Preferred domain for sites with multiple addresses.</p>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                change(() => setDomain({ data: { domain: String(new FormData(event.currentTarget).get("domain")) } }));
              }}
            >
              <input name="domain" defaultValue={domain} placeholder="example.com" aria-label="Main domain" />{" "}
              <TextButton label="save" type="submit" disabled={busy} />
            </form>
          </details>
        </section>
      )}
      {features && (
        <section>
          <h1>Features</h1>
          <table className="features">
            <tbody>
              {features.map(({ name, state }) => (
                <tr key={name}>
                  <td>{FEATURES[name].title}</td>
                  <td>
                    <select
                      aria-label={FEATURES[name].title}
                      value={state}
                      disabled={busy}
                      onChange={(event) => change(() => setFeature({ data: { name, state: event.target.value } }))}
                    >
                      {STATES.map((state) => (
                        <option key={state}>{state}</option>
                      ))}
                    </select>
                  </td>
                  <td>{FEATURES[name].about}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>On enables a feature for everyone. Team limits it to signed-in users.</p>
        </section>
      )}
      <section>
        <h1>Your apps</h1>
        <table>
          <tbody>
            {apps.map(({ id, name }) => (
              <tr key={id}>
                <td>{name ?? id}</td>
                <td>
                  <ConfirmButton
                    label="disconnect"
                    question={`Disconnect ${name ?? id}?`}
                    disabled={busy}
                    onConfirm={() => change(() => removeApp({ data: { id } }))}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          To draft with an agent, connect it to <strong>{origin}/mcp</strong>
        </p>
      </section>
      <section>
        <h1>Trash</h1>
        {trash.length === 0 && <p>Trash is empty.</p>}
        <table>
          <tbody>
            {trash.map(({ id, path, deletedAt }) => (
              <tr key={id}>
                <td>/{path}</td>
                <td>{new Date(deletedAt).toISOString().slice(0, 10)}</td>
                <td>{canPublish(person.role) && button("restore", () => change(() => restoreEntry({ data: { id } })))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {trash.length > 0 && canManage(person.role) && (
          <p>
            <ConfirmButton
              label="delete everything for good"
              answer="delete"
              question="Delete everything in the trash for good?"
              disabled={busy}
              onConfirm={() => change(() => emptyTrash())}
            />
          </p>
        )}
      </section>
      <Feedback />
    </main>
  );
}
