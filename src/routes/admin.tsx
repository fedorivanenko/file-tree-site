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
  const [asking, setAsking] = useState<string | null>(null);
  // Only the browser knows the domain.
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);

  const showLink = (text: string, token: string) => setLink({ text, url: `${window.location.origin}/invite#${token}` });
  const button = (label: string, onClick: () => unknown) => (
    <button type="button" disabled={busy} onClick={onClick}>
      [{label}]
    </button>
  );
  /** Asks once more before something that can't be undone. */
  const confirm = (key: string, label: string, onClick: () => unknown) =>
    asking === key
      ? button(`really ${label}?`, () => {
          setAsking(null);
          onClick();
        })
      : button(label, () => setAsking(key));

  return (
    <main className="admin">
      <p>
        <a href="/">Back to the site</a>
      </p>
      {problem && (
        <p className="problem" role="alert">
          {problem}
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
                    {id !== person.id && confirm(id, "remove", () => change(() => removePerson({ data: { id } })))}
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
              <strong>{link.url}</strong> {button("copy", () => navigator.clipboard.writeText(link.url))}
            </p>
          )}
          {invites.length > 0 && (
            <>
              <p>Links that still work:</p>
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
          <p>Writers make drafts. Editors change and publish everything. Owners also manage people.</p>
        </section>
      )}
      {people && (
        <section className="site-meta">
          <h1>Site metadata</h1>
          <p>Leave fields blank to use the homepage heading, summary and default sharing image.</p>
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
            <button type="submit" disabled={busy}>
              [save metadata]
            </button>{" "}
            <span role="status">{saved ? "saved" : "Changes go live immediately."}</span>
          </form>
          <details>
            <summary>Advanced</summary>
            <p>Preferred domain for search and sharing when you use several domains.</p>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                change(() => setDomain({ data: { domain: String(new FormData(event.currentTarget).get("domain")) } }));
              }}
            >
              <input name="domain" defaultValue={domain} placeholder="example.com" aria-label="Main domain" />{" "}
              <button type="submit" disabled={busy}>
                [save]
              </button>
            </form>
          </details>
        </section>
      )}
      {features && (
        <section>
          <h1>Features</h1>
          <table>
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
          <p>On is for everyone. Team is only for people who are logged in, to try something before visitors see it.</p>
        </section>
      )}
      <section>
        <h1>Your apps</h1>
        <table>
          <tbody>
            {apps.map(({ id, name }) => (
              <tr key={id}>
                <td>{name ?? id}</td>
                <td>{confirm(id, "disconnect", () => change(() => removeApp({ data: { id } })))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          Claude can write drafts here for you. Add this address to it as a connector: <strong>{origin}/mcp</strong>
        </p>
      </section>
      <section>
        <h1>Trash</h1>
        {trash.length === 0 && <p>Empty</p>}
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
        {trash.length > 0 && canManage(person.role) && <p>{confirm("trash", "delete everything for good", () => change(() => emptyTrash()))}</p>}
      </section>
    </main>
  );
}
