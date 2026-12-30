// Whether someone who is logged in edits the site or sees what is published. The page
// writes it down in a cookie, so that the server can send the right one at once.
export const modeCookie = (isEditing: boolean) => `mode=${isEditing ? "edit" : "published"}; path=/; max-age=31536000; samesite=lax`;

export const readMode = (cookies: string | null) => /(?:^|; )mode=edit(?:;|$)/.test(cookies ?? "");
