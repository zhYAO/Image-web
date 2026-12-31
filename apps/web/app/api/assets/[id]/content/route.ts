import { serveAsset } from "@/server/native/storage";
import { executeRoute } from "@/server/route-context";

export const dynamic = "force-dynamic";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return executeRoute(async () =>
    serveAsset((await context.params).id, request),
  );
}
