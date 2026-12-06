import { setTurn } from "@/server/host-edits";
import { hostRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const POST = hostRoute<{ id: string }>("games/[id]/turn/set", (deps, hostId, request, { id }) => setTurn(deps, hostId, id, request));
