import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { WebShell } from "@/components/clipping/web/WebShell";
import { TODAY_COLUMNS_BOOT } from "@/components/today/columns-boot";
import { TimezoneSync } from "@/components/shell/TimezoneSync";
import { PaywallScreen } from "@/components/paywall/PaywallScreen";
import { TourGate } from "@/components/paywall/TourGate";
import { ShellV2 } from "@/components/shell-v2/ShellV2";
import { agentChatProvider } from "@/lib/agent/model";
import { UI_V2 } from "@/lib/screens/flag";
import { editorLive } from "@/lib/editor-flag";
import { isProduction } from "@/lib/production";
import { accessGate } from "@/lib/paywall";
import { THEME_BOOT } from "@/lib/theme-boot";
import { createServerClient } from "@/lib/supabase/server";
import { currentUser } from "@/lib/supabase/user";

import "@/styles/ui-v2.css";
import "@/styles/v2-layer.css";
import "@/styles/today.css";
import "@/styles/today-app.css";
import "@/styles/redesign.css";
// The shared UI system (tokens, cards, buttons, chips, PageHeader): last, so it wins ties with the older sheets.
import "@/styles/ui-system.css";
import "@/styles/ui-pages.css";
import "@/styles/ui-post.css";
import "@/styles/ui-sales.css";

import { shellAccount } from "./shell";

// Workspace sau đăng nhập: không có gì để index, và robots.txt chặn crawl là
// chưa đủ — link ngoài trỏ vào vẫn có thể bị index nếu thiếu noindex.
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * Khung của phần đăng nhập.
 *
 * Rail và top bar dựng Ở ĐÂY chứ không trong từng trang. Layout của App Router
 * không render lại khi đi giữa các route anh em, nên cây client của shell —
 * channel Realtime nghe job, trạng thái rail, ref của toast — sống xuyên suốt
 * một phiên duyệt. Đặt shell trong từng trang thì mỗi cú bấm là một lần dựng
 * lại tất cả những thứ đó, và đó chính là cảm giác "tải lại từ đầu".
 *
 * DỮ LIỆU của từng màn vẫn đọc phía client qua `api()`. Server component đọc
 * sẵn thì mỗi lần Realtime báo đổi là một lượt render lại cả cây từ server —
 * đúng thứ Realtime sinh ra để tránh.
 *
 * Auth gate chỉ ở đây, không lặp lại trong từng trang. Vì layout không chạy lại
 * khi điều hướng, gate này bảo vệ lần vào đầu tiên; các lần sau do
 * `middleware.ts` (chạy cả với request RSC) và RLS lo — phiên chết thì nhận
 * 401 chứ không nhận dữ liệu.
 */

/**
 * Rail nhớ trạng thái thu/mở trong `localStorage`, mà React chỉ đọc được sau
 * khi hydrate xong. Chờ tới đó là người dùng đã kịp nhìn thấy rail mở ra rồi
 * thu lại. Script này chạy trước khung hình đầu tiên và chỉ đặt một thuộc
 * tính; CSS làm phần còn lại, nên nó không thể lệch với HTML của server.
 */
const RAIL_BOOT =
  "try{if(localStorage.getItem('opencmo.rail')==='closed')" +
  "document.documentElement.dataset.rail='closed'}catch(e){}";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) redirect("/login");

  const { setupDoneAt, ...account } = await shellAccount(await createServerClient(), user);

  // v2: tokens are scoped to `html[data-ui="v2"]`; set it before the first frame like the rail, theme and column widths.
  if (UI_V2) {
    // Hard paywall (owner, 2026-11-30): without a plan, the setup tour until it is finished, then the paywall on every
    // page. The layout does not run again on client navigation, so the tour's end and a payment both reload the page.
    const gate = accessGate({ plan: account.plan, credits: account.credits, setupDoneAt });
    const boot = (
      <>
        <script dangerouslySetInnerHTML={{ __html: RAIL_BOOT + THEME_BOOT + TODAY_COLUMNS_BOOT + "document.documentElement.dataset.ui='v2';" }} />
        {/* Every v2 screen sets its text in Geist; without this the browser finds the font only after the CSS. */}
        <link rel="preload" href="/fonts/geist.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </>
    );
    if (gate === "paywall") {
      return (
        <>
          {boot}
          <PaywallScreen email={account.email} />
        </>
      );
    }
    return (
      <>
        {boot}
        <TimezoneSync />
        <ShellV2 {...account} chatLive={agentChatProvider("cmo") !== null} hideSample={isProduction()} editorLive={editorLive()}>
          {gate === "tour" ? <TourGate>{children}</TourGate> : children}
        </ShellV2>
      </>
    );
  }

  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: RAIL_BOOT + THEME_BOOT }} />
      <TimezoneSync />
      <WebShell credits={account.credits} plan={account.plan} email={account.email} userId={account.userId} pending={account.pending}>
        {children}
      </WebShell>
    </>
  );
}
