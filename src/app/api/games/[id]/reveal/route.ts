import { getReveal } from "@/server/ending";
import { paramRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const GET = paramRoute<{ id: string }>("games/[id]/reveal", (deps, request, { id }) => getReveal(deps, request, id));
