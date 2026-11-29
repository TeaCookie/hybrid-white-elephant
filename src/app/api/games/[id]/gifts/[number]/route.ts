import { setGiftAltText } from "@/server/gifts";
import { paramRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const PATCH = paramRoute<{ id: string; number: string }>("games/[id]/gifts/[number]", (deps, request, { id, number }) =>
  setGiftAltText(deps, request, id, number),
);
