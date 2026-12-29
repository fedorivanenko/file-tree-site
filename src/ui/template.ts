/** Public build-time settings. Never put credentials here. The root heading names the site. */
export const template: {
  locale: "en" | "es";
  palette: "default" | "paper" | "ocean";
  icon: string;
  favicon: string;
  appleIcon: string;
  description: string;
  socialImage: string;
  keys: { search: string; edit: string };
} = {
  locale: "en",
  palette: "default",
  icon: "/icon.svg",
  favicon: "/favicon.ico",
  appleIcon: "/apple-touch-icon.png",
  description: "",
  socialImage: "",
  keys: { search: "/", edit: "e" },
};
