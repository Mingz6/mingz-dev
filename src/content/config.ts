import { defineCollection, z } from "astro:content"

// A frontmatter date is a calendar day: "Mar 31 2026" or 2026-03-31.
// Pin it to UTC midnight so neither the build machine's timezone nor the
// visitor's moves the day (formatDate reads it in UTC). A day that doesn't
// exist ("Feb 30 2026") is an error instead of a silent Mar 2.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const day = z.union([z.string(), z.date()]).transform((value, ctx) => {
  if (value instanceof Date) return value // unquoted YAML 2026-03-31: already UTC midnight
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  const short = value.match(/^([A-Z][a-z]{2}) (\d{1,2}),? (\d{4})$/)
  const [y, m, d] = iso
    ? [+iso[1], +iso[2] - 1, +iso[3]]
    : short
      ? [+short[3], MONTHS.indexOf(short[1]), +short[2]]
      : [NaN, -1, NaN]
  const date = new Date(Date.UTC(y, m, d))
  if (m < 0 || date.getUTCMonth() !== m || date.getUTCDate() !== d) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: `"${value}" is not a day. Use "Mar 31 2026" or 2026-03-31.` })
    return z.NEVER
  }
  return date
})

const nonEmpty = z.string().trim().min(1)
const webUrl = z.string().url().regex(/^https?:\/\//, "must start with http:// or https://")

const blog = defineCollection({
  type: "content",
  schema: z.object({
    title: nonEmpty,
    summary: nonEmpty,
    date: day,
    tags: z.array(z.string()),
    draft: z.boolean().optional(),
  }),
})

const projects = defineCollection({
  type: "content",
  schema: z.object({
    title: nonEmpty,
    summary: nonEmpty,
    date: day,
    tags: z.array(z.string()),
    draft: z.boolean().optional(),
    demoUrl: webUrl.optional(),
    repoUrl: webUrl.optional(),
  }),
})

export const collections = { blog, projects }
