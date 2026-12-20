import type { ReactNode } from "react";

import { empty, emptyTitle } from "@/components/shadcn/classes";

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={empty}>
      <b className={emptyTitle}>{title}</b>
      {children ? <span>{children}</span> : null}
      {action ? <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
