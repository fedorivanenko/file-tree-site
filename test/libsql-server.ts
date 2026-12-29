// Enough of a libSQL server, such as Turso, to run a site against it. Keeps everything in memory.
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";

type Value =
  { type: "null" } | { type: "integer"; value: string } | { type: "float"; value: number } | { type: "text"; value: string } | { type: "blob"; base64: string };
type Statement = { sql?: string; sql_id?: number; args?: Value[]; named_args?: { name: string; value: Value }[]; want_rows?: boolean };
type Condition =
  { type: "ok" | "error"; step: number } | { type: "not"; cond: Condition } | { type: "and" | "or"; conds: Condition[] } | { type: "is_autocommit" };
type Ask = { type: string; stmt?: Statement; batch?: { steps: { stmt: Statement; condition?: Condition | null }[] }; sql?: string; sql_id?: number };

const read = (value: Value) =>
  value.type === "null" ? null : value.type === "integer" ? BigInt(value.value) : value.type === "blob" ? Buffer.from(value.base64, "base64") : value.value;
const write = (value: unknown): Value =>
  value === null
    ? { type: "null" }
    : typeof value === "bigint"
      ? { type: "integer", value: String(value) }
      : typeof value === "number"
        ? { type: "float", value }
        : typeof value === "string"
          ? { type: "text", value }
          : { type: "blob", base64: Buffer.from(value as Uint8Array).toString("base64") };

export async function startLibsql(token: string) {
  const db = new DatabaseSync(":memory:");
  function execute(texts: Map<number, string>, { sql, sql_id, args = [] }: Statement) {
    const statement = db.prepare(sql ?? (texts.get(sql_id as number) as string));
    statement.setReadBigInts(true);
    statement.setReturnArrays(true);
    const cols = statement.columns().map(({ name, type }) => ({ name, decltype: type }));
    const values = args.map(read);
    const before = db.prepare("select total_changes() as n").get() as { n: number };
    const rows = cols.length ? (statement.all(...values) as unknown as unknown[][]) : (statement.run(...values), []);
    const after = db.prepare("select total_changes() as n, last_insert_rowid() as id").get() as { n: number; id: number };
    return {
      cols,
      rows: rows.map((row) => row.map(write)),
      affected_row_count: after.n - before.n,
      last_insert_rowid: String(after.id),
      rows_read: 0,
      rows_written: 0,
      query_duration_ms: 0,
    };
  }
  function batch(texts: Map<number, string>, steps: NonNullable<Ask["batch"]>["steps"]) {
    const results: unknown[] = [];
    const errors: unknown[] = [];
    const holds = (condition: Condition): boolean => {
      if (condition.type === "ok") return Boolean(results[condition.step]);
      if (condition.type === "error") return Boolean(errors[condition.step]);
      if (condition.type === "not") return !holds(condition.cond);
      if (condition.type === "and") return condition.conds.every(holds);
      if (condition.type === "or") return condition.conds.some(holds);
      return !db.isTransaction;
    };
    steps.forEach(({ stmt, condition }, at) => {
      results[at] = errors[at] = null;
      if (condition && !holds(condition)) return;
      try {
        results[at] = execute(texts, stmt);
      } catch (error) {
        errors[at] = { message: (error as Error).message, code: "SQLITE_ERROR" };
      }
    });
    return { step_results: results, step_errors: errors };
  }
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const send = (status: number, data: object) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));
    if (request.headers.authorization !== `Bearer ${token}`) return send(401, { error: "Wrong token" });
    if (request.method === "GET" && /^\/v[23]$/.test(request.url ?? "")) return send(200, {});
    if (request.method !== "POST" || !/^\/v[23]\/pipeline$/.test(request.url ?? "")) return send(404, { error: "Not found" });
    const texts = new Map<number, string>();
    const results = (JSON.parse(Buffer.concat(chunks).toString()).requests as Ask[]).map((ask) => {
      try {
        const answer: Record<string, unknown> = { type: ask.type };
        if (ask.type === "execute") answer.result = execute(texts, ask.stmt as Statement);
        else if (ask.type === "batch") answer.result = batch(texts, (ask.batch as NonNullable<Ask["batch"]>).steps);
        else if (ask.type === "sequence") db.exec(ask.sql ?? (texts.get(ask.sql_id as number) as string));
        else if (ask.type === "store_sql") texts.set(ask.sql_id as number, ask.sql as string);
        else if (ask.type === "get_autocommit") answer.is_autocommit = !db.isTransaction;
        else if (!["close", "close_sql"].includes(ask.type)) throw new Error(`Unknown request ${ask.type}`);
        return { type: "ok", response: answer };
      } catch (error) {
        return { type: "error", error: { message: (error as Error).message, code: "SQLITE_ERROR" } };
      }
    });
    send(200, { baton: null, base_url: null, results });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}`, close: () => server.close() };
}
