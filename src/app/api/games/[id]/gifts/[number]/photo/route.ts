import { getGiftPhoto } from "@/server/gifts";
import { paramRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const GET = paramRoute<{ id: string; number: string }>(
  "games/[id]/gifts/[number]/photo",
  (deps, request, { id, number }) => getGiftPhoto(deps, request, id, number),
);
