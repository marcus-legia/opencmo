import { Badge } from "@/components/shadcn/badge";

/** Marks a block that shows fixture content because its backend is not live yet. */
export function SampleTag() {
  return (
    <Badge variant="outline" className="text-muted-foreground">
      Sample data
    </Badge>
  );
}
