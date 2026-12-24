import { wrapRequest } from "../auth/request.ts";
import { normalizeEmail, stretch } from "../auth/password.ts";

const post = (path: string, body: object) =>
  fetch(`/api/auth/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** Goes to the page after the login, or returns what went wrong. `request` is that of an app that someone is connecting. */
export async function logIn(salt: string, email: string, password: string, request?: string) {
  try {
    const response = await post("sign-in/email", { email: normalizeEmail(email), password: await stretch(salt, email, password), oauth_query: request });
    if (response.ok) {
      const { url } = (request ? await response.json() : {}) as { url?: string };
      window.location.assign(url ? wrapRequest(url, window.location.origin) : "/");
      return null;
    }
    if (response.status === 429) return "Too many attempts. Wait a minute and try again.";
    if (response.status < 500) return "The email address or the password is wrong.";
  } catch {
    // Same message as for a server that failed.
  }
  return "Logging in did not work. Try again in a moment.";
}

/** Lets an app in, or not, and goes back to it. Returns what went wrong. */
export async function answerApp(request: string, accept: boolean) {
  try {
    const response = await post("oauth2/consent", { accept, oauth_query: request });
    if (response.ok) {
      window.location.assign(((await response.json()) as { url: string }).url);
      return null;
    }
  } catch {
    // Same message as for a server that failed.
  }
  return "This did not work. Start again in the app.";
}

export async function logOut() {
  await post("sign-out", {});
  window.location.reload();
}
