import type { useUploads } from "./uploads.ts";
import { TextButton } from "./text-button.tsx";
export function UploadStatus({ jobs }: { jobs: ReturnType<typeof useUploads> }) {
  return (
    <span role="status">
      {jobs.progress && (
        <>
          {jobs.progress} <TextButton label="cancel" onClick={jobs.cancel} />
        </>
      )}
      {jobs.failed.map((item, i) => (
        <span key={i}>
          {item.file.name} — {item.message} <TextButton label="retry" onClick={() => jobs.retry(item)} />{" "}
          <TextButton label="dismiss" onClick={() => jobs.dismiss(item)} />
        </span>
      ))}
      {jobs.notice && (
        <>
          {jobs.notice} <TextButton label="dismiss" onClick={jobs.clear} />
        </>
      )}
    </span>
  );
}
