import { normalizeEmail, stretch } from "../auth/password.ts";

const post = (path: string, body: object) =>
  fetch(`/api/auth/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** Returns what went wrong, or null after logging in. */
export async function logIn(salt: string, email: string, password: string) {
  try {
    const response = await post("sign-in/email", { email: normalizeEmail(email), password: await stretch(salt, email, password) });
    if (response.ok) return null;
    if (response.status === 429) return "Too many attempts. Wait a minute and try again.";
    if (response.status < 500) return "The email address or the password is wrong.";
  } catch {
    // Same message as for a server that failed.
  }
  return "Logging in did not work. Try again in a moment.";
}

export async function logOut() {
  await post("sign-out", {});
  window.location.reload();
}
