// The parts of the admin page. They are the rows of the tree, without the icons.
import type { ReactNode } from "react";

export const Section = ({ title, about, children }: { title: string; about: ReactNode; children?: ReactNode }) => (
  <section aria-label={title}>
    <header className="row">
      <h2 className="entry">{title}</h2>
      <p className="summary">{about}</p>
    </header>
    {children}
  </section>
);

/** Something with a name, what there is to know about it, and what can be done with it. */
export const Item = ({ name, about, children }: { name: ReactNode; about?: ReactNode; children?: ReactNode }) => (
  <li>
    <div className="row">
      <span className="entry">{name}</span>
      <span className="summary">{about}</span>
      <div className="detail tools">{children}</div>
    </div>
  </li>
);
