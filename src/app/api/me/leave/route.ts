import { getMyLeaving, leaveMyGame } from "@/server/leaving";
import { route } from "@/server/route";

export const dynamic = "force-dynamic";

export const GET = route("me/leave", getMyLeaving);
export const POST = route("me/leave", leaveMyGame);
