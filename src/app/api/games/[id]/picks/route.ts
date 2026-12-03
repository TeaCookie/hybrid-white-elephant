import { pickGift } from "@/server/picks";
import { paramRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const POST = paramRoute<{ id: string }>("games/[id]/picks", (deps, request, { id }) => pickGift(deps, request, id));
