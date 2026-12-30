// Parts of the site that owners can turn on and off on the admin page, without a deploy.
// To add one, describe it here and ask for `features.name` where it matters. Take it out
// again once it is there to stay: every one doubles what can go wrong together.

/** For nobody, for people who are logged in, or for everyone. */
export const STATES = ["off", "team", "on"] as const;
export type FeatureState = (typeof STATES)[number];

type Description = { title: string; about: string; first: FeatureState };
const all = {
  search: { title: "Search", about: "also finds by meaning", first: "on" },
  lines: { title: "Tree lines", about: "from folders to what is inside", first: "on" },
  full: { title: "Pop-up", about: "notes and media open over the page", first: "on" },
  copyLink: { title: "Copy link", about: "on every entry", first: "on" },
  live: { title: "Live HTML", about: "HTML files run in the page; off: downloaded", first: "team" },
  history: { title: "History", about: "earlier versions of texts, kept even when off", first: "off" },
  theme: { title: "Light and dark", about: "a switch; off: follows the system", first: "on" },
} satisfies Record<string, Description>;

export type Feature = keyof typeof all;
/** What someone gets. They don't learn why. */
export type Features = Record<Feature, boolean>;
export const FEATURES: Record<Feature, Description> = all;
export const FEATURE_NAMES = Object.keys(all) as Feature[];

export const isFeature = (name: string): name is Feature => Object.hasOwn(all, name);
export const isState = (state: string): state is FeatureState => (STATES as readonly string[]).includes(state);

/** Where the state is among the settings of the site. Without one, it is as described above. */
export const keyOf = (name: Feature) => `feature:${name}`;

export function stateOf(settings: ReadonlyMap<string, string>, name: Feature): FeatureState {
  const state = settings.get(keyOf(name)) ?? "";
  return isState(state) ? state : FEATURES[name].first;
}

export function featuresFor(settings: ReadonlyMap<string, string>, isLoggedIn: boolean) {
  const has = (state: FeatureState) => state === "on" || (state === "team" && isLoggedIn);
  return Object.fromEntries(FEATURE_NAMES.map((name) => [name, has(stateOf(settings, name))])) as Features;
}
