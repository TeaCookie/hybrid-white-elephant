import { removePlayer } from "@/server/host-edits";
import { hostRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const DELETE = hostRoute<{ id: string; memberId: string }>("games/[id]/players/[memberId]", (deps, hostId, request, { id, memberId }) =>
  removePlayer(deps, hostId, id, memberId, request),
);
