// All images, videos, sounds and HTML files that belong to texts: to insert, add and delete them.
import { useEffect, useRef, useState } from "react";
import type { Medium } from "../content/media.ts";
import { AUDIO, PAGE, VIDEO } from "../content/paths.ts";
import { formatSize } from "../content/size.ts";
import { getMedia, type Result } from "../server/api.ts";
import { useAction } from "./action.ts";
import { Icon } from "./icon.tsx";
import { Problem } from "./problem.tsx";
import { ConfirmButton } from "./question.tsx";
import { TextButton } from "./text-button.tsx";

type Props = {
  /** For names that can be picked, if not all can. */
  only?: RegExp;
  /** Saves the text, so that the list knows what it uses. */
  save?: () => Promise<unknown>;
  remove: (id: string, url: string) => Promise<Result<unknown>>;
  onPick: (url: string) => void;
  onFiles: (files: File[]) => void;
};

export function Gallery({ only, save, remove: removeMedium, onPick, onFiles }: Props) {
  const { busy, problem, run } = useAction();
  const [media, setMedia] = useState<Medium[] | null>(null);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);

  const load = async () => {
    await save?.();
    const read = await run(() => getMedia());
    if (read) setMedia(only ? read.value.filter(({ name }) => only.test(name)) : read.value);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, when it opens
  useEffect(() => {
    search.current?.focus();
    load();
  }, []);

  const remove = async ({ id, url }: Medium) => {
    if (await run(() => removeMedium(id, url))) setMedia((all) => all && all.filter((medium) => medium.id !== id));
    // The button is gone, and the keyboard needs a place to be.
    search.current?.focus();
  };

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = media?.filter(({ name, usedIn }) => {
    const text = [name, ...usedIn].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });

  const kinds = only ? "images" : "images, videos, sounds and HTML files";
  return (
    <div className="gallery">
      <div className="tools">
        <input
          ref={search}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={only ? "search images" : "search images, videos, sounds and HTML"}
          aria-label={`Search ${kinds}`}
          autoComplete="off"
          spellCheck={false}
        />
        <TextButton label="upload" onClick={() => files.current?.click()} />
        <input
          ref={files}
          type="file"
          accept={only ? "image/png,image/jpeg,image/webp,image/gif" : "image/*,video/*,audio/*,.html,.htm"}
          multiple={!only}
          hidden
          onChange={(event) => onFiles([...(event.target.files ?? [])])}
        />
      </div>
      {problem && <Problem text={problem} />}
      {!media && !problem && <p>loading</p>}
      {media?.length === 0 && <p>{only ? "No images yet. Upload one." : "Nothing here yet. Upload, or drop and paste into the text."}</p>}
      {media && media.length > 0 && found?.length === 0 && <p>Nothing found</p>}
      <ul>
        {found?.map((medium) => {
          const { id, url, name, size, width, height } = medium;
          const places = [...medium.usedIn.map((path) => `/${path}`), ...(medium.isSocial ? ["links to the site"] : [])].join(", ");
          return (
            <li key={id}>
              <button type="button" className="medium" onClick={() => onPick(url)} title={`${only ? "Choose" : "Insert"} ${name}`}>
                <span className="thumb">
                  {VIDEO.test(name) ? (
                    <video src={encodeURI(url)} preload="metadata" muted playsInline />
                  ) : AUDIO.test(name) ? (
                    <Icon name="music" />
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
                  {places ? `in ${places}` : "not used"}
                </span>
              </button>
              <ConfirmButton
                label="delete"
                about={`Delete ${name}`}
                question={places ? `Delete ${name}? It is used in ${places}.` : `Delete ${name}?`}
                disabled={busy}
                onConfirm={() => remove(medium)}
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
