import { passOrMakeFinalSwap } from "@/server/picks";
import { paramRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const POST = paramRoute<{ id: string }>("games/[id]/final-swap", (deps, request, { id }) => passOrMakeFinalSwap(deps, request, id));
