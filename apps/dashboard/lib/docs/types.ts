/** A paragraph: plain text with `inline code`, a code block, or a bullet list. */
export type Para = string | { code: string } | { list: string[] };

export interface DocSection {
  heading: string;
  body: Para[];
}

export interface DocPage {
  slug: string;
  title: string;
  summary: string;
  sections: DocSection[];
}
