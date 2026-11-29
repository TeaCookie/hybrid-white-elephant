import { listMyGifts } from "@/server/gifts";
import { route } from "@/server/route";

export const dynamic = "force-dynamic";

export const GET = route("me/gifts", listMyGifts);
