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
import { Item, Section } from "../ui/section.tsx";
import { SiteMetadata } from "../ui/site-metadata.tsx";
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
  const { person, people, invites, trash, domain, meta, front, largest, features, apps } = Route.useLoaderData();
  const { busy, problem, change } = useAction();
  const [link, setLink] = useState<{ text: string; url: string } | null>(null);
  // Only the browser knows the domain.
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);

  const showLink = (text: string, token: string) => setLink({ text, url: `${window.location.origin}/invite#${token}` });
  const button = (label: string, onClick: () => unknown) => <TextButton label={label} disabled={busy} onClick={onClick} />;
  const day = (time: number | Date) => new Date(time).toISOString().slice(0, 10);
  return (
    <main className="admin">
      <header className="row">
        <h1 className="entry">Admin</h1>
        <span className="summary">
          {person.name} ({person.role})
        </span>
        <a href="/">Back to the site</a>
      </header>
      {problem && (
        <p>
          <Problem text={problem} />
        </p>
      )}
      {people && (
        <Section title="People" about="Writers draft, editors publish, owners manage.">
          <ul className="listing">
            {people.map(({ id, name, email, role }) => (
              <Item key={id} name={name} about={email}>
                {id === person.id ? (
                  <span>{role}</span>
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
                {button("new password", async () => {
                  const made = await change(() => resetPassword({ data: { id } }));
                  if (made) showLink(`Sets a new password for ${name}`, made.value);
                })}
                {id !== person.id && (
                  <ConfirmButton
                    label="remove"
                    question={`Remove ${name} from this site?`}
                    disabled={busy}
                    onConfirm={() => change(() => removePerson({ data: { id } }))}
                  />
                )}
              </Item>
            ))}
            {invites.map(({ id, role, passwordOf, expiresAt }) => (
              <Item key={id} name={passwordOf ? `new password for ${passwordOf}` : `one new ${role}`} about={`unused link, until ${day(expiresAt)}`}>
                {button("cancel", () => {
                  // It may be the one that is shown below.
                  setLink(null);
                  return change(() => cancelInvite({ data: { id } }));
                })}
              </Item>
            ))}
            <li className="new">
              <div className="row">
                <span className="entry">
                  {ROLES.map((role) => (
                    <TextButton
                      key={role}
                      label={`+ ${role}`}
                      aria-label={`Invite one ${role}`}
                      disabled={busy}
                      onClick={async () => {
                        const made = await change(() => invitePerson({ data: { role } }));
                        if (made) showLink(`Invites one ${role}`, made.value);
                      }}
                    />
                  ))}
                </span>
              </div>
            </li>
          </ul>
          {link && (
            <div className="invitation" role="status">
              {link.text}. Works once, within 7 days.
              <br />
              <strong>{link.url}</strong> {button("copy", () => copyLink(link.url))}
            </div>
          )}
        </Section>
      )}
      {front && (
        <Section title="Site metadata" about="For search engines and shared links. Defaults in gray.">
          <SiteMetadata
            meta={meta}
            front={front}
            host={domain || origin.replace(/^https?:\/\//, "")}
            largest={largest}
            busy={busy}
            onSave={(data) => change(() => setSiteMetadata({ data }))}
          />
        </Section>
      )}
      {front && (
        <Section title="Main domain" about="The address search engines should use.">
          <form
            className="row"
            onSubmit={(event) => {
              event.preventDefault();
              change(() => setDomain({ data: { domain: String(new FormData(event.currentTarget).get("domain")) } }));
            }}
          >
            <label className="entry" htmlFor="domain">
              Domain
            </label>
            <input id="domain" name="domain" defaultValue={domain} placeholder="example.com" />
            <TextButton label="save domain" type="submit" disabled={busy} />
          </form>
        </Section>
      )}
      {features && (
        <Section title="Features" about="On for everyone, or only for the team.">
          <ul className="listing features">
            {features.map(({ name, state }) => (
              <Item key={name} name={FEATURES[name].title} about={FEATURES[name].about}>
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
              </Item>
            ))}
          </ul>
        </Section>
      )}
      <Section title="Your apps" about="Agents that read and draft as you.">
        <ul className="listing">
          {apps.map(({ id, name }) => (
            <Item key={id} name={name ?? id}>
              <ConfirmButton
                label="disconnect"
                question={`Disconnect ${name ?? id}?`}
                disabled={busy}
                onConfirm={() => change(() => removeApp({ data: { id } }))}
              />
            </Item>
          ))}
          <Item name="address for agents" about={`${origin}/mcp`}>
            {button("copy", () => copyLink(`${origin}/mcp`))}
          </Item>
        </ul>
      </Section>
      <Section title="Trash" about={trash.length === 0 ? "Trash is empty." : "Deleted, but not gone yet."}>
        {trash.length > 0 && (
          <ul className="listing">
            {trash.map(({ id, path, deletedAt }) => (
              <Item key={id} name={`/${path}`} about={`deleted ${day(deletedAt)}`}>
                {canPublish(person.role) && button("restore", () => change(() => restoreEntry({ data: { id } })))}
              </Item>
            ))}
            {canManage(person.role) && (
              <li className="new">
                <div className="row">
                  <span className="entry">
                    <ConfirmButton
                      label="delete everything for good"
                      answer="delete"
                      question="Delete everything in the trash for good?"
                      disabled={busy}
                      onConfirm={() => change(() => emptyTrash())}
                    />
                  </span>
                </div>
              </li>
            )}
          </ul>
        )}
      </Section>
      <Feedback />
    </main>
  );
}
