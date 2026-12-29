import type { useUploads } from "./uploads.ts";
export function UploadStatus({ jobs }: { jobs: ReturnType<typeof useUploads> }) {
  return (
    <span role="status">
      {jobs.progress && (
        <>
          {jobs.progress}{" "}
          <button type="button" onClick={jobs.cancel}>
            [cancel]
          </button>
        </>
      )}
      {jobs.failed.map((item, i) => (
        <span key={i}>
          {item.file.name} — {item.message}{" "}
          <button type="button" onClick={() => jobs.retry(item)}>
            [retry]
          </button>{" "}
          <button type="button" onClick={() => jobs.dismiss(item)}>
            [dismiss]
          </button>
        </span>
      ))}
      {jobs.notice && (
        <>
          {jobs.notice}{" "}
          <button type="button" onClick={jobs.clear}>
            [dismiss]
          </button>
        </>
      )}
    </span>
  );
}
