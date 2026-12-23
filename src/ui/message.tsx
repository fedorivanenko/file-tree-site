import type { ReactNode } from "react";

export const Message = ({ title, children }: { title: string; children?: ReactNode }) => (
  <main className="prose">
    <h1>{title}</h1>
    <p>{children}</p>
  </main>
);
