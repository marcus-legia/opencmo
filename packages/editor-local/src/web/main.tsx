/** The web app's editor as a page of its own (`EditorShell`), served by `src/http.ts`. */

import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { EditorShell } from "@/components/editor/EditorShell";
import { buttonVariants } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";

import { OpenVideo } from "./shims/OpenVideo";

type Item = { clip_id: string; project: string; edited_at: string };

function Home() {
  const [items, setItems] = useState<Item[] | null>(null);
  useEffect(() => {
    fetch("/api/v1/editor/clips")
      .then((response) => response.json())
      .then((body: { items: Item[] }) => setItems(body.items), () => setItems([]));
  }, []);
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-6 py-16">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">Your videos</h1>
          <p className="text-sm text-muted-foreground">Everything here stays on this computer. Your original files are never changed.</p>
        </div>
        <OpenVideo />
        <ul className="flex flex-col gap-2">
          {items?.map((item) => (
            <li key={item.clip_id}>
              <a className={cn(buttonVariants({ variant: "outline" }), "h-auto w-full justify-between py-3 no-underline")} href={`/editor/${item.clip_id}`}>
                <span className="truncate">{item.project}</span>
                <span className="font-normal text-muted-foreground">{new Date(item.edited_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}

const id = /^\/editor\/([0-9a-f-]{36})$/.exec(location.pathname)?.[1];
createRoot(document.getElementById("root")!).render(<div className="k">{id ? <EditorShell projectId={id} clipId={id} /> : <Home />}</div>);
