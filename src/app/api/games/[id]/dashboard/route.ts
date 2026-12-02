import { getDashboard } from "@/server/dashboard";
import { paramRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const GET = paramRoute<{ id: string }>("games/[id]/dashboard", (deps, request, { id }) => getDashboard(deps, request, id));
