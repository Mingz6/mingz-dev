import { defineCollection, z } from "astro:content"

// A frontmatter date is a calendar day: "Mar 31 2026" or 2026-03-31.
// Pin it to UTC midnight so neither the build machine's timezone nor the
// visitor's moves the day (formatDate reads it in UTC). A day that doesn't
// exist ("Feb 30 2026") is an error instead of a silent Mar 2.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const DAY_MS = 86_400_000
const day = z.union([z.string(), z.date()]).transform((value, ctx) => {
  if (value instanceof Date) {
    // Unquoted YAML 2026-03-31 is already UTC midnight. 2026-03-31T23:30:00-08:00 (Hugo's style) is
    // a moment, and in UTC that moment is Apr 1, so the page would show the next day.
    if (value.getTime() % DAY_MS === 0) return value
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${value.toISOString()} has a time of day. Use "Mar 31 2026" or 2026-03-31.` })
    return z.NEVER
  }
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  const short = value.match(/^([A-Z][a-z]{2}) (\d{1,2}),? (\d{4})$/)
  const [y, m, d] = iso
    ? [+iso[1], +iso[2] - 1, +iso[3]]
    : short
      ? [+short[3], MONTHS.indexOf(short[1]), +short[2]]
      : [NaN, -1, NaN]
  const date = new Date(Date.UTC(y, m, d))
  // Date.UTC reads years 0 to 99 as 1900 to 1999, so "Jan 01 0099" would show as 1999.
  if (m < 0 || date.getUTCFullYear() !== y || date.getUTCMonth() !== m || date.getUTCDate() !== d) {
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
    tags: z.array(nonEmpty),
    draft: z.boolean().optional(),
  }),
})

const projects = defineCollection({
  type: "content",
  schema: z.object({
    title: nonEmpty,
    summary: nonEmpty,
    date: day,
    tags: z.array(nonEmpty),
    draft: z.boolean().optional(),
    demoUrl: webUrl.optional(),
    repoUrl: webUrl.optional(),
  }),
})

// In a double-quoted YAML string a backslash starts an escape, so "C:\build" parses to
// "C:" + backspace + "uild" with no error. A control character like that makes rss.xml
// invalid XML, and feed readers then drop the whole feed. U+FFFE and U+FFFF are not control
// characters, but XML 1.0 has no place for them either.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/
function noControlCharacters<C extends { schema?: unknown }>(collection: C): C {
  if (!(collection.schema instanceof z.ZodType)) throw new Error("noControlCharacters needs a collection with a zod schema")
  return {
    ...collection,
    schema: collection.schema.superRefine((data, ctx) => {
      for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
        for (const [i, text] of (Array.isArray(value) ? value : [value]).entries()) {
          const found = typeof text === "string" ? text.match(CONTROL) : null
          if (!found) continue
          const code = found[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")
          // Astro prints the message without the path, so the field's name goes in the text.
          const field = Array.isArray(value) ? `${key}[${i}]` : key
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: Array.isArray(value) ? [key, i] : [key],
            message: `${field} has a control character (U+${code}). In double quotes a backslash starts an escape: write \\\\ or use single quotes.`,
          })
        }
      }
    }),
  }
}

export const collections = { blog: noControlCharacters(blog), projects: noControlCharacters(projects) }
