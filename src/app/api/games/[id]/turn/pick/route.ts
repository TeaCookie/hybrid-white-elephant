import { hostRoute } from "@/server/route";
import { pickForPlayer } from "@/server/turns";

export const dynamic = "force-dynamic";

export const POST = hostRoute<{ id: string }>("games/[id]/turn/pick", (deps, hostId, request, { id }) =>
  pickForPlayer(deps, hostId, id, request),
);
