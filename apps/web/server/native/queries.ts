import { shotHistoryFields } from "../commerce-analysis/shot-history";
import {
  failure,
  identifier,
  transaction,
  type NativeRow,
  type Scope,
} from "./database";

const tables = new Set([
  "account_profiles",
  "sessions",
  "timeline_items",
  "generations",
  "generation_batches",
  "reference_uploads",
  "commerce_tasks",
  "creative_batches",
  "commerce_revisions",
  "commerce_run_items",
]);

const fields = (list: string, alias = "t") =>
  list
    .split(",")
    .map((field) => `${alias}.${identifier(field)}`)
    .join(",");
const assetFields = "id,status,asset_status,asset_expires_at,error_code,params";
const batchFields =
  "id,session_id,source,status,prompt,provider,model,config,created_at";
const timelineFields =
  "id,session_id,sequence,kind,role,text,batch_id,status,error_code,created_at";
const batchProjection = `${batchFields},assets:generations(${assetFields})`;

function assets(alias: string, columns: string) {
  return `coalesce((select jsonb_agg(to_jsonb(asset)) from
    (select ${fields(columns, "g")} from public.generations g
      where g.batch_id=${alias}.id order by g.created_at,g.id) asset),'[]') as assets`;
}

const joinBatch = " join public.generation_batches b on b.id=t.batch_id";
const joinSession = " join public.sessions s on s.id=t.session_id";
const history = ` join public.commerce_tasks c on c.id=t.task_id
  join public.sessions s on s.id=c.session_id
  join lateral (
    select jsonb_agg(to_jsonb(delivered)) as runs from (
      select jsonb_agg(jsonb_build_object('slot_id',i.slot_id,'generation_id',i.generation_id,
        'generations',jsonb_build_object('status',g.status))) as commerce_run_items
      from public.commerce_runs r
      join public.commerce_run_items i on i.run_id=r.id and i.task_id=r.task_id
      join public.generations g on g.id=i.generation_id and g.status='succeeded'
      where r.task_id=t.task_id and r.revision=t.revision group by r.id
    ) delivered
  ) d on d.runs is not null`;

// These are the complete nested projections used by the stores. Unknown joins
// must fail closed. Never translate a caller-provided expression into SQL.
function projection(table: string, columns: string): [string, string] {
  const query = columns.replace(/\s+/g, "");
  switch (`${table}:${query}`) {
    case "creative_batches:*":
      // The discontinued batch entry point is read-only. Lease state and
      // request hashes never participate in a browser's historical view.
      return [
        fields(
          "id,user_id,session_id,request_id,workflow,global_params,items,created_at,updated_at,next_attempt_at",
        ),
        "",
      ];
    case `generation_batches:${batchProjection}`:
      return [`${fields(batchFields)},${assets("t", assetFields)}`, ""];
    case `timeline_items:${timelineFields},batch:generation_batches!timeline_items_batch_session_fk(${batchProjection})`:
      return [
        `${fields(timelineFields)},(select to_jsonb(batch) from
        (select ${fields(batchFields, "b")},${assets("b", assetFields)} from public.generation_batches b
          where b.id=t.batch_id and b.session_id=t.session_id) batch) as batch`,
        "",
      ];
    case "generations:id,asset_expires_at,provider_submission_state,generation_batches!inner(user_id,session_id)":
      return [
        `t.id,t.asset_expires_at,t.provider_submission_state,
        jsonb_build_object('user_id',b.user_id,'session_id',b.session_id) as generation_batches`,
        joinBatch,
      ];
    case "generations:id,status,asset_status,asset_expires_at,storage_bucket,storage_path,generation_batches!inner(user_id,sessions!inner(user_id,status))":
      return [
        `t.id,t.status,t.asset_status,t.asset_expires_at,t.storage_bucket,t.storage_path,
        jsonb_build_object('user_id',b.user_id,'sessions',jsonb_build_object('user_id',s.user_id,'status',s.status)) as generation_batches`,
        joinBatch + " join public.sessions s on s.id=b.session_id",
      ];
    case "commerce_tasks:id,session_id,revision,updated_at,sessions!inner(status),revisions:commerce_revisions(revision,version:plan->editor->>version)":
      return [
        `t.id,t.session_id,t.revision,t.updated_at,jsonb_build_object('status',s.status) as sessions,
        coalesce((select jsonb_agg(jsonb_build_object('revision',r.revision,'version',r.plan#>>'{editor,version}'))
          from public.commerce_revisions r where r.task_id=t.id),'[]') as revisions`,
        joinSession,
      ];
    case "generation_batches:id,session_id,created_at,sessions!inner(status),assets:generations!generations_batch_id_fkey(id,status,asset_status,asset_expires_at,created_at)":
      return [
        `t.id,t.session_id,t.created_at,jsonb_build_object('status',s.status) as sessions,
        ${assets("t", "id,status,asset_status,asset_expires_at,created_at")}`,
        joinSession,
      ];
    case `commerce_revisions:${shotHistoryFields}`:
      return [
        `t.task_id,t.revision,t.plan#>>'{retouch,mode}' as retouch_mode,t.plan#>>'{retouch,stage}' as retouch_stage,
        t.plan#>>'{retouch,sampleId}' as proof_slot,t.plan#>>'{retouch,taskId}' as proof_task,
        t.plan#>>'{retouch,revision}' as proof_revision,t.plan#>>'{retouch,generationId}' as proof_generation,
        t.plan#>>'{editor,direction,variant}' as variant,t.plan->'slots' as shots,
        jsonb_build_object('user_id',c.user_id,'sessions',jsonb_build_object('status',s.status)) as commerce_tasks,
        d.runs as commerce_runs`,
        history,
      ];
    default:
      return [fields(query), ""];
  }
}

function column(name: string) {
  switch (name) {
    case "sessions.status":
    case "commerce_tasks.sessions.status":
    case "generation_batches.sessions.status":
      return "s.status";
    case "generation_batches.sessions.user_id":
      return "s.user_id";
    case "generation_batches.user_id":
      return "b.user_id";
    case "generation_batches.session_id":
      return "b.session_id";
    case "commerce_tasks.user_id":
      return "c.user_id";
    case "plan->slots->0->shoot->>source":
      return "t.plan#>>'{slots,0,shoot,source}'";
    case "plan->editor->direction->inputs->0->profile->>fingerprint":
      return "t.plan#>>'{editor,direction,inputs,0,profile,fingerprint}'";
    default:
      return `t.${identifier(name)}`;
  }
}

type Mode = "select" | "insert" | "upsert" | "update" | "delete";
type Cardinality = "many" | "maybe" | "one";

export class NativeQuery {
  private readonly args: unknown[] = [];
  private readonly filters: string[] = [];
  private mode: Mode = "select";
  private columns = "";
  private row: NativeRow = {};
  private sorting = "";
  private limitClause = "";
  private head = false;
  private count = false;

  constructor(
    private readonly scope: Scope,
    private readonly table: string,
  ) {
    if (!tables.has(table)) throw new Error("Unsupported table");
  }

  private bind(value: unknown) {
    this.args.push(value);
    return `$${this.args.length}`;
  }
  select(columns: string, options?: { count?: "exact"; head?: boolean }) {
    this.columns = columns;
    this.head = !!options?.head;
    this.count = options?.count === "exact";
    return this;
  }
  eq(name: string, value: unknown) {
    if (name === "commerce_runs.commerce_run_items.generations.status") {
      if (value !== "succeeded" || this.table !== "commerce_revisions")
        throw new Error("Unsupported history filter");
      return this; // Fixed within the history lateral join.
    }
    this.filters.push(`${column(name)} = ${this.bind(value)}`);
    return this;
  }
  neq(name: string, value: unknown) {
    this.filters.push(`${column(name)} <> ${this.bind(value)}`);
    return this;
  }
  gt(name: string, value: unknown) {
    this.filters.push(`${column(name)} > ${this.bind(value)}`);
    return this;
  }
  in(name: string, values: unknown[]) {
    this.filters.push(
      values.length
        ? `${column(name)} in (${values.map((v) => this.bind(v)).join(",")})`
        : "false",
    );
    return this;
  }
  or(value: string) {
    if (
      this.table !== "reference_uploads" ||
      value !== "status.eq.active,write_state.eq.pending"
    )
      throw new Error("Unsupported filter");
    this.filters.push("(t.status='active' or t.write_state='pending')");
    return this;
  }
  order(name: string, options?: { ascending?: boolean }) {
    this.sorting = ` order by ${column(name)} ${options?.ascending === false ? "desc" : "asc"}`;
    return this;
  }
  limit(n: number) {
    if (!Number.isSafeInteger(n) || n < 0 || n > 1001)
      throw new Error("Invalid limit");
    this.limitClause = ` limit ${this.bind(n)}`;
    return this;
  }
  insert(row: NativeRow) {
    this.mode = "insert";
    this.row = row;
    return this;
  }
  upsert(
    row: NativeRow,
    options: { onConflict: string; ignoreDuplicates: boolean },
  ) {
    if (
      this.table !== "sessions" ||
      options.onConflict !== "id" ||
      !options.ignoreDuplicates
    )
      throw new Error("Unsupported upsert");
    this.mode = "upsert";
    this.row = row;
    return this;
  }
  delete() {
    this.mode = "delete";
    return this;
  }
  update(row: NativeRow) {
    this.mode = "update";
    this.row = row;
    return this;
  }
  maybeSingle() {
    return this.execute("maybe");
  }
  single() {
    return this.execute("one");
  }
  then<R, E>(
    resolve: (value: Awaited<ReturnType<NativeQuery["execute"]>>) => R,
    reject: (error: unknown) => E,
  ) {
    return this.execute("many").then(resolve, reject);
  }

  private statement() {
    const table = `public.${identifier(this.table)} as t`;
    const where = this.filters.length
      ? " where " + this.filters.join(" and ")
      : "";
    const [selection, joins] = this.columns
      ? projection(this.table, this.columns)
      : ["1", ""];
    if (this.mode === "select") {
      if (!this.columns) throw new Error("Missing selection");
      return `select ${selection} from ${table}${joins}${where}${this.sorting}${this.limitClause}`;
    }
    const entries = Object.entries(this.row).filter(([, v]) => v !== undefined);
    const returning = " returning " + selection;
    if (joins || this.limitClause || this.sorting)
      throw new Error("Unsupported mutation");
    if (this.mode === "insert" || this.mode === "upsert") {
      if (
        where ||
        !this.scope.service ||
        !["sessions", "reference_uploads"].includes(this.table)
      )
        throw new Error("Invalid insert");
      return `insert into ${table} (${entries.map(([k]) => identifier(k)).join(",")})
        values (${entries.map(([, v]) => this.bind(v)).join(",")})${this.mode === "upsert" ? " on conflict(id) do nothing" : ""}${returning}`;
    }
    if (!where) throw new Error("Unscoped mutation");
    if (
      this.mode === "delete" &&
      this.scope.service &&
      this.table === "reference_uploads"
    )
      return `delete from ${table}${where}${returning}`;
    if (
      this.mode !== "update" ||
      !["account_profiles", "sessions"].includes(this.table)
    )
      throw new Error("Invalid mutation");
    return `update ${table} set ${entries.map(([k, v]) => `${identifier(k)}=${this.bind(v)}`).join(",")}${where}${returning}`;
  }
  private async execute(cardinality: Cardinality) {
    try {
      const statement = this.statement();
      return await transaction(this.scope, async (db) => {
        const { rows } = await db.query<{ data: NativeRow }>(
          `with result as (${statement}) select to_jsonb(r) as data from result r`,
          this.args,
        );
        if (
          (cardinality === "one" && !rows.length) ||
          (cardinality !== "many" && rows.length > 1)
        ) {
          throw Object.assign(new Error("Unexpected row count"), {
            code: "PGRST116",
          });
        }
        const data =
          this.head || !this.columns
            ? null
            : cardinality === "many"
              ? rows.map((r) => r.data)
              : (rows[0]?.data ?? null);
        return {
          data,
          error: null,
          count: this.count ? rows.length : null,
          status: 200,
        };
      });
    } catch (error) {
      return failure(error);
    }
  }
}
