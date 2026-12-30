// What search engines and links on other sites say about this one, with a look at the result.
import { useRef, useState } from "react";
import type { Metadata } from "../content/metadata.ts";
import { MEDIA, nameOf, previewOf, SOCIAL } from "../content/paths.ts";
import { type getAdmin, removeMedium, type Result } from "../server/api.ts";
import { Dialog } from "./dialog.tsx";
import { Gallery } from "./gallery.tsx";
import { template } from "./template.ts";
import { TextButton } from "./text-button.tsx";
import { UploadStatus } from "./upload-status.tsx";
import { useUploads } from "./uploads.ts";

type Props = {
  meta: Metadata;
  /** What the front page says, for what is left empty. */
  front: NonNullable<NonNullable<Awaited<ReturnType<typeof getAdmin>>>["front"]>;
  host: string;
  largest: number;
  busy: boolean;
  onSave: (meta: Metadata) => Promise<unknown>;
};

export function SiteMetadata({ meta, front, host, largest, busy, onSave }: Props) {
  const [draft, setDraft] = useState(meta);
  const [isSaved, setSaved] = useState(false);
  const [isChoosing, setChoosing] = useState(false);
  const chooser = useRef<HTMLButtonElement>(null);
  const set = (next: Partial<Metadata>) => {
    setDraft((draft) => ({ ...draft, ...next }));
    setSaved(false);
  };
  const close = () => {
    setChoosing(false);
    chooser.current?.focus();
  };
  const choose = (image: string) => {
    set({ image });
    close();
  };
  const uploads = useUploads(MEDIA, largest, ([url]) => choose(url));
  const remove = async (id: string, url: string): Promise<Result<unknown>> => {
    const result = await removeMedium({ data: { id } });
    if (result.ok && encodeURI(url) === draft.image) set({ image: "" });
    return result;
  };

  const fallback = { title: front.title, description: front.summary || template.description };
  // The generated picture also shows the texts, so an old one must not come from the cache.
  const image = draft.image || template.socialImage || `${previewOf("/")}?${front.revision}`;
  const description = draft.description.trim() || fallback.description;
  return (
    <>
      <form
        className="site-meta"
        onSubmit={async (event) => {
          event.preventDefault();
          if (await onSave(draft)) setSaved(true);
        }}
      >
        {/* Like the attributes of a note. */}
        <dl className="metadata">
          <dt>Title</dt>
          <dd>
            <input
              aria-label="Site title"
              maxLength={200}
              value={draft.title}
              placeholder={fallback.title}
              onChange={(event) => set({ title: event.target.value })}
            />
          </dd>
          <dt>Description</dt>
          <dd>
            <textarea
              aria-label="Homepage description"
              rows={3}
              maxLength={1000}
              value={draft.description}
              placeholder={fallback.description}
              onChange={(event) => set({ description: event.target.value })}
            />
          </dd>
          <dt>Image</dt>
          <dd className="tools">
            <span>{draft.image ? nameOf(decodeURI(draft.image)) : template.socialImage ? "the default" : "drawn for each page"}</span>
            <TextButton label="choose image" ref={chooser} onClick={() => setChoosing(true)} />
            {draft.image && <TextButton label="use default" onClick={() => set({ image: "" })} />}
          </dd>
          <dt>Preview</dt>
          <dd>
            <figure className="link-card" aria-label="A link to the site">
              <img src={image} alt="" />
              <figcaption>
                <span>{host}</span>
                <strong>{draft.title.trim() || fallback.title}</strong>
                {description && <span>{description}</span>}
              </figcaption>
            </figure>
          </dd>
        </dl>
        <TextButton type="submit" label="save metadata" disabled={busy} /> <span role="status">{isSaved ? "saved" : "Goes live when saved."}</span>
      </form>
      {isChoosing && (
        <Dialog title="Social image" close={close} size="wide">
          <p>1200 × 630 fits best, the rest is cut off.</p>
          <Gallery only={SOCIAL} remove={remove} onPick={(url) => choose(encodeURI(url))} onFiles={(files) => uploads.upload(files.slice(0, 1))} />
          <UploadStatus jobs={uploads} />
        </Dialog>
      )}
    </>
  );
}
