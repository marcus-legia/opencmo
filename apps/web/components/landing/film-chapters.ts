/**
 * The films' chapters: the second each one starts at and its name on the bar, then the second the film ends. The page
 * and the scenes share them.
 */
export type Film = { chapters: { at: number; name: string }[]; end: number };

/** The Email agent (`scenes/film.ts`). */
export const EMAIL_FILM: Film = {
  chapters: [
    { at: 0, name: "Reads your site" },
    { at: 5.4, name: "Finds who fits" },
    { at: 11.6, name: "Says why" },
    { at: 16.6, name: "Writes the email" },
    { at: 24.2, name: "You press Send" },
    { at: 29, name: "Tracks answers" },
  ],
  end: 37,
};

/** The five Post agents (`scenes/posts.ts`). */
export const POSTS_FILM: Film = {
  chapters: [
    { at: 0, name: "Starts from one idea" },
    { at: 3.6, name: "Writes five posts" },
    { at: 7, name: "You approve" },
    { at: 17.4, name: "Fills your week" },
  ],
  end: 23,
};

/** The chapter playing at `t`. */
export const chapterAt = ({ chapters }: Film, t: number): number => chapters.reduce((now, c, i) => (t >= c.at ? i : now), 0);
/** When chapter `i` ends. */
export const chapterEnd = ({ chapters, end }: Film, i: number): number => chapters[i + 1]?.at ?? end;
