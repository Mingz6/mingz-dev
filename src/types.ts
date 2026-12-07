import type { CollectionEntry } from "astro:content"

export type Page = {
  TITLE: string
  DESCRIPTION: string
}

export interface Site extends Page {
  AUTHOR: string
}

export type Links = {
  TEXT: string
  HREF: string
}[]

export type Socials = {
  NAME: string
  ICON: string
  TEXT: string
  HREF: string
}[]

// What a card or the search reads from an entry. Islands serialize their props into the
// page, so passing whole entries shipped every post's markdown body in /blog and /search.
export type Card = Pick<CollectionEntry<"blog"> | CollectionEntry<"projects">, "slug" | "collection" | "data">
