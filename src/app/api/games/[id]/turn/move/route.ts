import { hostRoute } from "@/server/route";
import { moveTurn } from "@/server/turns";

export const dynamic = "force-dynamic";

export const POST = hostRoute<{ id: string }>("games/[id]/turn/move", (deps, hostId, request, { id }) =>
  moveTurn(deps, hostId, id, request),
);
