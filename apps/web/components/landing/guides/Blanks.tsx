/** An email's text with its [blanks] marked. */
export function Blanks({ text }: { text: string }) {
  return <>{text.split(/(\[[^\]]+\])/).map((part, i) => (part.startsWith("[") ? <mark key={i}>{part}</mark> : part))}</>;
}
