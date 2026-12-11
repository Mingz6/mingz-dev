import rss from "@astrojs/rss"
import { getCollection } from "astro:content"
import { SITE } from "@consts"

const NOON_UTC_MS = 12 * 60 * 60 * 1000

type Context = {
  site: string
}

export async function GET(context: Context) {
	const posts = await getCollection("blog")
  const projects = await getCollection("projects")

  const items = [...posts, ...projects].filter((item) => !item.data.draft)

  items.sort((a, b) => new Date(b.data.date).getTime() - new Date(a.data.date).getTime())

  return rss({
    title: SITE.TITLE,
    description: SITE.DESCRIPTION,
    site: context.site,
    items: items.map((item) => ({
      title: item.data.title,
      description: item.data.summary,
      // The frontmatter day is pinned to 00:00 UTC, which a reader in Vancouver sees as 4 PM the
      // day before. Noon UTC is the same calendar day from UTC-11 to UTC+11.
      pubDate: new Date(item.data.date.getTime() + NOON_UTC_MS),
      link: `/${item.collection}/${item.slug}/`,
    })),
  })
}
