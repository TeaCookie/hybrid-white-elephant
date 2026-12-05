import { stealGift } from "@/server/picks";
import { paramRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const POST = paramRoute<{ id: string }>("games/[id]/steals", (deps, request, { id }) => stealGift(deps, request, id));
