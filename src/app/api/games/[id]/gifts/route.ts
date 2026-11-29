import { listGifts, registerGift } from "@/server/gifts";
import { paramRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const GET = paramRoute<{ id: string }>("games/[id]/gifts", (deps, request, { id }) => listGifts(deps, request, id));

export const POST = paramRoute<{ id: string }>("games/[id]/gifts", (deps, request, { id }) =>
  registerGift(deps, request, id),
);
