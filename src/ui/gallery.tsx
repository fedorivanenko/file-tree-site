// All images, videos and HTML files that belong to texts: to insert, add and delete them.
import { useEffect, useRef, useState } from "react";
import type { Medium } from "../content/media.ts";
import { PAGE, VIDEO } from "../content/paths.ts";
import { getMedia, type Result } from "../server/api.ts";
import { useAction } from "./action.ts";
import { Icon } from "./icon.tsx";
import { Problem } from "./problem.tsx";

const formatSize = (bytes: number) => (bytes < 1e6 ? `${Math.ceil(bytes / 1000)} kB` : `${(bytes / 1e6).toFixed(1)} MB`);

type Props = {
  /** Saves the text, so that the list knows what it uses. */
  save: () => Promise<unknown>;
  remove: (id: string) => Promise<Result<unknown>>;
  onPick: (url: string) => void;
  onFiles: (files: File[]) => void;
};

export function Gallery({ save, remove: removeMedium, onPick, onFiles }: Props) {
  const { busy, problem, run } = useAction();
  const [media, setMedia] = useState<Medium[] | null>(null);
  const [query, setQuery] = useState("");
  const [asking, setAsking] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);

  const load = async () => {
    await save();
    const read = await run(() => getMedia());
    if (read) setMedia(read.value);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, when it opens
  useEffect(() => {
    search.current?.focus();
    load();
  }, []);

  const remove = async (id: string) => {
    setAsking(null);
    if (await run(() => removeMedium(id))) setMedia((all) => all && all.filter((medium) => medium.id !== id));
    // The button is gone, and the keyboard needs a place to be.
    search.current?.focus();
  };

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = media?.filter(({ name, usedIn }) => {
    const text = [name, ...usedIn].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });

  return (
    <div className="gallery">
      <div className="tools">
        <input
          ref={search}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="search images, videos and HTML"
          aria-label="Search images, videos and HTML files"
          autoComplete="off"
          spellCheck={false}
        />
        <button type="button" onClick={() => files.current?.click()}>
          [upload]
        </button>
        <input
          ref={files}
          type="file"
          accept="image/*,video/*,.html,.htm"
          multiple
          hidden
          onChange={(event) => onFiles([...(event.target.files ?? [])])}
        />
      </div>
      {problem && <Problem text={problem} />}
      {!media && !problem && <p>loading</p>}
      {media?.length === 0 && <p>Nothing here yet. Upload, or drop and paste into the text.</p>}
      {media && media.length > 0 && found?.length === 0 && <p>Nothing found</p>}
      <ul>
        {found?.map(({ id, url, name, size, width, height, usedIn }) => (
          <li key={id}>
            <button type="button" className="medium" onClick={() => onPick(url)} title={`Insert ${name}`}>
              <span className="thumb">
                {VIDEO.test(name) ? (
                  <video src={encodeURI(url)} preload="metadata" muted playsInline />
                ) : PAGE.test(name) ? (
                  <Icon name="code" />
                ) : (
                  <img src={encodeURI(url)} alt="" loading="lazy" />
                )}
              </span>
              <span>
                <strong>{name}</strong>
                <br />
                {width && height ? `${width}×${height}  ` : ""}
                {formatSize(size)}
                <br />
                {usedIn.length ? `in ${usedIn.map((path) => `/${path}`).join(", ")}` : "not used"}
              </span>
            </button>
            <button
              type="button"
              disabled={busy}
              aria-label={`Delete ${name}`}
              onBlur={() => setAsking(null)}
              onClick={() => (asking === id ? remove(id) : setAsking(id))}
            >
              [{asking !== id ? "delete" : usedIn.length ? "used, delete?" : "really delete?"}]
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
