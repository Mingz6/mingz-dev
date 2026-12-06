import { defineCollection, z } from "astro:content"

// A calendar day: "Jun 7 2026", "2026-06-07" or an unquoted YAML date, kept at UTC midnight so the
// day doesn't depend on the build machine's zone. z.coerce.date() alone shipped a blank `date:` as
// Dec 31 1969 and rolled "Feb 30 2026" over to Mar 2.
const day = z.union([z.string(), z.date()]).transform((value, ctx) => {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: `date "${value}" is not a date` })
    return z.NEVER
  }
  if (typeof value !== "string") return date
  const iso = value.match(/^\d{4}-\d{2}-(\d{2})$/)
  const named = value.match(/^[A-Za-z]+\.? (\d{1,2}),? \d{4}$/)
  const written = Number((iso ?? named)?.[1])
  const parsed = iso ? date.getUTCDate() : date.getDate()
  if ((iso || named) && written !== parsed) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: `date "${value}": that month has no day ${written}` })
    return z.NEVER
  }
  return named ? new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())) : date
})

const blog = defineCollection({
  type: "content",
  schema: z.object({
    title: z.string().min(1),
    summary: z.string().min(1),
    date: day,
    tags: z.array(z.string()),
    draft: z.boolean().optional(),
  }),
})

const projects = defineCollection({
  type: "content",
  schema: z.object({
    title: z.string().min(1),
    summary: z.string().min(1),
    date: day,
    tags: z.array(z.string()),
    draft: z.boolean().optional(),
    demoUrl: z.string().optional(),
    repoUrl: z.string().optional(),
  }),
})

export const collections = { blog, projects }
