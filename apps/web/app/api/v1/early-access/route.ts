import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { ApiError } from "@/lib/api/errors";
import { withApi, type RouteContext } from "@/lib/api/handler";
import { clientIp, createIpLimiter } from "@/lib/api/ip-limit";
import { accessRequest } from "@/lib/notify/early-access";
import { emailSender } from "@/lib/notify/email";

const Body = z.object({
  email: z.string().trim().email().max(200),
  site: z.string().trim().min(3).max(200),
  /** The form's hidden field: a person leaves it empty. */
  company: z.string().max(200).nullish(),
});

const overLimit = createIpLimiter(5, 60_000);

// Public: the landing page's form, for people without an account. It writes nothing to the database; all it can do is
// send one short email to our own support address.
const ask = withApi({ auth: false, body: Body, maxBodyBytes: 4 * 1024 }, async ({ body }) => {
  if (body.company) return new NextResponse(null, { status: 204 });
  const down = new ApiError(503, "We could not take your request. Write to support@ferreto.io.");
  const sender = emailSender();
  if (!sender) throw down;
  try {
    await sender.send(accessRequest(body.email, body.site));
  } catch (error) {
    console.error("[early-access] not sent", error instanceof Error ? error.message : "unknown");
    throw down;
  }
  return new NextResponse(null, { status: 204 });
});

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  if (overLimit(clientIp(request.headers))) return new NextResponse(null, { status: 429 });
  return ask(request, context);
}
