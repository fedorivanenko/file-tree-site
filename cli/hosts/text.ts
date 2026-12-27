/** Text that goes through a shell on another computer. These letters mean nothing special there. */
export function plain(text: string) {
  if (!/^[\w.@+=:/-]+$/.test(text)) throw new Error(`This can't be sent to the server: ${text}`);
  return text;
}

/** The newest link for an owner in the site's log. There is none once someone has access. */
export const findToken = (log: string) => [...log.matchAll(/\/invite#([0-9a-f]{48})/g)].at(-1)?.[1] ?? null;

export function checkServer(server: string) {
  // One that starts with a dash would be an option of ssh.
  if (!/^[a-z\d_][\w.@-]*$/i.test(server)) throw new Error("Write the server like root@203.0.113.7, or a name from your SSH settings.");
  return server;
}

export function checkDomain(domain: string) {
  if (!/^([a-z\d-]+\.)+[a-z]{2,}$/.test(domain)) throw new Error("Write the domain like example.com");
  return domain;
}
