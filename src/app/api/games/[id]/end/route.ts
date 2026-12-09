import { endGame } from "@/server/ending";
import { hostRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const POST = hostRoute<{ id: string }>("games/[id]/end", (deps, hostId, request, { id }) => endGame(deps, hostId, id, request));
