/** Opens another video by its path. A browser never tells a page where a file is, so it cannot be a file picker. */

import { useState } from "react";

import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";

export function OpenVideo() {
  const [path, setPath] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    setError(null);
    const response = await fetch("/api/v1/local/open", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path }) }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as { id?: string; detail?: string } | null;
    if (response?.ok && body?.id) return location.assign(`/editor/${body.id}`);
    setError(body?.detail ?? "The local editor stopped. Ask Claude to open it again.");
    setBusy(false);
  };
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void open();
      }}
    >
      <Label htmlFor="video-path">Path of a video on this computer</Label>
      <Input id="video-path" value={path} placeholder="~/Movies/demo.mp4" onChange={(event) => setPath(event.target.value)} onKeyDown={(event) => event.stopPropagation()} />
      <Button type="submit" disabled={busy || !path.trim()}>
        {busy ? "Opening…" : "Open video"}
      </Button>
      {error ? <p className="text-sm break-words text-destructive" role="alert">{error}</p> : null}
    </form>
  );
}

/** The editor's Upload tab. */
export function UploadPanel({ hidden }: { hidden?: boolean }) {
  return (
    <div className="p-3" hidden={hidden}>
      <OpenVideo />
    </div>
  );
}
