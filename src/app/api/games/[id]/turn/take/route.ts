import { takeFreeGift } from "@/server/picks";
import { paramRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const POST = paramRoute<{ id: string }>("games/[id]/turn/take", (deps, request, { id }) => takeFreeGift(deps, request, id));
