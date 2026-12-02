/** Tác giả của blog. Khoá là giá trị `author` trong meta của bài. */
export const AUTHORS = {
  marcus: {
    type: "Person",
    name: "Marcus Le",
    role: "Founder, Ferreto",
    /** X handle without the @: the byline shows it as a profile card. */
    x: "marcus_legia",
    /** His X profile photo, copied into public/ so the page never loads an image from x.com. */
    avatar: "/blog/marcus.jpg",
    /** His own profile: the byline links here, and so does the article's structured data. */
    url: "https://x.com/marcus_legia",
  },
  /** The scheduled teaching posts: a team voice, so no one's first-hand story is invented. */
  opencmo: {
    type: "Organization",
    name: "Ferreto Team",
    role: "Marketing lessons for founders",
    url: "https://ferreto.io",
  },
} as const;

export type AuthorId = keyof typeof AUTHORS;
