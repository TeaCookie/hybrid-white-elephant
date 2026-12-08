import { openUnclaimedGift } from "@/server/ending";
import { paramRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const POST = paramRoute<{ id: string; number: string }>("games/[id]/gifts/[number]/open", (deps, request, { id, number }) =>
  openUnclaimedGift(deps, request, id, number),
);
