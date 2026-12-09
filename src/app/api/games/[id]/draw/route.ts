import { getDrawStatus, runDraw } from "@/server/draw";
import { hostRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const GET = hostRoute<{ id: string }>("games/[id]/draw", (deps, hostId, _request, { id }) =>
  getDrawStatus(deps, hostId, id),
);

export const POST = hostRoute<{ id: string }>("games/[id]/draw", (deps, hostId, request, { id }) =>
  runDraw(deps, hostId, id, request),
);
