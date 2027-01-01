import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, unlink } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { closeStoredObject, storedObjectStream } from "./storage-file";
import { service, transaction } from "./database";
import { nativeOrigin, nativeSecret } from "./settings";

type Stored = {
  id: string;
  name: string;
  metadata: { mimetype: string; size: number; sha256: string };
};
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const mime = new Set(["image/png", "image/jpeg", "image/webp"]);
const failed = { data: null, error: { message: "storage_unavailable" } };
function objectPath(id: string) {
  const root = process.env.ZIMAGE_STORAGE_ROOT;
  if (!root || !isAbsolute(root) || root === "/" || !uuid.test(id))
    throw new Error("Invalid object location");
  return join(root, id.slice(0, 2), id);
}

function checked(bucket: string, path: string) {
  const parts = path.split("/");
  if (
    !["uploads", "generated"].includes(bucket) ||
    path.length > 512 ||
    parts.length < 3 ||
    !uuid.test(parts[0]!) ||
    !uuid.test(parts[1]!) ||
    parts.some(
      (p) => !p || p === "." || p === ".." || !/^[A-Za-z0-9._-]+$/.test(p),
    )
  )
    throw new Error("Invalid object key");
  return path;
}

async function persist(id: string, bytes: Uint8Array) {
  const file = objectPath(id);
  const directory = join(file, "..");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await closeStoredObject(handle);
  }
  const parent = await open(directory, "r");
  try {
    await parent.sync();
  } finally {
    await parent.close();
  }
}

async function openStored(row: Stored) {
  if (!mime.has(row.metadata.mimetype)) throw new Error("Invalid object");
  const handle = await open(
    objectPath(row.id),
    constants.O_RDONLY | constants.O_NOFOLLOW,
  );
  try {
    const stats = await handle.stat();
    if (
      !stats.isFile() ||
      stats.size !== row.metadata.size ||
      stats.size > 31457280
    )
      throw new Error("Invalid object");
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

function signature(id: string, expires: string) {
  return createHmac("sha256", nativeSecret("ZIMAGE_SIGNING_KEY"))
    .update(`asset-v1:${id}:${expires}`)
    .digest("base64url");
}

async function sign(bucket: string, paths: string[], seconds: number) {
  if (
    !Number.isSafeInteger(seconds) ||
    seconds < 1 ||
    seconds > (bucket === "generated" ? 60 : 3600)
  )
    throw new Error("Invalid lifetime");
  const expires = String(Math.floor(Date.now() / 1000) + seconds);
  const origin = nativeOrigin();
  if (!paths.length) return [];
  const { rows } = await transaction(service, (db) =>
    db.query<{ id: string; name: string }>(
      "select id,name from storage.objects o where bucket_id=$1 and name=any($2::text[]) and storage.can_read(o)",
      [bucket, paths.map((path) => checked(bucket, path))],
    ),
  );
  return rows.map(({ id, name }) => ({
    path: name,
    signedUrl: `${origin.origin}/api/assets/${id}/content?expires=${expires}&signature=${signature(id, expires)}`,
  }));
}

export async function serveAsset(id: string, request: Request) {
  const headers = {
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cross-origin-resource-policy": "same-origin",
  };
  const rejected = () =>
    Response.json(
      {
        code: "not_found",
        message: "图片不可用。",
        retryable: false,
        correlationId: randomUUID(),
      },
      { status: 404, headers },
    );
  if (process.env.ZIMAGE_BACKEND !== "native" || !uuid.test(id))
    return rejected();
  const query = new URL(request.url).searchParams;
  const expires = query.get("expires") ?? "",
    proof = query.get("signature") ?? "";
  const remaining = Number(expires) - Math.floor(Date.now() / 1000);
  if (
    query.size !== 2 ||
    !/^\d{10}$/.test(expires) ||
    remaining <= 0 ||
    remaining > 3600 ||
    !/^[A-Za-z0-9_-]{43}$/.test(proof) ||
    !timingSafeEqual(Buffer.from(proof), Buffer.from(signature(id, expires)))
  )
    return rejected();
  let body: ReadableStream<Uint8Array> | undefined;
  try {
    request.signal.throwIfAborted();
    const { rows } = await transaction(service, (db) =>
      db.query<Stored>(
        "select id,name,metadata from storage.objects o where id=$1 and storage.can_read(o)",
        [id],
      ),
    );
    const row = rows[0];
    if (!row) return rejected();
    const file = await openStored(row);
    body = await storedObjectStream(file, request.signal);
    return new Response(body, {
      headers: {
        ...headers,
        "content-type": row.metadata.mimetype,
        "content-length": String(row.metadata.size),
      },
    });
  } catch {
    await body?.cancel().catch(() => undefined);
    return Response.json(
      {
        code: "network",
        message: "图片暂时无法读取。",
        retryable: true,
        correlationId: randomUUID(),
      },
      { status: 503, headers },
    );
  }
}

export async function purgeUnlinked(limit = 100) {
  const { rows } = await transaction(service, (db) =>
    db.query<{ id: string }>(
      "select id from storage.pending_unlinks order by created_at limit $1",
      [limit],
    ),
  );
  for (const { id } of rows) {
    try {
      await unlink(objectPath(id));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await transaction(service, (db) =>
      db.query("delete from storage.pending_unlinks where id=$1", [id]),
    );
  }
  return rows.length;
}

export function nativeBucket(bucket: string) {
  return {
    async upload(
      path: string,
      input: Uint8Array | ArrayBuffer | Blob,
      options: { contentType: string; upsert?: boolean },
    ) {
      try {
        checked(bucket, path);
        const bytes =
          input instanceof Uint8Array
            ? input
            : new Uint8Array(
                input instanceof Blob ? await input.arrayBuffer() : input,
              );
        const hash = createHash("sha256").update(bytes).digest("hex");
        await transaction(service, async (db) => {
          const settings = await db.query(
            `select 1 from storage.buckets where id=$1 and not public
            and $2=any(allowed_mime_types) and $3 between 1 and file_size_limit`,
            [bucket, options.contentType, bytes.byteLength],
          );
          if (!settings.rowCount || !mime.has(options.contentType))
            throw new Error("Invalid object");
          await db.query(
            "select pg_advisory_xact_lock(hashtextextended($1,0))",
            [bucket + "/" + path],
          );
          const { rows } = await db.query<Stored>(
            "select id,name,metadata from storage.objects where bucket_id=$1 and name=$2 for update",
            [bucket, path],
          );
          if (rows[0]) {
            if (
              options.upsert &&
              rows[0].metadata.sha256 === hash &&
              rows[0].metadata.mimetype === options.contentType
            ) {
              const existing = await openStored(rows[0]);
              await existing.close();
              return;
            }
            throw new Error("Immutable object conflict");
          }
          const id = randomUUID();
          // Never unlink on a COMMIT transport error. An unreferenced file is
          // harmless and can be audited separately. A lost paid result cannot.
          await persist(id, bytes);
          await db.query(
            "insert into storage.objects(id,bucket_id,name,metadata) values($1,$2,$3,$4)",
            [
              id,
              bucket,
              path,
              {
                size: bytes.byteLength,
                mimetype: options.contentType,
                sha256: hash,
              },
            ],
          );
        });
        return { data: { path }, error: null };
      } catch {
        return failed;
      }
    },
    download(
      path: string,
      _options?: unknown,
      context?: { signal?: AbortSignal },
    ) {
      const load = async () => {
        context?.signal?.throwIfAborted();
        const { rows } = await transaction(service, (db) =>
          db.query<Stored>(
            "select id,name,metadata from storage.objects where bucket_id=$1 and name=$2",
            [bucket, checked(bucket, path)],
          ),
        );
        if (!rows[0])
          throw Object.assign(new Error("Missing object"), { code: "ENOENT" });
        return { file: await openStored(rows[0]), metadata: rows[0].metadata };
      };
      const blob = async () => {
        try {
          const { file, metadata } = await load();
          try {
            const data = await file.readFile({ signal: context?.signal });
            if (
              createHash("sha256").update(data).digest("hex") !==
              metadata.sha256
            )
              return failed;
            return {
              data: new Blob(
                [new Uint8Array(data.buffer, data.byteOffset, data.byteLength)],
                { type: metadata.mimetype },
              ),
              error: null,
            };
          } finally {
            await closeStoredObject(file);
          }
        } catch (error) {
          return (error as NodeJS.ErrnoException).code === "ENOENT"
            ? {
                data: null,
                error: {
                  message: "object_not_found",
                  status: 404,
                  statusCode: 404,
                },
              }
            : failed;
        }
      };
      // A stream consumer must not allocate a second, unused copy of the
      // original. Only materialize a Blob when a promise method is used.
      let pending: ReturnType<typeof blob> | undefined;
      const read = () => (pending ??= blob());
      type Result = Awaited<ReturnType<typeof blob>>;
      return {
        then<R = Result, E = never>(
          resolve?: ((value: Result) => R | PromiseLike<R>) | null,
          reject?: ((err: unknown) => E | PromiseLike<E>) | null,
        ) {
          return read().then(resolve, reject);
        },
        catch<E = never>(
          reject?: ((err: unknown) => E | PromiseLike<E>) | null,
        ) {
          return read().catch(reject);
        },
        finally(done?: (() => void) | null) {
          return read().finally(done);
        },
        async asStream() {
          try {
            const { file } = await load();
            return {
              data: await storedObjectStream(file, context?.signal),
              error: null,
            };
          } catch {
            return failed;
          }
        },
      };
    },
    async remove(paths: string[]) {
      try {
        await transaction(service, async (db) => {
          await db.query(
            `with removed as (delete from storage.objects where bucket_id=$1 and name=any($2::text[]) returning id)
            insert into storage.pending_unlinks(id) select id from removed on conflict do nothing`,
            [bucket, paths.map((p) => checked(bucket, p))],
          );
        });
        await purgeUnlinked();
        return { data: [], error: null };
      } catch {
        return failed;
      }
    },
    async createSignedUrl(path: string, lifetime: number) {
      try {
        const [data] = await sign(bucket, [path], lifetime);
        return data ? { data, error: null } : failed;
      } catch {
        return failed;
      }
    },
    async createSignedUrls(paths: string[], lifetime: number) {
      try {
        return { data: await sign(bucket, paths, lifetime), error: null };
      } catch {
        return failed;
      }
    },
  };
}
