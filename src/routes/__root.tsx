import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, HeadContent, Scripts, useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { based } from "../content/paths.ts";
import { template } from "../ui/template.ts";
import { applyTheme } from "../ui/theme.tsx";
import { markFrames } from "../ui/frames.ts";
import styles from "../ui/style.css?url";

export const Route = createRootRouteWithContext<{ cache: QueryClient }>()({
  head: () => ({
    meta: [{ charSet: "utf-8" }, { name: "viewport", content: "width=device-width, initial-scale=1" }],
    links: [
      { rel: "stylesheet", href: styles },
      { rel: "icon", href: based(template.favicon), sizes: "32x32" },
      { rel: "icon", href: based(template.icon), type: "image/svg+xml" },
      { rel: "apple-touch-icon", href: based(template.appleIcon) },
    ],
  }),
  shellComponent: Document,
});

function Document({ children }: { children: ReactNode }) {
  const { ssr } = useRouter().options;
  return (
    // The theme is set on this element before React starts.
    <html lang={template.locale} suppressHydrationWarning>
      <head>
        {/* Browsers hide the nonce from React. */}
        <script nonce={ssr?.nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: applyTheme + markFrames }} />
        <HeadContent />
        <noscript>
          <style>{".search, .theme { display: none; } iframe { background: #fff; }"}</style>
        </noscript>
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
