import { getLog } from "@/server/log";
import { paramRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const GET = paramRoute<{ id: string }>("games/[id]/log", (deps, request, { id }) => getLog(deps, request, id));
