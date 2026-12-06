import { addPlayer } from "@/server/host-edits";
import { hostRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const POST = hostRoute<{ id: string }>("games/[id]/players", (deps, hostId, request, { id }) => addPlayer(deps, hostId, id, request));
