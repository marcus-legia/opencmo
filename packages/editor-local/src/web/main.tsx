/** The page (`src/http.ts` serves it): the list of videos at `/`, one video at `/editor/<id>`. */

import { useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";

import { Button, buttonVariants } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";
import { cn } from "@/lib/utils";

import { call, Studio } from "./Studio.tsx";

type Item = { id: string; name: string; updated_at: string };

function Home() {
  const [items, setItems] = useState<Item[]>([]);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void call<Item[]>("/projects").then(setItems, (reason: Error) => setError(reason.message)), []);
  const open = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    call<{ id: string }>("/projects", { path }).then(
      ({ id }) => location.assign(`/editor/${id}`),
      (reason: Error) => (setError(reason.message), setBusy(false)),
    );
  };
  return (
    <main className="k pg-editor min-h-screen bg-background text-foreground">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-8 px-6 py-20">
        <div className="flex flex-col gap-2">
          <img src="/icon.svg" alt="" className="mb-2 size-10" />
          <h1 className="text-2xl font-semibold">Your videos</h1>
          <p className="text-sm text-muted-foreground">They stay on this computer, and the original files are never changed.</p>
        </div>
        <form className="flex flex-col gap-2" onSubmit={open}>
          <Label htmlFor="path">Path of a video</Label>
          <div className="flex gap-2">
            <Input id="path" value={path} onChange={(event) => setPath(event.target.value)} placeholder="~/Movies/demo.mp4" aria-invalid={error ? true : undefined} />
            <Button type="submit" disabled={!path.trim() || busy}>{busy ? "Opening…" : "Open"}</Button>
          </div>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        </form>
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <li key={item.id}>
              <a className={cn(buttonVariants({ variant: "outline" }), "h-auto w-full justify-between py-3 no-underline")} href={`/editor/${item.id}`}>
                <span className="truncate">{item.name}</span>
                <span className="font-normal text-muted-foreground">{new Date(item.updated_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}

const id = /^\/editor\/([0-9a-f-]{36})$/.exec(location.pathname)?.[1];
createRoot(document.getElementById("root")!).render(id ? <Studio id={id} /> : <Home />);
